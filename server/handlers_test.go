package main

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// ---------- 测试辅助 ----------

func newTestServer(t *testing.T) *Server {
	t.Helper()
	root := t.TempDir()
	s := newServer(root, filepath.Join(t.TempDir(), "no-dist"))
	// API 测试不关心静态来源；显式固定为 none，避免 server/webdist/dist
	// 残留构建产物导致测试结果随本地构建状态漂移。
	s.staticFS = nil
	s.staticOrigin = staticOriginNone
	return s
}

// newStaticTestServer 构造一个显式指定静态来源的服务实例，便于用
// fstest.MapFS 注入嵌入产物，得到与本地构建状态无关的确定性测试。
func newStaticTestServer(t *testing.T, staticFS fs.FS, origin staticOrigin) *Server {
	t.Helper()
	s := newServer(t.TempDir(), filepath.Join(t.TempDir(), "no-dist"))
	s.staticFS = staticFS
	s.staticOrigin = origin
	return s
}

func mustMkdirAll(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("创建目录 %s 失败: %v", dir, err)
	}
}

func mustWriteFile(t *testing.T, name string, content string) {
	t.Helper()
	if err := os.WriteFile(name, []byte(content), 0o644); err != nil {
		t.Fatalf("写入文件 %s 失败: %v", name, err)
	}
}

func doRequest(t *testing.T, s *Server, method, target string, body io.Reader, contentType string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, body)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	s.handler().ServeHTTP(rec, req)
	return rec
}

func doJSON(t *testing.T, s *Server, method, target string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("序列化请求体失败: %v", err)
		}
		body = bytes.NewReader(data)
	}
	return doRequest(t, s, method, target, body, "application/json")
}

func doRequestWithCookies(t *testing.T, s *Server, method, target string, body io.Reader, contentType string, cookies []*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, body)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	for _, cookie := range cookies {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	s.handler().ServeHTTP(rec, req)
	return rec
}

// enableAuth 为测试服务启用密码保护，密码摘要与签名密钥均来自 newAuthState。
func enableAuth(t *testing.T, s *Server, password string) {
	t.Helper()
	auth, err := newAuthState(password)
	if err != nil {
		t.Fatalf("创建鉴权状态失败: %v", err)
	}
	s.auth = auth
}

// sessionCookieAt 基于给定时间生成一个可用于请求的会话 Cookie。
func sessionCookieAt(t *testing.T, s *Server, now time.Time) *http.Cookie {
	t.Helper()
	if s.auth == nil {
		t.Fatalf("服务未启用鉴权，无法生成会话 Cookie")
	}
	return &http.Cookie{Name: sessionCookieName, Value: s.auth.issueToken(now)}
}

func requireStatus(t *testing.T, rec *httptest.ResponseRecorder, want int) {
	t.Helper()
	if rec.Code != want {
		t.Fatalf("状态码 = %d，期望 %d，响应 = %s", rec.Code, want, rec.Body.String())
	}
}

func requireError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	requireStatus(t, rec, status)
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("错误响应不是 JSON: %v，响应 = %s", err, rec.Body.String())
	}
	if body.Error.Code != code {
		t.Fatalf("错误码 = %q，期望 %q", body.Error.Code, code)
	}
	if body.Error.Message == "" {
		t.Fatalf("错误信息为空")
	}
}

func decodeInto(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("解析响应失败: %v，响应 = %s", err, rec.Body.String())
	}
}

type listResponse struct {
	Path    string  `json:"path"`
	Parent  string  `json:"parent"`
	Entries []entry `json:"entries"`
}

type treeResponse struct {
	Path    string  `json:"path"`
	Entries []entry `json:"entries"`
}

func entryNames(entries []entry) []string {
	names := make([]string, len(entries))
	for i, e := range entries {
		names[i] = e.Name
	}
	return names
}

func buildMultipart(t *testing.T, uploadPath string, files map[string]string) (io.Reader, string) {
	t.Helper()
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	if err := writer.WriteField("path", uploadPath); err != nil {
		t.Fatalf("写入 path 字段失败: %v", err)
	}
	for name, content := range files {
		part, err := writer.CreateFormFile("files", name)
		if err != nil {
			t.Fatalf("创建表单文件失败: %v", err)
		}
		if _, err := io.WriteString(part, content); err != nil {
			t.Fatalf("写入表单内容失败: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("关闭 multipart writer 失败: %v", err)
	}
	return &buf, writer.FormDataContentType()
}

// ---------- 路径安全 ----------

func TestPathTraversalRejected(t *testing.T) {
	s := newTestServer(t)
	mustWriteFile(t, filepath.Join(s.root, "README.md"), "hello")

	targets := []string{
		"/api/list?path=/../..",
		"/api/list?path=..%2F..",
		"/api/list?path=" + url.QueryEscape("/../../etc/passwd"),
		"/api/list?path=" + url.QueryEscape(s.root+"/../../etc/passwd"),
		"/api/file?path=" + url.QueryEscape("/a/../../etc/passwd"),
		"/api/raw?path=" + url.QueryEscape("/../README.md"),
		"/api/tree?path=" + url.QueryEscape("../../"),
	}
	for _, target := range targets {
		rec := doRequest(t, s, http.MethodGet, target, nil, "")
		requireError(t, rec, http.StatusBadRequest, "BAD_PATH")
	}

	rec := doRequest(t, s, http.MethodGet, "/api/list?path=/", nil, "")
	requireStatus(t, rec, http.StatusOK)
}

func TestSymlinkEscapeRejected(t *testing.T) {
	s := newTestServer(t)
	outside := t.TempDir()
	mustWriteFile(t, filepath.Join(outside, "secret.txt"), "secret")

	if err := os.Symlink(outside, filepath.Join(s.root, "escape")); err != nil {
		t.Fatalf("创建符号链接失败: %v", err)
	}
	requireError(t, doRequest(t, s, http.MethodGet, "/api/list?path=/escape", nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/file?path="+url.QueryEscape("/escape/secret.txt"), nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/raw?path="+url.QueryEscape("/escape/secret.txt"), nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/escape/secret.txt", "content": "changed"}), http.StatusBadRequest, "BAD_PATH")
	if data, err := os.ReadFile(filepath.Join(outside, "secret.txt")); err != nil || string(data) != "secret" {
		t.Fatalf("符号链接逃逸保存修改了外部文件: %q, err = %v", data, err)
	}

	// 指向根目录内部的符号链接仍应可用。
	mustWriteFile(t, filepath.Join(s.root, "real.txt"), "inside")
	if err := os.Symlink(filepath.Join(s.root, "real.txt"), filepath.Join(s.root, "link.txt")); err != nil {
		t.Fatalf("创建内部符号链接失败: %v", err)
	}
	rec := doRequest(t, s, http.MethodGet, "/api/file?path=/link.txt", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var body struct {
		Content string `json:"content"`
	}
	decodeInto(t, rec, &body)
	if body.Content != "inside" {
		t.Fatalf("内容 = %q，期望 %q", body.Content, "inside")
	}

	rec = doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/link.txt", "content": "updated"})
	requireStatus(t, rec, http.StatusOK)
	if data, err := os.ReadFile(filepath.Join(s.root, "real.txt")); err != nil || string(data) != "updated" {
		t.Fatalf("内部符号链接保存后的目标内容 = %q, err = %v", data, err)
	}
	if info, err := os.Lstat(filepath.Join(s.root, "link.txt")); err != nil {
		t.Fatalf("读取内部符号链接状态失败: %v", err)
	} else if info.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("内部符号链接在保存后被替换: %v", info.Mode())
	}
}

// ---------- 列表与树 ----------

func TestListSortAndParent(t *testing.T) {
	s := newTestServer(t)
	mustMkdirAll(t, filepath.Join(s.root, "Alpha"))
	mustMkdirAll(t, filepath.Join(s.root, "beta"))
	mustWriteFile(t, filepath.Join(s.root, ".hidden"), "")
	mustWriteFile(t, filepath.Join(s.root, "A.txt"), "a")
	mustWriteFile(t, filepath.Join(s.root, "b.txt"), "bbbbb")

	rec := doRequest(t, s, http.MethodGet, "/api/list?path=/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if got := rec.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}

	var resp listResponse
	decodeInto(t, rec, &resp)
	if resp.Path != "/" || resp.Parent != "/" {
		t.Fatalf("path/parent = %q/%q，期望 //", resp.Path, resp.Parent)
	}
	want := []string{"Alpha", "beta", ".hidden", "A.txt", "b.txt"}
	if got := entryNames(resp.Entries); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("name/asc 排序 = %v，期望 %v", got, want)
	}
	for _, e := range resp.Entries {
		if e.Mtime <= 0 {
			t.Fatalf("条目 %s 的 mtime 未按毫秒返回: %d", e.Name, e.Mtime)
		}
		if len(e.Mode) != 4 {
			t.Fatalf("条目 %s 的 mode = %q，期望 4 位八进制字符串", e.Name, e.Mode)
		}
	}
	if resp.Entries[3].Ext != "txt" || resp.Entries[3].Mime != "text/plain" {
		t.Fatalf("A.txt 的 ext/mime = %q/%q", resp.Entries[3].Ext, resp.Entries[3].Mime)
	}

	sub := doRequest(t, s, http.MethodGet, "/api/list?path=/Alpha", nil, "")
	requireStatus(t, sub, http.StatusOK)
	var subResp listResponse
	decodeInto(t, sub, &subResp)
	if subResp.Path != "/Alpha" || subResp.Parent != "/" || len(subResp.Entries) != 0 {
		t.Fatalf("子目录列表 = %+v", subResp)
	}

	// 目录始终在前，再按 size 降序。
	desc := doRequest(t, s, http.MethodGet, "/api/list?path=/&sort=size&order=desc", nil, "")
	requireStatus(t, desc, http.StatusOK)
	var descResp listResponse
	decodeInto(t, desc, &descResp)
	if !descResp.Entries[0].IsDir || !descResp.Entries[1].IsDir {
		t.Fatalf("size/desc 时目录未排在最前: %v", entryNames(descResp.Entries))
	}
	if got := entryNames(descResp.Entries[2:]); strings.Join(got, ",") != "b.txt,A.txt,.hidden" {
		t.Fatalf("size/desc 文件顺序 = %v", got)
	}

	// 非目录路径应被拒绝。
	requireError(t, doRequest(t, s, http.MethodGet, "/api/list?path=/A.txt", nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/list?path=/nope", nil, ""), http.StatusNotFound, "NOT_FOUND")
}

func TestTreeOnlyDirs(t *testing.T) {
	s := newTestServer(t)
	mustMkdirAll(t, filepath.Join(s.root, "zeta"))
	mustMkdirAll(t, filepath.Join(s.root, "Alpha"))
	mustWriteFile(t, filepath.Join(s.root, "file.txt"), "x")

	rec := doRequest(t, s, http.MethodGet, "/api/tree?path=/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var resp treeResponse
	decodeInto(t, rec, &resp)
	if resp.Path != "/" {
		t.Fatalf("path = %q", resp.Path)
	}
	if got := entryNames(resp.Entries); strings.Join(got, ",") != "Alpha,zeta" {
		t.Fatalf("tree 结果 = %v", got)
	}
	for _, e := range resp.Entries {
		if !e.IsDir {
			t.Fatalf("tree 返回了非目录条目: %s", e.Name)
		}
	}
}

// ---------- 文本读取 ----------

func TestFileReadAndValidation(t *testing.T) {
	s := newTestServer(t)

	mustWriteFile(t, filepath.Join(s.root, "notes.md"), "\xef\xbb\xbf# hello")
	rec := doRequest(t, s, http.MethodGet, "/api/file?path=/notes.md", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var body struct {
		Path     string `json:"path"`
		Content  string `json:"content"`
		Size     int64  `json:"size"`
		Mtime    int64  `json:"mtime"`
		Language string `json:"language"`
	}
	decodeInto(t, rec, &body)
	if body.Content != "# hello" {
		t.Fatalf("BOM 未去除，content = %q", body.Content)
	}
	if body.Path != "/notes.md" || body.Language != "markdown" {
		t.Fatalf("path/language = %q/%q", body.Path, body.Language)
	}
	if body.Size != int64(len("\xef\xbb\xbf# hello")) || body.Mtime <= 0 {
		t.Fatalf("size/mtime = %d/%d", body.Size, body.Mtime)
	}

	mustWriteFile(t, filepath.Join(s.root, "app.js"), "console.log(1)")
	rec = doRequest(t, s, http.MethodGet, "/api/file?path=/app.js", nil, "")
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &body)
	if body.Language != "javascript" {
		t.Fatalf("js 的 language = %q", body.Language)
	}

	if err := os.WriteFile(filepath.Join(s.root, "bad.bin"), []byte{0xff, 0xfe, 0x00}, 0o644); err != nil {
		t.Fatal(err)
	}
	requireError(t, doRequest(t, s, http.MethodGet, "/api/file?path=/bad.bin", nil, ""), http.StatusUnsupportedMediaType, "NOT_TEXT")

	big := filepath.Join(s.root, "big.txt")
	if err := os.WriteFile(big, bytes.Repeat([]byte("a"), int(maxTextBytes)+1), 0o644); err != nil {
		t.Fatal(err)
	}
	requireError(t, doRequest(t, s, http.MethodGet, "/api/file?path=/big.txt", nil, ""), http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE")

	requireError(t, doRequest(t, s, http.MethodGet, "/api/file?path=/", nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/file?path=/missing.txt", nil, ""), http.StatusNotFound, "NOT_FOUND")
}

// ---------- 文本保存 ----------

func TestFileSaveAndReadBack(t *testing.T) {
	s := newTestServer(t)
	full := filepath.Join(s.root, "notes.txt")
	mustWriteFile(t, full, "old content")
	if err := os.Chmod(full, 0o750); err != nil {
		t.Fatal(err)
	}

	content := "第一行\nconst answer = 42;\n"
	rec := doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/notes.txt", "content": content})
	requireStatus(t, rec, http.StatusOK)
	var resp struct {
		OK    bool   `json:"ok"`
		Path  string `json:"path"`
		Size  int64  `json:"size"`
		Mtime int64  `json:"mtime"`
	}
	decodeInto(t, rec, &resp)
	info, err := os.Stat(full)
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || resp.Path != "/notes.txt" || resp.Size != int64(len(content)) || resp.Mtime != info.ModTime().UnixMilli() {
		t.Fatalf("save 响应 = %+v，磁盘 size/mtime = %d/%d", resp, info.Size(), info.ModTime().UnixMilli())
	}
	if info.Mode().Perm() != 0o750 {
		t.Fatalf("保存后权限 = %04o，期望 0750", info.Mode().Perm())
	}
	data, err := os.ReadFile(full)
	if err != nil || string(data) != content {
		t.Fatalf("保存后的磁盘内容 = %q, err = %v", data, err)
	}

	rec = doRequest(t, s, http.MethodGet, "/api/file?path=/notes.txt", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var readBack struct {
		Content string `json:"content"`
		Size    int64  `json:"size"`
		Mtime   int64  `json:"mtime"`
	}
	decodeInto(t, rec, &readBack)
	if readBack.Content != content || readBack.Size != resp.Size || readBack.Mtime != resp.Mtime {
		t.Fatalf("保存后读回 = %+v，save 响应 = %+v", readBack, resp)
	}
}

func TestFileSaveValidation(t *testing.T) {
	s := newTestServer(t)

	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/", "content": "x"}), http.StatusBadRequest, "BAD_PATH")
	if !isDir(s.root) {
		t.Fatalf("保存目录请求破坏了根目录")
	}

	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/../save-escape.txt", "content": "x"}), http.StatusBadRequest, "BAD_PATH")
	if _, err := os.Stat(filepath.Join(filepath.Dir(s.root), "save-escape.txt")); !os.IsNotExist(err) {
		t.Fatalf("路径逃逸请求在根目录外创建了文件: %v", err)
	}

	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/missing.txt", "content": "x"}), http.StatusNotFound, "NOT_FOUND")
	if _, err := os.Stat(filepath.Join(s.root, "missing.txt")); !os.IsNotExist(err) {
		t.Fatalf("保存不存在的路径时意外创建了文件: %v", err)
	}

	readOnly := filepath.Join(s.root, "readonly.txt")
	mustWriteFile(t, readOnly, "readonly")
	if err := os.Chmod(readOnly, 0o444); err != nil {
		t.Fatal(err)
	}
	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/readonly.txt", "content": "changed"}), http.StatusForbidden, "FORBIDDEN")
	if data, err := os.ReadFile(readOnly); err != nil || string(data) != "readonly" {
		t.Fatalf("只读文件内容被修改: %q, err = %v", data, err)
	}
	if info, err := os.Stat(readOnly); err != nil {
		t.Fatalf("读取只读文件状态失败: %v", err)
	} else if info.Mode().Perm() != 0o444 {
		t.Fatalf("只读文件权限被修改: %v", info.Mode())
	}

	binary := filepath.Join(s.root, "binary.dat")
	binaryContent := []byte{0xff, 0xfe, 0x00, 0x80}
	if err := os.WriteFile(binary, binaryContent, 0o644); err != nil {
		t.Fatal(err)
	}
	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/binary.dat", "content": "text"}), http.StatusUnsupportedMediaType, "NOT_TEXT")
	if data, err := os.ReadFile(binary); err != nil || !bytes.Equal(data, binaryContent) {
		t.Fatalf("非 UTF-8 文件被修改: %v, err = %v", data, err)
	}

	original := filepath.Join(s.root, "original.txt")
	mustWriteFile(t, original, "keep me")
	tooLargeContent := strings.Repeat("a", int(maxTextBytes)+1)
	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/original.txt", "content": tooLargeContent}), http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE")
	if data, err := os.ReadFile(original); err != nil || string(data) != "keep me" {
		t.Fatalf("超限保存破坏了原文件: %q, err = %v", data, err)
	}

	big := filepath.Join(s.root, "big.txt")
	if err := os.WriteFile(big, bytes.Repeat([]byte("a"), int(maxTextBytes)+1), 0o644); err != nil {
		t.Fatal(err)
	}
	requireError(t, doJSON(t, s, http.MethodPut, "/api/file", map[string]any{"path": "/big.txt", "content": "small"}), http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE")
	if info, err := os.Stat(big); err != nil {
		t.Fatalf("读取已有超限文件状态失败: %v", err)
	} else if info.Size() != maxTextBytes+1 {
		t.Fatalf("已有超限文件被修改，size = %d", info.Size())
	}

	entries, err := os.ReadDir(s.root)
	if err != nil {
		t.Fatal(err)
	}
	for _, de := range entries {
		if strings.HasPrefix(de.Name(), ".kexplorer-save-") {
			t.Fatalf("保存请求残留临时文件: %s", de.Name())
		}
	}
}

// ---------- 写操作 ----------

func TestMkdirMkfileRenameDelete(t *testing.T) {
	s := newTestServer(t)

	rec := doJSON(t, s, http.MethodPost, "/api/mkdir", map[string]any{"path": "/newdir"})
	requireStatus(t, rec, http.StatusOK)
	if !isDir(filepath.Join(s.root, "newdir")) {
		t.Fatalf("mkdir 未创建目录")
	}
	requireError(t, doJSON(t, s, http.MethodPost, "/api/mkdir", map[string]any{"path": "/newdir"}), http.StatusConflict, "EXISTS")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/mkdir", map[string]any{"path": "/a/b"}), http.StatusNotFound, "NOT_FOUND")

	rec = doJSON(t, s, http.MethodPost, "/api/mkfile", map[string]any{"path": "/new.txt"})
	requireStatus(t, rec, http.StatusOK)
	if _, err := os.Stat(filepath.Join(s.root, "new.txt")); err != nil {
		t.Fatalf("mkfile 未创建文件: %v", err)
	}
	requireError(t, doJSON(t, s, http.MethodPost, "/api/mkfile", map[string]any{"path": "/new.txt"}), http.StatusConflict, "EXISTS")

	rec = doJSON(t, s, http.MethodPost, "/api/mkfile", map[string]any{"path": "/old.txt"})
	requireStatus(t, rec, http.StatusOK)
	rec = doJSON(t, s, http.MethodPost, "/api/rename", map[string]any{"path": "/old.txt", "name": "renamed.txt"})
	requireStatus(t, rec, http.StatusOK)
	if _, err := os.Stat(filepath.Join(s.root, "renamed.txt")); err != nil {
		t.Fatalf("rename 未生效: %v", err)
	}

	requireError(t, doJSON(t, s, http.MethodPost, "/api/rename", map[string]any{"path": "/renamed.txt", "name": "new.txt"}), http.StatusConflict, "EXISTS")
	for _, name := range []string{"", ".", "..", "a/b", "a\\b"} {
		requireError(t, doJSON(t, s, http.MethodPost, "/api/rename", map[string]any{"path": "/renamed.txt", "name": name}), http.StatusBadRequest, "INVALID_NAME")
	}
	requireError(t, doJSON(t, s, http.MethodPost, "/api/rename", map[string]any{"path": "/", "name": "x"}), http.StatusForbidden, "FORBIDDEN")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/rename", map[string]any{"path": "/missing.txt", "name": "x"}), http.StatusNotFound, "NOT_FOUND")

	rec = doJSON(t, s, http.MethodPost, "/api/delete", map[string]any{"paths": []string{"/newdir", "/new.txt"}})
	requireStatus(t, rec, http.StatusOK)
	var delResp struct {
		OK      bool `json:"ok"`
		Deleted int  `json:"deleted"`
	}
	decodeInto(t, rec, &delResp)
	if !delResp.OK || delResp.Deleted != 2 {
		t.Fatalf("delete 响应 = %+v", delResp)
	}
	if _, err := os.Stat(filepath.Join(s.root, "newdir")); !os.IsNotExist(err) {
		t.Fatalf("newdir 未被删除")
	}
	requireError(t, doJSON(t, s, http.MethodPost, "/api/delete", map[string]any{"paths": []string{"/"}}), http.StatusForbidden, "FORBIDDEN")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/delete", map[string]any{"paths": []string{}}), http.StatusBadRequest, "BAD_PATH")
}

func TestCopyMoveAndNaming(t *testing.T) {
	s := newTestServer(t)
	mustMkdirAll(t, filepath.Join(s.root, "dest"))
	mustMkdirAll(t, filepath.Join(s.root, "src"))
	mustWriteFile(t, filepath.Join(s.root, "a.txt"), "A")
	mustWriteFile(t, filepath.Join(s.root, "src", "inner.txt"), "INNER")

	type transferResp struct {
		OK      bool     `json:"ok"`
		Entries []string `json:"entries"`
	}

	rec := doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/a.txt"}, "dest": "/dest"})
	requireStatus(t, rec, http.StatusOK)
	var resp transferResp
	decodeInto(t, rec, &resp)
	if len(resp.Entries) != 1 || resp.Entries[0] != "/dest/a.txt" {
		t.Fatalf("copy entries = %v", resp.Entries)
	}
	data, err := os.ReadFile(filepath.Join(s.root, "dest", "a.txt"))
	if err != nil || string(data) != "A" {
		t.Fatalf("复制后的内容 = %q, err = %v", data, err)
	}

	rec = doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/a.txt"}, "dest": "/dest"})
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if len(resp.Entries) != 1 || resp.Entries[0] != "/dest/a (1).txt" {
		t.Fatalf("同名文件后缀 = %v", resp.Entries)
	}

	rec = doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/src"}, "dest": "/dest"})
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if len(resp.Entries) != 1 || resp.Entries[0] != "/dest/src" {
		t.Fatalf("复制目录 = %v", resp.Entries)
	}
	if data, err := os.ReadFile(filepath.Join(s.root, "dest", "src", "inner.txt")); err != nil || string(data) != "INNER" {
		t.Fatalf("目录内文件未复制: %q, %v", data, err)
	}

	rec = doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/src"}, "dest": "/dest"})
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if len(resp.Entries) != 1 || resp.Entries[0] != "/dest/src (1)" {
		t.Fatalf("同名目录后缀 = %v", resp.Entries)
	}

	rec = doJSON(t, s, http.MethodPost, "/api/move", map[string]any{"paths": []string{"/a.txt"}, "dest": "/dest"})
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if len(resp.Entries) != 1 || resp.Entries[0] != "/dest/a (2).txt" {
		t.Fatalf("move entries = %v", resp.Entries)
	}
	if _, err := os.Stat(filepath.Join(s.root, "a.txt")); !os.IsNotExist(err) {
		t.Fatalf("move 后源文件仍存在")
	}

	mustMkdirAll(t, filepath.Join(s.root, "self", "sub"))
	requireError(t, doJSON(t, s, http.MethodPost, "/api/move", map[string]any{"paths": []string{"/self"}, "dest": "/self/sub"}), http.StatusForbidden, "FORBIDDEN")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/src"}, "dest": "/missing"}), http.StatusNotFound, "NOT_FOUND")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/src"}, "dest": "/dest/a.txt"}), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/copy", map[string]any{"paths": []string{"/"}, "dest": "/dest"}), http.StatusForbidden, "FORBIDDEN")
}

func TestUpload(t *testing.T) {
	s := newTestServer(t)
	s.maxUploadBytes = 10

	body, contentType := buildMultipart(t, "/", map[string]string{"a.txt": "hi", "b.txt": "there"})
	rec := doRequest(t, s, http.MethodPost, "/api/upload", body, contentType)
	requireStatus(t, rec, http.StatusOK)
	var resp struct {
		OK      bool    `json:"ok"`
		Entries []entry `json:"entries"`
	}
	decodeInto(t, rec, &resp)
	if !resp.OK || len(resp.Entries) != 2 {
		t.Fatalf("upload 响应 = %+v", resp)
	}
	if data, err := os.ReadFile(filepath.Join(s.root, "a.txt")); err != nil || string(data) != "hi" {
		t.Fatalf("上传内容 = %q, err = %v", data, err)
	}

	// 超过单文件上限。
	body, contentType = buildMultipart(t, "/", map[string]string{"a.txt": "0123456789AB"})
	rec = doRequest(t, s, http.MethodPost, "/api/upload", body, contentType)
	requireError(t, rec, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE")
	if data, err := os.ReadFile(filepath.Join(s.root, "a.txt")); err != nil || string(data) != "hi" {
		t.Fatalf("超限上传破坏了原文件: %q, %v", data, err)
	}
	dirEntries, err := os.ReadDir(s.root)
	if err != nil {
		t.Fatal(err)
	}
	for _, de := range dirEntries {
		if strings.HasPrefix(de.Name(), ".kexplorer-upload-") {
			t.Fatalf("上传失败后残留临时文件: %s", de.Name())
		}
	}

	// 同名覆盖 (O_TRUNC)。
	s.maxUploadBytes = 100
	body, contentType = buildMultipart(t, "/", map[string]string{"a.txt": "bye"})
	rec = doRequest(t, s, http.MethodPost, "/api/upload", body, contentType)
	requireStatus(t, rec, http.StatusOK)
	if data, err := os.ReadFile(filepath.Join(s.root, "a.txt")); err != nil || string(data) != "bye" {
		t.Fatalf("同名覆盖后内容 = %q, err = %v", data, err)
	}

	body, contentType = buildMultipart(t, "/missing", map[string]string{"c.txt": "x"})
	rec = doRequest(t, s, http.MethodPost, "/api/upload", body, contentType)
	requireError(t, rec, http.StatusNotFound, "NOT_FOUND")
}

func TestChmod(t *testing.T) {
	s := newTestServer(t)
	mustWriteFile(t, filepath.Join(s.root, "f.txt"), "x")

	valid := []struct {
		mode any
		want string
	}{
		{"644", "0644"},
		{"0755", "0755"},
		{"700", "0700"},
		{644, "0644"},
		{755, "0755"},
	}
	for _, tc := range valid {
		rec := doJSON(t, s, http.MethodPost, "/api/chmod", map[string]any{"path": "/f.txt", "mode": tc.mode})
		requireStatus(t, rec, http.StatusOK)
		var resp struct {
			OK   bool   `json:"ok"`
			Mode string `json:"mode"`
		}
		decodeInto(t, rec, &resp)
		if !resp.OK || resp.Mode != tc.want {
			t.Fatalf("chmod %v 返回 = %+v，期望 mode %s", tc.mode, resp, tc.want)
		}
	}
	info, err := os.Stat(filepath.Join(s.root, "f.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o755 {
		t.Fatalf("实际权限 = %04o，期望 0755", info.Mode().Perm())
	}

	for _, mode := range []any{"999", "0999", "1777", "", "abc", 9999} {
		requireError(t, doJSON(t, s, http.MethodPost, "/api/chmod", map[string]any{"path": "/f.txt", "mode": mode}), http.StatusBadRequest, "INVALID_MODE")
	}

	requireError(t, doJSON(t, s, http.MethodPost, "/api/chmod", map[string]any{"path": "/", "mode": "644"}), http.StatusForbidden, "FORBIDDEN")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/chmod", map[string]any{"path": "/nope", "mode": "644"}), http.StatusNotFound, "NOT_FOUND")
}

// ---------- raw ----------

func TestRawRangeAndDisposition(t *testing.T) {
	s := newTestServer(t)
	mustWriteFile(t, filepath.Join(s.root, "data.txt"), "0123456789")
	mustWriteFile(t, filepath.Join(s.root, "中文.txt"), "hello")

	req := httptest.NewRequest(http.MethodGet, "/api/raw?path=/data.txt", nil)
	req.Header.Set("Range", "bytes=0-3")
	rec := httptest.NewRecorder()
	s.handler().ServeHTTP(rec, req)
	requireStatus(t, rec, http.StatusPartialContent)
	if rec.Body.String() != "0123" {
		t.Fatalf("Range 响应体 = %q", rec.Body.String())
	}
	if got := rec.Header().Get("Content-Range"); got != "bytes 0-3/10" {
		t.Fatalf("Content-Range = %q", got)
	}

	rec = doRequest(t, s, http.MethodGet, "/api/raw?path=/data.txt&download=1", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "0123456789" {
		t.Fatalf("raw 内容 = %q", rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "text/plain" {
		t.Fatalf("Content-Type = %q", got)
	}
	disposition := rec.Header().Get("Content-Disposition")
	if !strings.HasPrefix(disposition, "attachment;") || !strings.Contains(disposition, "filename*=UTF-8''data.txt") {
		t.Fatalf("Content-Disposition = %q", disposition)
	}

	rec = doRequest(t, s, http.MethodGet, "/api/raw?path="+url.QueryEscape("/中文.txt"), nil, "")
	requireStatus(t, rec, http.StatusOK)
	if disposition := rec.Header().Get("Content-Disposition"); !strings.Contains(disposition, "inline;") ||
		!strings.Contains(disposition, "%E4%B8%AD%E6%96%87.txt") {
		t.Fatalf("中文文件名的 Content-Disposition = %q", disposition)
	}

	requireError(t, doRequest(t, s, http.MethodGet, "/api/raw?path=/", nil, ""), http.StatusBadRequest, "BAD_PATH")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/raw?path=/nope.txt", nil, ""), http.StatusNotFound, "NOT_FOUND")
}

// ---------- info ----------

func TestInfo(t *testing.T) {
	s := newTestServer(t)
	file := filepath.Join(s.root, "f.txt")
	mustWriteFile(t, file, "hello")
	if err := os.Chmod(file, 0o644); err != nil {
		t.Fatal(err)
	}

	type infoResponse struct {
		Entry    entry  `json:"entry"`
		Rwx      string `json:"rwx"`
		Readable bool   `json:"readable"`
		Writable bool   `json:"writable"`
		IsText   bool   `json:"isText"`
	}

	rec := doRequest(t, s, http.MethodGet, "/api/info?path=/f.txt", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var resp infoResponse
	decodeInto(t, rec, &resp)
	if resp.Rwx != "rw-r--r--" {
		t.Fatalf("rwx = %q，期望 rw-r--r--", resp.Rwx)
	}
	if !resp.Readable || !resp.Writable || !resp.IsText {
		t.Fatalf("readable/writable/isText = %v/%v/%v", resp.Readable, resp.Writable, resp.IsText)
	}
	if resp.Entry.Mode != "0644" || resp.Entry.Ext != "txt" || resp.Entry.Mime != "text/plain" || resp.Entry.IsDir {
		t.Fatalf("entry = %+v", resp.Entry)
	}

	if err := os.Chmod(file, 0o444); err != nil {
		t.Fatal(err)
	}
	rec = doRequest(t, s, http.MethodGet, "/api/info?path=/f.txt", nil, "")
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if resp.Rwx != "r--r--r--" || !resp.Readable || resp.Writable {
		t.Fatalf("只读文件 info = %+v", resp)
	}

	rec = doRequest(t, s, http.MethodGet, "/api/info?path=/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	decodeInto(t, rec, &resp)
	if !resp.Entry.IsDir || resp.IsText || len(resp.Rwx) != 9 {
		t.Fatalf("根目录 info = %+v", resp)
	}

	requireError(t, doRequest(t, s, http.MethodGet, "/api/info?path=/nope", nil, ""), http.StatusNotFound, "NOT_FOUND")
}

// ---------- 静态托管与根目录解析 ----------

func TestStaticServing(t *testing.T) {
	root := t.TempDir()
	dist := t.TempDir()
	mustMkdirAll(t, filepath.Join(dist, "assets"))
	mustWriteFile(t, filepath.Join(dist, "index.html"), "<html>index</html>")
	mustWriteFile(t, filepath.Join(dist, "assets", "app.js"), "console.log(1)")

	s := newServer(root, dist)
	rec := doRequest(t, s, http.MethodGet, "/assets/app.js", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "console.log(1)" {
		t.Fatalf("静态文件内容 = %q", rec.Body.String())
	}

	rec = doRequest(t, s, http.MethodGet, "/some/spa/route", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if !strings.Contains(rec.Body.String(), "index") {
		t.Fatalf("SPA 回退失败: %q", rec.Body.String())
	}

	requireError(t, doRequest(t, s, http.MethodGet, "/api/unknown", nil, ""), http.StatusNotFound, "NOT_FOUND")

	// 无磁盘产物且无嵌入 index 时固定为 none，不依赖本地是否执行过 build:embed。
	s2 := newStaticTestServer(t, nil, staticOriginNone)
	rec = doRequest(t, s2, http.MethodGet, "/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if !strings.Contains(rec.Body.String(), "/api/") {
		t.Fatalf("无 dist 时的提示 = %q", rec.Body.String())
	}
	requireStatus(t, doRequest(t, s2, http.MethodGet, "/some/spa/route", nil, ""), http.StatusNotFound)
}

func TestStaticEmbeddedFallbackAndAsset(t *testing.T) {
	embedded := fstest.MapFS{
		"index.html":    {Data: []byte("<html>embedded-index</html>")},
		"assets/app.js": {Data: []byte("console.log('embedded')")},
	}
	s := newStaticTestServer(t, embedded, staticOriginEmbedded)

	// 未知前端路由回退 index.html。
	rec := doRequest(t, s, http.MethodGet, "/some/spa/route", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "<html>embedded-index</html>" {
		t.Fatalf("SPA 回退内容 = %q", rec.Body.String())
	}

	// 根路径同样返回 index.html。
	rec = doRequest(t, s, http.MethodGet, "/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "<html>embedded-index</html>" {
		t.Fatalf("根路径内容 = %q", rec.Body.String())
	}

	// 已知 assets 文件返回正确内容、Content-Type 与 Content-Length。
	const assetBody = "console.log('embedded')"
	rec = doRequest(t, s, http.MethodGet, "/assets/app.js", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != assetBody {
		t.Fatalf("assets 内容 = %q", rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "text/javascript" {
		t.Fatalf("assets Content-Type = %q，期望 text/javascript", got)
	}
	if got := rec.Header().Get("Content-Length"); got != "23" {
		t.Fatalf("assets Content-Length = %q，期望 23", got)
	}
}

func TestStaticEmbeddedHeadAndMethod(t *testing.T) {
	embedded := fstest.MapFS{
		"index.html":    {Data: []byte("<html>embedded-index</html>")},
		"assets/app.js": {Data: []byte("console.log('embedded')")},
	}
	s := newStaticTestServer(t, embedded, staticOriginEmbedded)

	// HEAD 有头无体。
	rec := doRequest(t, s, http.MethodHead, "/assets/app.js", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.Len() != 0 {
		t.Fatalf("HEAD 不应返回响应体，实际 = %q", rec.Body.String())
	}
	if got := rec.Header().Get("Content-Length"); got != "23" {
		t.Fatalf("HEAD Content-Length = %q，期望 23", got)
	}
	if got := rec.Header().Get("Content-Type"); got != "text/javascript" {
		t.Fatalf("HEAD Content-Type = %q", got)
	}

	// 非 GET/HEAD 返回 405。
	requireStatus(t, doRequest(t, s, http.MethodPost, "/", nil, ""), http.StatusMethodNotAllowed)
	requireStatus(t, doRequest(t, s, http.MethodPost, "/assets/app.js", nil, ""), http.StatusMethodNotAllowed)
}

func TestStaticParentSegmentRejected(t *testing.T) {
	embedded := fstest.MapFS{
		"index.html":        {Data: []byte("<html>embedded-index</html>")},
		"assets/app.js":     {Data: []byte("console.log('embedded')")},
		"assets/secret.txt": {Data: []byte("secret")},
	}
	s := newStaticTestServer(t, embedded, staticOriginEmbedded)

	// 直接测试 staticHandler，避开 net/http ServeMux 对路径的规范化重定向，
	// 确认含 ".." 的请求段在静态处理器内被拒绝。
	handler := s.staticHandler()
	for _, target := range []string{"/../secret.txt", "/assets/../index.html", "/assets/../../etc/passwd"} {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		requireStatus(t, rec, http.StatusNotFound)
	}
}

func TestStaticDiskPreferredOverEmbedded(t *testing.T) {
	dist := t.TempDir()
	mustMkdirAll(t, filepath.Join(dist, "assets"))
	mustWriteFile(t, filepath.Join(dist, "index.html"), "<html>disk-index</html>")
	mustWriteFile(t, filepath.Join(dist, "assets", "app.js"), "console.log('disk')")

	embedded := fstest.MapFS{
		"index.html":    {Data: []byte("<html>embedded-index</html>")},
		"assets/app.js": {Data: []byte("console.log('embedded')")},
	}

	// 同一路径下磁盘与嵌入内容不同，选择结果必须是磁盘。
	staticFS, origin := selectStaticSource(dist, embedded, true)
	if origin != staticOriginDisk {
		t.Fatalf("来源 = %v，期望磁盘", origin)
	}
	s := newStaticTestServer(t, staticFS, origin)

	rec := doRequest(t, s, http.MethodGet, "/assets/app.js", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "console.log('disk')" {
		t.Fatalf("磁盘优先失败，内容 = %q", rec.Body.String())
	}
	rec = doRequest(t, s, http.MethodGet, "/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "<html>disk-index</html>" {
		t.Fatalf("磁盘 index 优先失败，内容 = %q", rec.Body.String())
	}
}

func TestStaticSourceSelection(t *testing.T) {
	embedded := fstest.MapFS{"index.html": {Data: []byte("<html>embedded-index</html>")}}
	missingDist := filepath.Join(t.TempDir(), "missing-dist")

	// 磁盘目录不存在 → 嵌入。
	staticFS, origin := selectStaticSource(missingDist, embedded, true)
	if origin != staticOriginEmbedded || staticFS == nil {
		t.Fatalf("无磁盘时应回退嵌入，来源 = %v", origin)
	}

	// 磁盘不存在且嵌入无 index.html → 无。
	staticFS, origin = selectStaticSource(missingDist, fstest.MapFS{".gitkeep": {Data: []byte{}}}, false)
	if origin != staticOriginNone || staticFS != nil {
		t.Fatalf("无磁盘且无嵌入 index 时应为 none，来源 = %v", origin)
	}
}

func TestResolveRootPriority(t *testing.T) {
	base := t.TempDir()
	kodbox := filepath.Join(base, "kodbox")
	for _, marker := range kodboxRootMarkers {
		mustMkdirAll(t, filepath.Join(kodbox, marker))
	}
	t.Setenv("KEXPLORER_ROOT", kodbox)

	got, err := resolveRoot("")
	if err != nil {
		t.Fatalf("resolveRoot 失败: %v", err)
	}
	want, err := canonicalDir(kodbox)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("环境变量根目录 = %q，期望 %q", got, want)
	}

	explicit := t.TempDir()
	got, err = resolveRoot(explicit)
	if err != nil {
		t.Fatalf("resolveRoot(-root) 失败: %v", err)
	}
	want, err = canonicalDir(explicit)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("-root 根目录 = %q，期望 %q", got, want)
	}

	if _, err := resolveRoot(filepath.Join(base, "not-exist")); err == nil {
		t.Fatalf("不存在的根目录应返回错误")
	}
}

func TestResolveRootAutoSearch(t *testing.T) {
	base := t.TempDir()
	kodbox := filepath.Join(base, "kodbox")
	for _, marker := range kodboxRootMarkers {
		mustMkdirAll(t, filepath.Join(kodbox, marker))
	}
	nested := filepath.Join(kodbox, "KExplorer", "server")
	mustMkdirAll(t, nested)

	t.Setenv("KEXPLORER_ROOT", "")
	t.Chdir(nested)

	got, err := resolveRoot("")
	if err != nil {
		t.Fatalf("resolveRoot 自动查找失败: %v", err)
	}
	want, err := canonicalDir(kodbox)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("自动查找根目录 = %q，期望 %q", got, want)
	}
}

func TestResolveRootSiblingKodbox(t *testing.T) {
	base := t.TempDir()
	kodbox := filepath.Join(base, "kodbox")
	for _, marker := range kodboxRootMarkers {
		mustMkdirAll(t, filepath.Join(kodbox, marker))
	}
	serverDir := filepath.Join(base, "server")
	mustMkdirAll(t, serverDir)

	t.Setenv("KEXPLORER_ROOT", "")
	t.Chdir(serverDir)

	got, err := resolveRoot("")
	if err != nil {
		t.Fatalf("resolveRoot 查找同级 kodbox 失败: %v", err)
	}
	want, err := canonicalDir(kodbox)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("自动查找根目录 = %q，期望 %q", got, want)
	}
}

// ---------- 登录保护 ----------

type authResponse struct {
	Required      bool `json:"required"`
	Authenticated bool `json:"authenticated"`
}

func TestAuthDisabledByDefault(t *testing.T) {
	s := newTestServer(t)
	mustWriteFile(t, filepath.Join(s.root, "README.md"), "hello")

	rec := doRequest(t, s, http.MethodGet, "/api/auth", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var resp authResponse
	decodeInto(t, rec, &resp)
	if resp.Required || !resp.Authenticated {
		t.Fatalf("未启用密码时 /api/auth = %+v，期望 required=false authenticated=true", resp)
	}

	requireStatus(t, doRequest(t, s, http.MethodGet, "/api/list?path=/", nil, ""), http.StatusOK)

	rec = doJSON(t, s, http.MethodPost, "/api/login", map[string]any{"password": "anything"})
	requireStatus(t, rec, http.StatusOK)
	var login struct {
		OK bool `json:"ok"`
	}
	decodeInto(t, rec, &login)
	if !login.OK {
		t.Fatalf("未启用密码时登录响应 = %+v", login)
	}
}

func TestAuthRequiresLogin(t *testing.T) {
	s := newTestServer(t)
	enableAuth(t, s, "secret")

	rec := doRequest(t, s, http.MethodGet, "/api/auth", nil, "")
	requireStatus(t, rec, http.StatusOK)
	var resp authResponse
	decodeInto(t, rec, &resp)
	if !resp.Required || resp.Authenticated {
		t.Fatalf("启用密码后未认证的 /api/auth = %+v，期望 required=true authenticated=false", resp)
	}

	requireError(t, doRequest(t, s, http.MethodGet, "/api/list?path=/", nil, ""), http.StatusUnauthorized, "UNAUTHORIZED")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/unknown", nil, ""), http.StatusUnauthorized, "UNAUTHORIZED")

	// 公开接口带方法校验，且本身无需认证即可访问。
	requireError(t, doJSON(t, s, http.MethodPost, "/api/auth", nil), http.StatusMethodNotAllowed, "FORBIDDEN")
	requireError(t, doRequest(t, s, http.MethodGet, "/api/login", nil, ""), http.StatusMethodNotAllowed, "FORBIDDEN")
	requireError(t, doJSON(t, s, http.MethodPost, "/api/login", map[string]any{"password": "wrong"}), http.StatusUnauthorized, "INVALID_PASSWORD")
}

func TestLoginAndSessionCookie(t *testing.T) {
	s := newTestServer(t)
	enableAuth(t, s, "secret")
	mustWriteFile(t, filepath.Join(s.root, "a.txt"), "hello")

	rec := doJSON(t, s, http.MethodPost, "/api/login", map[string]any{"password": "wrong"})
	requireError(t, rec, http.StatusUnauthorized, "INVALID_PASSWORD")
	if got := rec.Header().Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("密码错误时不应下发 Cookie: %v", got)
	}

	rec = doJSON(t, s, http.MethodPost, "/api/login", map[string]any{"password": "secret"})
	requireStatus(t, rec, http.StatusOK)
	var login struct {
		OK bool `json:"ok"`
	}
	decodeInto(t, rec, &login)
	if !login.OK {
		t.Fatalf("登录响应 = %+v", login)
	}

	var session *http.Cookie
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Name == sessionCookieName {
			session = cookie
			break
		}
	}
	if session == nil {
		t.Fatalf("登录响应缺少 %s Cookie: %v", sessionCookieName, rec.Header().Values("Set-Cookie"))
	}
	if session.Value == "" {
		t.Fatalf("会话 Cookie 的值为空")
	}
	if !session.HttpOnly {
		t.Fatalf("会话 Cookie 未设置 HttpOnly")
	}
	if session.SameSite != http.SameSiteLaxMode {
		t.Fatalf("会话 Cookie 的 SameSite = %v，期望 Lax", session.SameSite)
	}
	if session.Path != "/" {
		t.Fatalf("会话 Cookie 的 Path = %q，期望 /", session.Path)
	}
	if session.MaxAge <= 0 {
		t.Fatalf("会话 Cookie 的 MaxAge = %d，期望为正", session.MaxAge)
	}

	requireStatus(t, doRequestWithCookies(t, s, http.MethodGet, "/api/list?path=/", nil, "", []*http.Cookie{session}), http.StatusOK)
}

func TestSessionTokenForgedAndExpired(t *testing.T) {
	s := newTestServer(t)
	enableAuth(t, s, "secret")
	mustWriteFile(t, filepath.Join(s.root, "a.txt"), "hello")

	valid := sessionCookieAt(t, s, time.Now())
	requireStatus(t, doRequestWithCookies(t, s, http.MethodGet, "/api/list?path=/", nil, "", []*http.Cookie{valid}), http.StatusOK)

	// 篡改签名：翻转签名的第一个十六进制字符。
	dot := strings.IndexByte(valid.Value, '.')
	if dot < 0 {
		t.Fatalf("令牌格式异常: %q", valid.Value)
	}
	signature := valid.Value[dot+1:]
	if signature == "" {
		t.Fatalf("令牌缺少签名: %q", valid.Value)
	}
	flipped := byte('0')
	if signature[0] == '0' {
		flipped = '1'
	}
	tampered := valid.Value[:dot+1] + string(flipped) + signature[1:]

	expired := sessionCookieAt(t, s, time.Now().Add(-8*24*time.Hour))
	if s.auth.validToken(expired.Value, time.Now()) {
		t.Fatalf("过期令牌被判定为有效: %q", expired.Value)
	}

	badCookies := []*http.Cookie{
		{Name: sessionCookieName, Value: "garbage"},
		{Name: sessionCookieName, Value: "123.abcdef"},
		{Name: sessionCookieName, Value: ""},
		{Name: sessionCookieName, Value: tampered},
		expired,
	}
	for _, cookie := range badCookies {
		rec := doRequestWithCookies(t, s, http.MethodGet, "/api/list?path=/", nil, "", []*http.Cookie{cookie})
		requireError(t, rec, http.StatusUnauthorized, "UNAUTHORIZED")
	}
}

func TestStaticNotGatedByAuth(t *testing.T) {
	embedded := fstest.MapFS{
		"index.html": {Data: []byte("<html>embedded-index</html>")},
	}
	s := newStaticTestServer(t, embedded, staticOriginEmbedded)
	enableAuth(t, s, "secret")

	rec := doRequest(t, s, http.MethodGet, "/", nil, "")
	requireStatus(t, rec, http.StatusOK)
	if rec.Body.String() != "<html>embedded-index</html>" {
		t.Fatalf("静态资源被鉴权拦截，内容 = %q", rec.Body.String())
	}
}
