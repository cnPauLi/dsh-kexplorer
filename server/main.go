package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:18090", "监听地址")
	rootFlag := flag.String("root", "", "被托管的目录（虚拟根 / 对应的真实目录）")
	distFlag := flag.String("dist", "../web/dist", "前端产物目录")
	passwordFlag := flag.String("password", "", "访问密码；设置后需要登录，留空则不启用")
	flag.Parse()

	root, err := resolveRoot(*rootFlag)
	if err != nil {
		log.Fatalf("解析托管根目录失败: %v", err)
	}
	srv := newServer(root, *distFlag)
	authLabel := "未启用"
	if *passwordFlag != "" {
		auth, err := newAuthState(*passwordFlag)
		if err != nil {
			log.Fatalf("初始化登录保护失败: %v", err)
		}
		srv.auth = auth
		authLabel = "已启用"
	}

	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           srv.handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.ListenAndServe()
	}()
	log.Printf("KExplorer 服务已启动：http://%s  托管根目录：%s  前端来源：%s  登录保护：%s", *addr, root, srv.staticLabel(), authLabel)

	select {
	case err := <-serveErr:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("HTTP 服务异常退出: %v", err)
		}
	case <-ctx.Done():
		log.Printf("收到退出信号，正在关闭服务…")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			log.Printf("关闭服务时出错: %v", err)
		}
	}
}
