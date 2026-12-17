package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	// sessionCookieName 是承载会话令牌的 Cookie 名称。
	sessionCookieName = "kexplorer_session"
	// sessionTTL 是会话令牌的有效期。
	sessionTTL = 7 * 24 * time.Hour
)

// authState 保存启动密码的摘要与会话签名密钥，不保留明文密码。
type authState struct {
	passwordHash [32]byte
	secret       []byte
}

// newAuthState 由启动密码构造鉴权状态，并生成随机会话签名密钥。
func newAuthState(password string) (*authState, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	return &authState{
		passwordHash: sha256.Sum256([]byte(password)),
		secret:       secret,
	}, nil
}

// verifyPassword 用常量时间比较输入密码与启动密码的摘要。
func (a *authState) verifyPassword(password string) bool {
	hash := sha256.Sum256([]byte(password))
	return subtle.ConstantTimeCompare(hash[:], a.passwordHash[:]) == 1
}

// issueToken 生成 "<过期秒>.<HMAC>" 格式的会话令牌。
func (a *authState) issueToken(now time.Time) string {
	expire := strconv.FormatInt(now.Add(sessionTTL).Unix(), 10)
	return expire + "." + a.sign(expire)
}

func (a *authState) sign(expire string) string {
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(expire))
	return hex.EncodeToString(mac.Sum(nil))
}

// validToken 校验令牌的格式、签名与有效期。
func (a *authState) validToken(token string, now time.Time) bool {
	expire, signature, ok := strings.Cut(token, ".")
	if !ok {
		return false
	}
	provided, err := hex.DecodeString(signature)
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(expire))
	if !hmac.Equal(provided, mac.Sum(nil)) {
		return false
	}
	expiresAt, err := strconv.ParseInt(expire, 10, 64)
	if err != nil {
		return false
	}
	return expiresAt > now.Unix()
}

// isAuthenticated 判断请求是否携带有效的会话 Cookie。
func (a *authState) isAuthenticated(r *http.Request) bool {
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil || cookie.Value == "" {
		return false
	}
	return a.validToken(cookie.Value, time.Now())
}

// setSessionCookie 下发签名后的会话 Cookie。
func (a *authState) setSessionCookie(w http.ResponseWriter, now time.Time) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    a.issueToken(now),
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(sessionTTL / time.Second),
	})
}

// handleAuth 返回是否需要登录以及当前请求的认证状态。
func (s *Server) handleAuth(w http.ResponseWriter, r *http.Request) {
	required := s.auth != nil
	authenticated := s.auth == nil || s.auth.isAuthenticated(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"required":      required,
		"authenticated": authenticated,
	})
}

// handleLogin 校验密码并在成功后下发会话 Cookie。
func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if aerr := decodeJSON(r, &body); aerr != nil {
		writeAPIError(w, aerr)
		return
	}
	if s.auth == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	if !s.auth.verifyPassword(body.Password) {
		writeAPIError(w, errInvalidPassword())
		return
	}
	s.auth.setSessionCookie(w, time.Now())
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
