// Package webdist 提供编译进二进制的 Web 前端产物。
//
// 构建发布版本前，先执行 scripts/embed-web.mjs 把 web/dist 同步到
// server/webdist/dist；未同步时该目录只有占位文件 .gitkeep，不会影响编译。
package webdist

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var embedded embed.FS

// FS 是去掉 dist/ 前缀后的嵌入前端根文件系统。
var FS = mustSub()

func mustSub() fs.FS {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		panic("webdist: 无法读取嵌入的 dist 目录: " + err.Error())
	}
	return sub
}

// HasIndex 报告嵌入的前端产物中是否存在 index.html。
// 只有占位文件 .gitkeep 时返回 false，调用方应回退到“仅 API”提示。
func HasIndex() bool {
	info, err := fs.Stat(FS, "index.html")
	return err == nil && !info.IsDir()
}
