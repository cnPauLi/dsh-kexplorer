package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
)

// maxSearchDepth 是从当前工作目录向上查找 kodbox 项目根的最大层数。
const maxSearchDepth = 6

// kodboxRootMarkers 是 kodbox 项目根必须同时包含的子目录。
var kodboxRootMarkers = []string{"static", "app", "plugins"}

// apiError 描述一个可以安全返回给前端的错误。
type apiError struct {
	status  int
	code    string
	message string
}

func (e *apiError) Error() string { return e.code + ": " + e.message }

func newAPIError(status int, code, message string) *apiError {
	return &apiError{status: status, code: code, message: message}
}

func errBadPath() *apiError {
	return newAPIError(400, "BAD_PATH", "非法的文件路径")
}

func errInvalidMode() *apiError {
	return newAPIError(400, "INVALID_MODE", "非法的权限模式，需为 0~0777 之间的八进制数")
}

func errInvalidName() *apiError {
	return newAPIError(400, "INVALID_NAME", "非法的文件名")
}

func errUnauthorized() *apiError {
	return newAPIError(401, "UNAUTHORIZED", "请先登录")
}

func errInvalidPassword() *apiError {
	return newAPIError(401, "INVALID_PASSWORD", "密码错误")
}

func errForbidden(message string) *apiError {
	return newAPIError(403, "FORBIDDEN", message)
}

func errNotFound(message string) *apiError {
	return newAPIError(404, "NOT_FOUND", message)
}

func errExists(message string) *apiError {
	return newAPIError(409, "EXISTS", message)
}

func errTooLarge() *apiError {
	return newAPIError(413, "FILE_TOO_LARGE", "文件超过大小限制")
}

func errNotText() *apiError {
	return newAPIError(415, "NOT_TEXT", "文件内容不是合法的 UTF-8 文本")
}

func errInternal(err error) *apiError {
	return newAPIError(500, "INTERNAL", "服务器内部错误："+err.Error())
}

// mapFSError 把常见的文件系统错误映射为 API 错误。
func mapFSError(err error) *apiError {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, fs.ErrNotExist):
		return errNotFound("目标不存在")
	case errors.Is(err, fs.ErrExist):
		return errExists("目标已存在")
	case errors.Is(err, fs.ErrPermission):
		return errForbidden("只读或没有权限访问该路径")
	default:
		return errInternal(err)
	}
}

// resolved 是一个虚拟路径及其对应的真实路径。
type resolved struct {
	virtual string
	full    string
}

// Server 持有服务运行所需的根目录等配置。
type Server struct {
	root           string
	dist           string
	maxUploadBytes int64
	staticFS       fs.FS
	staticOrigin   staticOrigin
	// auth 为可选的登录保护；nil 表示未启用。
	auth *authState
}

func newServer(root, dist string) *Server {
	if abs, err := filepath.Abs(root); err == nil {
		root = abs
	}
	if real, err := filepath.EvalSymlinks(root); err == nil {
		root = real
	}
	if abs, err := filepath.Abs(dist); err == nil {
		dist = abs
	}
	s := &Server{root: root, dist: dist, maxUploadBytes: defaultMaxUploadBytes}
	s.initStatic()
	return s
}

// sanitizeVirtualPath 校验并规范化前端传入的虚拟路径。
// 任何包含 ".." 路径段的输入都会被直接拒绝，避免 Clean 之后信息丢失。
func sanitizeVirtualPath(raw string) (string, *apiError) {
	if strings.ContainsRune(raw, '\x00') {
		return "", errBadPath()
	}
	if raw == "" {
		raw = "/"
	}
	if !strings.HasPrefix(raw, "/") {
		raw = "/" + raw
	}
	for _, segment := range strings.Split(raw, "/") {
		if segment == ".." {
			return "", errBadPath()
		}
	}
	cleaned := path.Clean(raw)
	if cleaned == "." {
		cleaned = "/"
	}
	if !strings.HasPrefix(cleaned, "/") {
		cleaned = "/" + cleaned
	}
	return cleaned, nil
}

// withinRoot 判断 target 是否位于 root 之内（含 root 本身）。
func withinRoot(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// resolve 把虚拟路径解析为真实路径，并做越界与符号链接校验。
func (s *Server) resolve(raw string) (resolved, *apiError) {
	virtual, aerr := sanitizeVirtualPath(raw)
	if aerr != nil {
		return resolved{}, aerr
	}
	full := s.root
	if rel := strings.TrimPrefix(virtual, "/"); rel != "" {
		full = filepath.Join(s.root, filepath.FromSlash(rel))
	}
	if !withinRoot(s.root, full) {
		return resolved{}, errBadPath()
	}

	info, err := os.Lstat(full)
	switch {
	case err == nil:
		real, evalErr := filepath.EvalSymlinks(full)
		if evalErr != nil {
			if info.Mode()&os.ModeSymlink != 0 {
				// 失效的符号链接可能指向根目录之外，直接拒绝。
				return resolved{}, errBadPath()
			}
			if !errors.Is(evalErr, fs.ErrNotExist) {
				return resolved{}, errInternal(evalErr)
			}
			return resolved{virtual: virtual, full: full}, nil
		}
		if !withinRoot(s.root, real) {
			return resolved{}, errBadPath()
		}
	case errors.Is(err, fs.ErrNotExist):
		// 目标尚不存在：校验最近的已存在祖先目录。
		parent := filepath.Dir(full)
		for {
			if !withinRoot(s.root, parent) {
				return resolved{}, errBadPath()
			}
			realParent, evalErr := filepath.EvalSymlinks(parent)
			if evalErr == nil {
				if !withinRoot(s.root, realParent) {
					return resolved{}, errBadPath()
				}
				break
			}
			if !errors.Is(evalErr, fs.ErrNotExist) {
				return resolved{}, errInternal(evalErr)
			}
			next := filepath.Dir(parent)
			if next == parent {
				break
			}
			parent = next
		}
	default:
		return resolved{}, errInternal(err)
	}
	return resolved{virtual: virtual, full: full}, nil
}

// resolveRoot 按优先级确定被托管根目录：-root 参数 > KEXPLORER_ROOT > 自动查找 > 模块上一级。
func resolveRoot(flagRoot string) (string, error) {
	for _, candidate := range []string{flagRoot, os.Getenv("KEXPLORER_ROOT")} {
		if strings.TrimSpace(candidate) == "" {
			continue
		}
		return validateRootDir(candidate)
	}
	if wd, err := os.Getwd(); err == nil {
		dir := wd
		for i := 0; i < maxSearchDepth; i++ {
			if isKodboxRoot(dir) {
				return canonicalDir(dir)
			}
			if nested := filepath.Join(dir, "kodbox"); isKodboxRoot(nested) {
				return canonicalDir(nested)
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return validateRootDir(fallbackRoot())
}

func validateRootDir(dir string) (string, error) {
	canonical, err := canonicalDir(dir)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(canonical)
	if err != nil {
		return "", fmt.Errorf("无法访问根目录 %s: %w", dir, err)
	}
	if !info.IsDir() {
		return "", fmt.Errorf("根目录 %s 不是目录", dir)
	}
	return canonical, nil
}

func canonicalDir(dir string) (string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	if real, evalErr := filepath.EvalSymlinks(abs); evalErr == nil {
		return real, nil
	}
	return filepath.Clean(abs), nil
}

func isKodboxRoot(dir string) bool {
	for _, marker := range kodboxRootMarkers {
		info, err := os.Stat(filepath.Join(dir, marker))
		if err != nil || !info.IsDir() {
			return false
		}
	}
	return true
}

// fallbackRoot 在自动查找失败时回退到新项目根目录旁的 kodbox 老项目目录。
func fallbackRoot() string {
	if _, file, _, ok := runtime.Caller(0); ok {
		// 源码位于 <new-project>/server/paths.go，向上两级即新项目根，老项目在同目录的 kodbox/。
		projectRoot := filepath.Dir(filepath.Dir(file))
		if nested := filepath.Join(projectRoot, "kodbox"); isKodboxRoot(nested) {
			return nested
		}
		if isKodboxRoot(projectRoot) {
			return projectRoot
		}
		return filepath.Join(projectRoot, "kodbox")
	}
	if wd, err := os.Getwd(); err == nil {
		if nested := filepath.Join(wd, "kodbox"); isKodboxRoot(nested) {
			return nested
		}
		return filepath.Dir(wd)
	}
	return "."
}
