package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"kexplorer/server/webdist"
)

const (
	// maxTextBytes 是可在线预览的文本文件大小上限（2MB）。
	maxTextBytes int64 = 2 << 20
	// defaultMaxUploadBytes 是单个上传文件的大小上限（100MB）。
	defaultMaxUploadBytes int64 = 100 << 20
)

// POSIX access() 的权限位，syscall 并未在所有平台导出 R_OK/W_OK。
const (
	accessRead  uint32 = 0x4
	accessWrite uint32 = 0x2
)

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

// entry 是列表、tree、上传等接口返回的条目对象。
type entry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size"`
	Mtime int64  `json:"mtime"`
	Mode  string `json:"mode"`
	Ext   string `json:"ext"`
	Mime  string `json:"mime"`
}

type apiErrorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type apiErrorBody struct {
	Error apiErrorDetail `json:"error"`
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", s.handleAPI)
	mux.HandleFunc("/api", s.handleAPI)
	mux.Handle("/", s.staticHandler())
	return mux
}

func (s *Server) handleAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	route := strings.TrimSuffix(r.URL.Path, "/")
	switch route {
	case "/api/auth":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleAuth(w, r)
		return
	case "/api/login":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleLogin(w, r)
		return
	}

	// 除公开的鉴权接口外，启用密码后所有 API 都需要有效会话。
	if s.auth != nil && !s.auth.isAuthenticated(r) {
		writeAPIError(w, errUnauthorized())
		return
	}

	switch route {
	case "/api/list":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleList(w, r)
	case "/api/tree":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleTree(w, r)
	case "/api/info":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleInfo(w, r)
	case "/api/file":
		if r.Method != http.MethodGet && r.Method != http.MethodPut {
			requireMethod(w, r, http.MethodGet)
			return
		}
		if r.Method == http.MethodPut {
			s.handleSaveFile(w, r)
			return
		}
		s.handleFile(w, r)
	case "/api/raw":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleRaw(w, r)
	case "/api/mkdir":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleMkdir(w, r)
	case "/api/mkfile":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleMkfile(w, r)
	case "/api/rename":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleRename(w, r)
	case "/api/delete":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleDelete(w, r)
	case "/api/copy":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleTransfer(w, r, false)
	case "/api/move":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleTransfer(w, r, true)
	case "/api/chmod":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleChmod(w, r)
	case "/api/upload":
		if !requireMethod(w, r, http.MethodPost) {
			return
		}
		s.handleUpload(w, r)
	default:
		writeAPIError(w, errNotFound("接口不存在"))
	}
}

func requireMethod(w http.ResponseWriter, r *http.Request, method string) bool {
	if r.Method == method {
		return true
	}
	writeAPIError(w, newAPIError(http.StatusMethodNotAllowed, "FORBIDDEN", "不支持该请求方法"))
	return false
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if payload == nil {
		return
	}
	_ = json.NewEncoder(w).Encode(payload)
}

func writeAPIError(w http.ResponseWriter, err *apiError) {
	writeJSON(w, err.status, apiErrorBody{Error: apiErrorDetail{Code: err.code, Message: err.message}})
}

func decodeJSON(r *http.Request, v any) *apiError {
	decoder := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
	if err := decoder.Decode(v); err != nil {
		return errBadPath()
	}
	return nil
}

// buildEntry 由文件信息构造条目对象。
func buildEntry(virtual string, info fs.FileInfo) entry {
	name := info.Name()
	ext := entryExt(name)
	return entry{
		Name:  name,
		Path:  virtual,
		IsDir: info.IsDir(),
		Size:  info.Size(),
		Mtime: info.ModTime().UnixMilli(),
		Mode:  fmt.Sprintf("%04o", info.Mode().Perm()),
		Ext:   ext,
		Mime:  mimeForName(name, info.IsDir()),
	}
}

func entryExt(name string) string {
	if strings.HasPrefix(name, ".") && strings.Count(name, ".") == 1 {
		return ""
	}
	return strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
}

func parentVirtual(virtual string) string {
	if virtual == "/" {
		return "/"
	}
	parent := path.Dir(virtual)
	if parent == "." || parent == "" {
		return "/"
	}
	return parent
}

func compareEntries(a, b entry, field string) int {
	switch field {
	case "size":
		switch {
		case a.Size < b.Size:
			return -1
		case a.Size > b.Size:
			return 1
		}
		return 0
	case "mtime":
		switch {
		case a.Mtime < b.Mtime:
			return -1
		case a.Mtime > b.Mtime:
			return 1
		}
		return 0
	case "type":
		if a.Ext != b.Ext {
			return strings.Compare(a.Ext, b.Ext)
		}
		return 0
	default: // name
		an, bn := strings.ToLower(a.Name), strings.ToLower(b.Name)
		if an != bn {
			return strings.Compare(an, bn)
		}
		return strings.Compare(a.Name, b.Name)
	}
}

// sortEntries 先按目录优先、再按指定字段排序。
func sortEntries(entries []entry, field, order string) {
	desc := order == "desc"
	sort.SliceStable(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.IsDir != b.IsDir {
			return a.IsDir
		}
		cmp := compareEntries(a, b, field)
		if cmp == 0 {
			return strings.ToLower(a.Name) < strings.ToLower(b.Name)
		}
		if desc {
			return cmp > 0
		}
		return cmp < 0
	})
}

func (s *Server) handleList(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("path")
	if raw == "" {
		raw = "/"
	}
	res, aerr := s.resolve(raw)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	info, err := os.Stat(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !info.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}
	readDir, err := os.ReadDir(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}

	field := r.URL.Query().Get("sort")
	if field == "" {
		field = "name"
	}
	order := r.URL.Query().Get("order")
	if order != "desc" {
		order = "asc"
	}

	entries := make([]entry, 0, len(readDir))
	for _, de := range readDir {
		childInfo, err := de.Info()
		if err != nil {
			continue
		}
		entries = append(entries, buildEntry(path.Join(res.virtual, de.Name()), childInfo))
	}
	sortEntries(entries, field, order)

	writeJSON(w, http.StatusOK, map[string]any{
		"path":    res.virtual,
		"parent":  parentVirtual(res.virtual),
		"entries": entries,
	})
}

func (s *Server) handleTree(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("path")
	if raw == "" {
		raw = "/"
	}
	res, aerr := s.resolve(raw)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	info, err := os.Stat(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !info.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}
	readDir, err := os.ReadDir(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}

	entries := make([]entry, 0, len(readDir))
	for _, de := range readDir {
		if !de.IsDir() {
			continue
		}
		childInfo, err := de.Info()
		if err != nil {
			continue
		}
		entries = append(entries, buildEntry(path.Join(res.virtual, de.Name()), childInfo))
	}
	sortEntries(entries, "name", "asc")

	writeJSON(w, http.StatusOK, map[string]any{
		"path":    res.virtual,
		"entries": entries,
	})
}

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("path")
	if raw == "" {
		raw = "/"
	}
	res, aerr := s.resolve(raw)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	info, err := os.Stat(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}

	isText := false
	if !info.IsDir() && info.Mode().IsRegular() {
		isText = isTextFile(res.full, info.Size())
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"entry":    buildEntry(res.virtual, info),
		"rwx":      rwxString(info.Mode()),
		"readable": canAccess(res.full, accessRead),
		"writable": canAccess(res.full, accessWrite),
		"isText":   isText,
	})
}

func (s *Server) handleFile(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("path")
	if raw == "" {
		raw = "/"
	}
	res, aerr := s.resolve(raw)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	info, err := os.Stat(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if info.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}
	if info.Size() > maxTextBytes {
		writeAPIError(w, errTooLarge())
		return
	}

	file, err := os.Open(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxTextBytes+1))
	if err != nil {
		writeAPIError(w, errInternal(err))
		return
	}
	if int64(len(data)) > maxTextBytes {
		writeAPIError(w, errTooLarge())
		return
	}
	data = stripBOM(data)
	if !utf8.Valid(data) {
		writeAPIError(w, errNotText())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"path":     res.virtual,
		"content":  string(data),
		"size":     info.Size(),
		"mtime":    info.ModTime().UnixMilli(),
		"language": languageForName(filepath.Base(res.full)),
	})
}

func (s *Server) handleSaveFile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if int64(len(body.Content)) > maxTextBytes {
		writeAPIError(w, errTooLarge())
		return
	}
	if !utf8.ValidString(body.Content) {
		writeAPIError(w, errNotText())
		return
	}

	res, aerr := s.resolve(body.Path)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	targetFull, err := filepath.EvalSymlinks(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !withinRoot(s.root, targetFull) {
		writeAPIError(w, errBadPath())
		return
	}
	info, err := os.Stat(targetFull)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !info.Mode().IsRegular() {
		writeAPIError(w, errBadPath())
		return
	}
	if info.Size() > maxTextBytes {
		writeAPIError(w, errTooLarge())
		return
	}
	if info.Mode().Perm()&0o222 == 0 || !canAccess(targetFull, accessWrite) {
		writeAPIError(w, errForbidden("只读或没有权限访问该路径"))
		return
	}

	file, err := os.Open(targetFull)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	data, readErr := io.ReadAll(io.LimitReader(file, maxTextBytes+1))
	closeErr := file.Close()
	if readErr != nil {
		writeAPIError(w, errInternal(readErr))
		return
	}
	if closeErr != nil {
		writeAPIError(w, errInternal(closeErr))
		return
	}
	if int64(len(data)) > maxTextBytes {
		writeAPIError(w, errTooLarge())
		return
	}
	if !utf8.Valid(stripBOM(data)) {
		writeAPIError(w, errNotText())
		return
	}

	temp, err := os.CreateTemp(filepath.Dir(targetFull), ".kexplorer-save-*")
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	tempName := temp.Name()
	defer func() {
		_ = temp.Close()
		_ = os.Remove(tempName)
	}()
	if _, err := temp.Write([]byte(body.Content)); err != nil {
		writeAPIError(w, errInternal(err))
		return
	}
	if err := temp.Chmod(info.Mode().Perm()); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if err := temp.Sync(); err != nil {
		writeAPIError(w, errInternal(err))
		return
	}
	if err := temp.Close(); err != nil {
		writeAPIError(w, errInternal(err))
		return
	}
	if err := os.Rename(tempName, targetFull); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}

	info, err = os.Stat(targetFull)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":    true,
		"path":  res.virtual,
		"size":  info.Size(),
		"mtime": info.ModTime().UnixMilli(),
	})
}

func (s *Server) handleRaw(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("path")
	if raw == "" {
		raw = "/"
	}
	res, aerr := s.resolve(raw)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	info, err := os.Stat(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if info.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}
	file, err := os.Open(res.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	defer file.Close()

	name := filepath.Base(res.full)
	contentType := mimeForName(name, false)
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", fmt.Sprintf("%s; filename=\"%s\"; filename*=UTF-8''%s",
		disposition, asciiFallbackName(name), rfc5987Escape(name)))

	http.ServeContent(w, r, name, info.ModTime(), file)
}

func (s *Server) handleMkdir(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string `json:"path"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	res, aerr := s.resolve(body.Path)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if err := os.Mkdir(res.full, 0o755); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMkfile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string `json:"path"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	res, aerr := s.resolve(body.Path)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	file, err := os.OpenFile(res.full, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if err := file.Close(); err != nil {
		writeAPIError(w, errInternal(err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// validateEntryName 校验用户输入的文件名（不允许路径分隔符与特殊名）。
func validateEntryName(name string) *apiError {
	if name == "" || name == "." || name == ".." ||
		strings.ContainsAny(name, "/\\") || strings.ContainsRune(name, '\x00') {
		return errInvalidName()
	}
	return nil
}

func (s *Server) handleRename(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string `json:"path"`
		Name string `json:"name"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if aerr := validateEntryName(body.Name); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	res, aerr := s.resolve(body.Path)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if res.virtual == "/" {
		writeAPIError(w, errForbidden("不能重命名根目录"))
		return
	}
	if _, err := os.Lstat(res.full); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}

	targetFull := filepath.Join(filepath.Dir(res.full), body.Name)
	if !withinRoot(s.root, targetFull) {
		writeAPIError(w, errBadPath())
		return
	}
	targetVirtual := path.Join(path.Dir(res.virtual), body.Name)
	if _, err := os.Lstat(targetFull); err == nil {
		writeAPIError(w, errExists("同名文件已存在"))
		return
	} else if !errors.Is(err, fs.ErrNotExist) {
		writeAPIError(w, errInternal(err))
		return
	}
	if err := os.Rename(res.full, targetFull); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": targetVirtual})
}

func (s *Server) handleDelete(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paths []string `json:"paths"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if len(body.Paths) == 0 {
		writeAPIError(w, errBadPath())
		return
	}

	deleted := 0
	for _, p := range body.Paths {
		res, aerr := s.resolve(p)
		if aerr != nil {
			writeAPIError(w, aerr)
			return
		}
		if res.virtual == "/" {
			writeAPIError(w, errForbidden("不能删除根目录"))
			return
		}
		if _, err := os.Lstat(res.full); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			writeAPIError(w, mapFSError(err))
			return
		}
		if err := os.RemoveAll(res.full); err != nil {
			writeAPIError(w, mapFSError(err))
			return
		}
		deleted++
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deleted": deleted})
}

// isSameOrInside 判断 child 是否等于 parent 或位于 parent 之内。
func isSameOrInside(parent, child string) bool {
	rel, err := filepath.Rel(parent, child)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

// uniqueTarget 在目录内生成不冲突的目标路径，冲突时追加 " (n)" 后缀。
func uniqueTarget(dir, name string, isDir bool) (string, error) {
	candidate := filepath.Join(dir, name)
	if _, err := os.Lstat(candidate); errors.Is(err, fs.ErrNotExist) {
		return candidate, nil
	}

	stem, ext := name, ""
	if !isDir && !strings.HasPrefix(name, ".") {
		if idx := strings.LastIndex(name, "."); idx > 0 {
			stem, ext = name[:idx], name[idx:]
		}
	}
	for i := 1; i <= 10000; i++ {
		candidate = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", stem, i, ext))
		if _, err := os.Lstat(candidate); errors.Is(err, fs.ErrNotExist) {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("无法为 %s 生成不冲突的文件名", name)
}

func copyPath(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return copyFile(src, dst, info)
	}
	if err := os.Mkdir(dst, info.Mode().Perm()); err != nil {
		return err
	}
	children, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, child := range children {
		if err := copyPath(filepath.Join(src, child.Name()), filepath.Join(dst, child.Name())); err != nil {
			return err
		}
	}
	return os.Chtimes(dst, time.Now(), info.ModTime())
}

func copyFile(src, dst string, info fs.FileInfo) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		os.Remove(dst)
		return err
	}
	return os.Chtimes(dst, time.Now(), info.ModTime())
}

// handleTransfer 实现 copy 与 move（move 时跨设备回退为复制后删除）。
func (s *Server) handleTransfer(w http.ResponseWriter, r *http.Request, move bool) {
	var body struct {
		Paths []string `json:"paths"`
		Dest  string   `json:"dest"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if len(body.Paths) == 0 {
		writeAPIError(w, errBadPath())
		return
	}

	destRes, aerr := s.resolve(body.Dest)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	destInfo, err := os.Stat(destRes.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !destInfo.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}

	newPaths := make([]string, 0, len(body.Paths))
	for _, p := range body.Paths {
		srcRes, aerr := s.resolve(p)
		if aerr != nil {
			writeAPIError(w, aerr)
			return
		}
		if srcRes.virtual == "/" {
			writeAPIError(w, errForbidden("不能对根目录执行该操作"))
			return
		}
		srcInfo, err := os.Lstat(srcRes.full)
		if err != nil {
			writeAPIError(w, mapFSError(err))
			return
		}
		if srcInfo.IsDir() && isSameOrInside(srcRes.full, destRes.full) {
			writeAPIError(w, errForbidden("不能把目录复制或移动到自身或其子目录"))
			return
		}

		targetFull, err := uniqueTarget(destRes.full, filepath.Base(srcRes.full), srcInfo.IsDir())
		if err != nil {
			writeAPIError(w, errInternal(err))
			return
		}

		if move {
			if err := os.Rename(srcRes.full, targetFull); err != nil {
				if !errors.Is(err, syscall.EXDEV) {
					writeAPIError(w, mapFSError(err))
					return
				}
				// 跨设备：先复制再删除源。
				if err := copyPath(srcRes.full, targetFull); err != nil {
					writeAPIError(w, mapFSError(err))
					return
				}
				if err := os.RemoveAll(srcRes.full); err != nil {
					writeAPIError(w, mapFSError(err))
					return
				}
			}
		} else if err := copyPath(srcRes.full, targetFull); err != nil {
			writeAPIError(w, mapFSError(err))
			return
		}

		newPaths = append(newPaths, path.Join(destRes.virtual, filepath.Base(targetFull)))
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "entries": newPaths})
}

// parseMode 解析 3~4 位八进制权限字符串。
func parseMode(raw []byte) (fs.FileMode, *apiError) {
	text := strings.TrimSpace(string(raw))
	if unquoted, err := strconv.Unquote(text); err == nil {
		text = unquoted
	}
	text = strings.TrimSpace(text)
	if strings.HasPrefix(text, "0o") || strings.HasPrefix(text, "0O") {
		text = text[2:]
	}
	if len(text) < 3 || len(text) > 4 {
		return 0, errInvalidMode()
	}
	value, err := strconv.ParseUint(text, 8, 32)
	if err != nil || value > 0o777 {
		return 0, errInvalidMode()
	}
	return fs.FileMode(value), nil
}

func (s *Server) handleChmod(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string          `json:"path"`
		Mode json.RawMessage `json:"mode"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if len(body.Mode) == 0 {
		writeAPIError(w, errInvalidMode())
		return
	}
	mode, aerr := parseMode(body.Mode)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	res, aerr := s.resolve(body.Path)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if res.virtual == "/" {
		writeAPIError(w, errForbidden("不能修改根目录权限"))
		return
	}
	if _, err := os.Lstat(res.full); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if err := os.Chmod(res.full, mode); err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "mode": fmt.Sprintf("%04o", mode)})
}

// sanitizeUploadName 去掉浏览器可能携带的目录部分。
func sanitizeUploadName(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	return path.Base(name)
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeAPIError(w, errBadPath())
		return
	}
	defer r.MultipartForm.RemoveAll()

	rawPath := r.FormValue("path")
	if rawPath == "" {
		rawPath = "/"
	}
	destRes, aerr := s.resolve(rawPath)
	if aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	destInfo, err := os.Stat(destRes.full)
	if err != nil {
		writeAPIError(w, mapFSError(err))
		return
	}
	if !destInfo.IsDir() {
		writeAPIError(w, errBadPath())
		return
	}

	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		writeAPIError(w, errBadPath())
		return
	}

	entries := make([]entry, 0, len(files))
	for _, header := range files {
		name := sanitizeUploadName(header.Filename)
		if aerr := validateEntryName(name); aerr != nil {
			writeAPIError(w, aerr)
			return
		}
		targetFull := filepath.Join(destRes.full, name)
		if !withinRoot(s.root, targetFull) {
			writeAPIError(w, errBadPath())
			return
		}
		if info, err := os.Lstat(targetFull); err == nil && info.IsDir() {
			writeAPIError(w, errExists("同名目录已存在"))
			return
		}

		src, err := header.Open()
		if err != nil {
			writeAPIError(w, errInternal(err))
			return
		}
		temp, err := os.CreateTemp(destRes.full, ".kexplorer-upload-*")
		if err != nil {
			src.Close()
			writeAPIError(w, mapFSError(err))
			return
		}
		tempName := temp.Name()

		written, copyErr := io.Copy(temp, io.LimitReader(src, s.maxUploadBytes+1))
		src.Close()
		if copyErr != nil {
			temp.Close()
			os.Remove(tempName)
			writeAPIError(w, errInternal(copyErr))
			return
		}
		if err := temp.Close(); err != nil {
			os.Remove(tempName)
			writeAPIError(w, errInternal(err))
			return
		}
		if written > s.maxUploadBytes {
			os.Remove(tempName)
			writeAPIError(w, errTooLarge())
			return
		}
		if err := os.Chmod(tempName, 0o644); err != nil {
			os.Remove(tempName)
			writeAPIError(w, mapFSError(err))
			return
		}
		if err := os.Rename(tempName, targetFull); err != nil {
			os.Remove(tempName)
			writeAPIError(w, mapFSError(err))
			return
		}

		info, err := os.Stat(targetFull)
		if err != nil {
			writeAPIError(w, mapFSError(err))
			return
		}
		entries = append(entries, buildEntry(path.Join(destRes.virtual, name), info))
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "entries": entries})
}

// staticOrigin 标识前端静态资源的实际来源。
type staticOrigin int

const (
	staticOriginNone staticOrigin = iota
	staticOriginDisk
	staticOriginEmbedded
)

// initStatic 按固定优先级选择静态资源来源：
// 磁盘目录存在 → 磁盘；否则嵌入产物含 index.html → 内置；否则无。
func (s *Server) initStatic() {
	s.staticFS, s.staticOrigin = selectStaticSource(s.dist, webdist.FS, webdist.HasIndex())
}

// selectStaticSource 是来源选择的具体实现。传入嵌入文件系统与是否存在
// index.html 的判定结果，便于测试用 fstest.MapFS 注入确定性的嵌入产物。
func selectStaticSource(dist string, embedded fs.FS, embeddedHasIndex bool) (fs.FS, staticOrigin) {
	if dist != "" && isDir(dist) {
		return os.DirFS(dist), staticOriginDisk
	}
	if embeddedHasIndex && embedded != nil {
		return embedded, staticOriginEmbedded
	}
	return nil, staticOriginNone
}

// staticLabel 返回便于日志阅读的前端来源描述。
func (s *Server) staticLabel() string {
	switch s.staticOrigin {
	case staticOriginDisk:
		return "磁盘 " + s.dist
	case staticOriginEmbedded:
		return "内置"
	default:
		return "无"
	}
}

func (s *Server) staticHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if s.staticOrigin == staticOriginNone || s.staticFS == nil {
			if r.URL.Path == "/" || r.URL.Path == "" {
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store")
				fmt.Fprintln(w, "KExplorer API 服务已启动；未找到前端产物目录，当前仅提供 /api/* 接口。")
				return
			}
			http.NotFound(w, r)
			return
		}
		if hasParentSegment(r.URL.Path) {
			http.NotFound(w, r)
			return
		}

		clean := path.Clean("/" + r.URL.Path)
		name := strings.TrimPrefix(clean, "/")
		if name == "" {
			name = "."
		}
		if !fs.ValidPath(name) {
			http.NotFound(w, r)
			return
		}
		if info, err := fs.Stat(s.staticFS, name); err == nil && !info.IsDir() {
			serveStaticFile(w, r, s.staticFS, name, info)
			return
		}
		// SPA 回退：目录请求与未知路由都返回 index.html。
		if info, err := fs.Stat(s.staticFS, "index.html"); err == nil && !info.IsDir() {
			serveStaticFile(w, r, s.staticFS, "index.html", info)
			return
		}
		http.NotFound(w, r)
	})
}

// hasParentSegment 判断原始请求路径中是否包含 ".." 路径段。
func hasParentSegment(p string) bool {
	for _, segment := range strings.Split(p, "/") {
		if segment == ".." {
			return true
		}
	}
	return false
}

// serveStaticFile 从任意 fs.FS 提供单个静态文件，保持 Content-Type、
// Content-Length 与 HEAD 无响应体等语义。
func serveStaticFile(w http.ResponseWriter, r *http.Request, fsys fs.FS, name string, info fs.FileInfo) {
	file, err := fsys.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	seeker, ok := file.(io.ReadSeeker)
	if !ok {
		http.Error(w, "static file is not seekable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", mimeForName(path.Base(name), false))
	http.ServeContent(w, r, path.Base(name), info.ModTime(), seeker)
}

func stripBOM(data []byte) []byte {
	if bytes.HasPrefix(data, utf8BOM) {
		return data[len(utf8BOM):]
	}
	return data
}

func isTextFile(full string, size int64) bool {
	if size > maxTextBytes {
		return false
	}
	file, err := os.Open(full)
	if err != nil {
		return false
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxTextBytes+1))
	if err != nil || int64(len(data)) > maxTextBytes {
		return false
	}
	return utf8.Valid(stripBOM(data))
}

func rwxString(mode fs.FileMode) string {
	const symbols = "rwxrwxrwx"
	buf := []byte("---------")
	perm := mode.Perm()
	for i := 0; i < 9; i++ {
		if perm&(1<<uint(8-i)) != 0 {
			buf[i] = symbols[i]
		}
	}
	return string(buf)
}

func canAccess(full string, mode uint32) bool {
	return syscall.Access(full, mode) == nil
}

func asciiFallbackName(name string) string {
	var builder strings.Builder
	for _, r := range name {
		if r < 0x20 || r > 0x7e || r == '"' || r == '\\' {
			builder.WriteByte('_')
			continue
		}
		builder.WriteRune(r)
	}
	return builder.String()
}

func rfc5987Escape(value string) string {
	var builder strings.Builder
	for i := 0; i < len(value); i++ {
		c := value[i]
		if isAttrChar(c) {
			builder.WriteByte(c)
			continue
		}
		fmt.Fprintf(&builder, "%%%02X", c)
	}
	return builder.String()
}

func isAttrChar(c byte) bool {
	switch {
	case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		return true
	}
	switch c {
	case '!', '#', '$', '&', '+', '-', '.', '^', '_', '`', '|', '~':
		return true
	}
	return false
}

func isDir(p string) bool {
	info, err := os.Stat(p)
	return err == nil && info.IsDir()
}

// mimeByExt 是固定的扩展名到 MIME 映射，避免依赖系统 mime.types。
var mimeByExt = map[string]string{
	"txt":      "text/plain",
	"md":       "text/markdown",
	"markdown": "text/markdown",
	"html":     "text/html",
	"htm":      "text/html",
	"css":      "text/css",
	"js":       "text/javascript",
	"mjs":      "text/javascript",
	"ts":       "text/typescript",
	"json":     "application/json",
	"xml":      "application/xml",
	"yml":      "application/yaml",
	"yaml":     "application/yaml",
	"svg":      "image/svg+xml",
	"png":      "image/png",
	"jpg":      "image/jpeg",
	"jpeg":     "image/jpeg",
	"gif":      "image/gif",
	"webp":     "image/webp",
	"bmp":      "image/bmp",
	"ico":      "image/x-icon",
	"pdf":      "application/pdf",
	"zip":      "application/zip",
	"gz":       "application/gzip",
	"tar":      "application/x-tar",
	"7z":       "application/x-7z-compressed",
	"rar":      "application/vnd.rar",
	"mp3":      "audio/mpeg",
	"wav":      "audio/wav",
	"ogg":      "audio/ogg",
	"mp4":      "video/mp4",
	"webm":     "video/webm",
	"mov":      "video/quicktime",
	"woff":     "font/woff",
	"woff2":    "font/woff2",
	"ttf":      "font/ttf",
	"otf":      "font/otf",
	"sh":       "text/x-shellscript",
	"go":       "text/x-go",
	"php":      "text/x-php",
	"py":       "text/x-python",
	"java":     "text/x-java-source",
	"c":        "text/x-c",
	"h":        "text/x-c",
	"cpp":      "text/x-c++",
	"sql":      "application/sql",
	"ini":      "text/plain",
}

func mimeForName(name string, isDirEntry bool) string {
	if isDirEntry {
		return "inode/directory"
	}
	if mime, ok := mimeByExt[entryExt(name)]; ok {
		return mime
	}
	return "application/octet-stream"
}

var languageByExt = map[string]string{
	"js":       "javascript",
	"mjs":      "javascript",
	"ts":       "typescript",
	"php":      "php",
	"json":     "json",
	"md":       "markdown",
	"markdown": "markdown",
	"css":      "css",
	"html":     "html",
	"htm":      "html",
	"xml":      "xml",
	"yml":      "yaml",
	"yaml":     "yaml",
	"sh":       "bash",
	"bash":     "bash",
	"go":       "go",
	"py":       "python",
	"python":   "python",
	"java":     "java",
	"c":        "c",
	"h":        "c",
	"cpp":      "cpp",
	"sql":      "sql",
	"ini":      "ini",
	"txt":      "plaintext",
	"plain":    "plaintext",
}

func languageForName(name string) string {
	if language, ok := languageByExt[entryExt(name)]; ok {
		return language
	}
	return "plaintext"
}
