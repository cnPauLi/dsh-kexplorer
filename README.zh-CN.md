# dsh-kexplorer

[English](README.md) | 简体中文

KExplorer 是一个 DeepSeek Harness（DSH）侧栏插件，可将当前会话（Session）的工作区挂载为文件管理器。同时保留了一个完全基于 Node.js 运行的 Vue 3 独立预览/开发模式。

插件会在右侧栏引导页中新增 **KExplorer 文件管理**（`KExplorer 文件管理`）入口，与内置的 **工作区文件** 入口并列；不会修改内置 `files` 标签类型及其页面。

## 功能

- 目录树与文件列表，支持列表 / 图标 / 分栏视图、排序、搜索、多选以及拖拽上传。
- 文本与代码预览（未知扩展名及无扩展名文件按纯文本打开）、图片灯箱（PhotoSwipe）、内置代码编辑器（CodeMirror），支持保存与未保存修改确认。
- 新建文件夹/文件、重命名、复制、剪切/粘贴、移动、删除、下载、上传，以及属性面板中的 Unix 权限（`chmod`）修改。
- 文件右键菜单可直接用编辑器打开文件；编辑模式顶部 Tab 支持右键关闭左侧、关闭右侧、关闭当前和关闭所有。
- 从文件浏览用编辑器打开文件、切换 Tab 或关闭 Tab 时，编辑模式文件树会自动展开并高亮当前文件位置。
- 支持解压 `.zip`、`.tar`、`.tar.gz`、`.tgz`、`.gz` 压缩包，可选择解压目录，并处理同名文件跳过或覆盖。
- 支持亮色 / 暗色 / 自动主题并跟随 DSH；菜单、对话框、目录树和文件面板统一采用半透明毛玻璃样式。
- 按会话隔离：每个 DSH Session 浏览各自的工作区根目录。

## 安装到 DeepSeek Harness

1. 构建客户端包（构建产物 `lib/client.js` 会提交在仓库中，DSH 实际加载的就是该文件）：

   ```sh
   pnpm install
   pnpm build:plugin
   ```

2. 将当前仓库目录安装为 DSH bundle：

   - 在 DSH 桌面端/网页端打开 **插件 → 添加插件**，选择当前仓库目录；或
   - 调用 `plugin_manager` 的 `action: "install_bundle"`，`target` 传入仓库的绝对路径。

3. 在右侧栏引导页选择 **KExplorer 文件管理**。打开某个 Session 后，该 Session 的工作区会挂载为 `/`。

已安装插件重新构建后，可通过 `plugin_manager` 的 `set_plugin`（`target: "include:kexplorer"`、`enabled: true`）重新加载，然后刷新 DSH 页面。

## 插件架构

- `host/index.js`：Host 半部分，注册 `/kexplorer-api/*` 文件操作路由和 `/kexplorer-assets/*`（PhotoSwipe 静态资源）路由。挂载根目录来自 `ctx.workspaceFiles.scopeOf(sessionId)`。会拒绝路径穿越和符号链接逃逸。写操作要求正常的 DSH Web 登录态、`x-kexplorer-api: 1` 请求头，JSON 写请求还要求 JSON 内容类型。
- `host/extract.js`：Host API 使用的压缩包解压实现。
- `client/template.js`：Client 模块模板，注册引导页入口和 `sidebar.right.pane.tab` 标签页正文，并在 Shadow DOM 中挂载 Vue 应用，避免打包样式污染 DSH。
- `web/src/embed.ts`：嵌入式挂载入口，负责主题/API 配置和 Shadow DOM 启动。
- `web/src/api/client.ts`：API 客户端，同时支持嵌入模式基址（`/kexplorer-api`）和独立模式基址（`/api`）；两种模式的上传都使用逐文件原始流式传输。
- `scripts/build-dsh.mjs`：将构建出的 IIFE 和样式组装为 `lib/client.js`，内联 Remix Icon woff2 字体，把 `:root` 映射为 `:host`，并注入 DSH 主题令牌与布局覆盖。
- `scripts/standalone-server.mjs`：本地 Node HTTP 服务，复用 Host API 处理器实现独立预览/开发模式。
- `e2e/`：基于 Playwright 的端到端测试，使用 `scripts/standalone-server.mjs` 托管的 fixture 工作区。
- `test/host.test.mjs`：Host API 集成测试。

## 构建与测试

```sh
pnpm install

# 构建 DSH 插件客户端包 → lib/client.js
pnpm build:plugin
node --check lib/client.js

# Host API 测试
pnpm test:plugin

# 独立前端类型检查与生产构建 → web/dist
pnpm build

# Playwright 端到端测试（首次可能需要先执行 pnpm --filter kexplorer-e2e exec playwright install chromium）
pnpm test:e2e
```

## 独立预览

Vue 应用也可以脱离 DSH 运行，用于开发和界面调试：

```sh
# 开发模式：本地 Node API（127.0.0.1:18090）+ Vite（127.0.0.1:5173）
pnpm dev

# 生产模式：从 127.0.0.1:18090 提供 web/dist 与 /api
pnpm build
pnpm start
```

默认工作区根目录为当前目录，可通过环境变量 `KEXPLORER_ROOT=<dir>` 或在运行 `scripts/standalone-server.mjs` 时传入 `--root <dir>` 覆盖。

## 说明

- 当前发布版本为 `0.1.1`，标签从本仓库发布（`v0.1.1`）。
- 插件直接来自本仓库；本地 profile 安装可以使用指向本目录的 `link:` 依赖。
- 源码仓库：<https://github.com/cnPauLi/dsh-kexplorer>
