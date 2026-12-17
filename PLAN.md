# KExplorer 改造为 DSH 插件 —— 开发计划

## 1. 目标与约束

- 在 DeepSeek Harness Web 的侧栏引导页中，在现有「工作区文件」入口旁新增一个独立的 KExplorer 入口。
- 打开入口后，在侧栏中打开一个标签页，标签页内挂载当前会话（Session）的工作区目录，展示目录内容，并复用 KExplorer 的文件管理能力（浏览、预览、编辑、上传、下载、重命名、复制、移动、删除、权限修改）。
- 不改动、不接管内置的「工作区文件」（`files` 类型）及其页面。
- 插件作为独立 bundle 可安装到 DSH profile；原有 KExplorer 的独立 Vue3 + Go 版本继续保留。
- 遵循 DSH 插件规范：不通过 Host 返回 HTML + iframe 的方式承载 UI；写操作做 CSRF 防护；样式和主题尽量与宿主一致。

## 2. 当前状态（已完成的初版）

> 本次用户要求「先写计划并确认是否执行」。以下为收到该要求之前已经完成的初版状态，最终 UX 修复与发布收尾尚未确认执行。

- 仓库已克隆到 `E:\dsh-explorer`。
- 已创建分支：`dsh-explorer`。
- 已把根包改造成 DSH bundle `dsh-kexplorer`：
  - `package.json`：`dsh.bundle.patch`、`dsh.client`、`exports`、`files`、`build:plugin`。
  - `cordis.patch.yml`：插入 Host 插件行 `kexplorer`。
  - `host/index.js`：Node 实现的宿主 API（迁移自 Go server 的处理器）。
  - `client/template.js` + `scripts/build-dsh.mjs` + `lib/client.js`：Client 插件，注册引导页入口与侧栏标签页。
  - `locale/en.json`、`locale/zh.json`、`icon.svg`、`README.md`。
- 工作区挂载方式：Host 通过 `ctx.workspaceFiles.scopeOf(sessionId)` 取当前 Session 工作区根目录，作为 KExplorer 的虚拟 `/`；前端所有请求带 `session` 查询参数。
- 前端集成方式：
  - `web/src/embed.ts` 在 Shadow DOM 中挂载原 Vue 应用，隔离庞大的抽取样式。
  - `web/vite.dsh.config.ts` 打包为 IIFE 与独立 CSS，由 `scripts/build-dsh.mjs` 注入 Client 模块。
  - `web/src/api/client.ts` 支持独立模式与嵌入模式的 API 基址、会话参数、原始流式上传。
  - 文件图标改为内联 SVG，字体图标改为 Remix Icon，去掉对同级 `kodbox/` 资源的强依赖。
  - 嵌入模式默认隐藏 KExplorer 内部目录树以适配较窄的 DSH 侧栏，独立模式保持原默认。
- 当前验证情况：
  - `pnpm test:plugin` 通过（Host API 挂载与文件操作集成测试）。
  - `pnpm build`（独立前端类型检查 + 构建）通过。
  - `pnpm build:plugin` 通过，`node --check lib/client.js` 通过。
  - 插件已安装到当前 profile，`plugin_manager` 返回 `application: applied`，`include:kexplorer` 为 `active`。
  - `cordis_inspect` 显示 `sidebar.right.pane.tab` 已存在 active 占用者 `dsh-kexplorer`。
  - 用户已确认「继续按计划执行」，并按第 6 节优先级完成了下一轮修复（见第 6 节状态标记），随后重新构建、重载插件并复跑测试。
  - 没有浏览器控制能力，因此未做真实页面渲染、真实点击与暗色视觉截图验证。
  - `go test ./...` 在当前 Windows 环境因原仓库使用 `syscall.Access`（原项目本身问题）无法编译；本次未修改 Go server。

## 3. 实施方案

### 阶段 A：插件骨架与元数据

1. 根包声明 DSH bundle 与 Client 入口。
2. 注册 Host 插件行与 Client 模块。
3. 提供中英文 `meta.title`、`meta.description`、插件图标。
4. 验证 `plugin_manager list_plugins` 中 Host 行 active、Client 入口加载。

### 阶段 B：工作区挂载与 Host API

1. Host 从 `workspaceFiles.scopeOf(sessionId)` 解析工作区根目录。
2. 将 KExplorer 原 Go server 的接口迁移为 Node HTTP 路由 `/kexplorer-api/*`：
   - `GET /auth`、`GET /list`、`GET /tree`、`GET /info`、`GET /file`
   - `PUT /file`
   - `GET /raw`（支持 Range）
   - `POST /mkdir`、`/mkfile`、`/rename`、`/delete`、`/copy`、`/move`、`/chmod`
   - `POST /upload`（原始二进制流，带文件名与目标目录）
3. 保持路径安全：拒绝 `..`、NUL、绝对路径越界、符号链接逃逸。
4. 写操作要求 DSH Web 登录态 + `x-kexplorer-api: 1` 请求头；JSON 写操作额外要求 `application/json`。
5. `/kexplorer-assets/*` 提供 PhotoSwipe 静态资源。

### 阶段 C：Client 侧栏入口与挂载

1. 在 `sidebarRightTabs` 注册新标签类型：
   - `id = dsh-kexplorer`
   - `kind = kexplorer`
   - guide 入口 `order = 15`，位于内置「工作区文件」（order 10）之后、终端（order 20）之前。
2. 在 `sidebar.right.pane.tab` 注册该类型的正文组件。
3. 正文组件读取 `sessionId`、`useTabInfo().tab.visible`、`useTheme()`：
   - 仅当标签可见时挂载 Vue 实例，避免后台会话覆盖全局 API 配置。
   - 通过 Shadow DOM 挂载，并注入 DSH 主题令牌映射。
4. 保留内置 `files` 标签类型与页面，不修改其注册。

### 阶段 D：前端适配独立/嵌入双模式

1. `api/client.ts` 支持 `configureApi({ baseUrl, sessionId, embedded, assetBase })`。
2. 嵌入模式：
   - 跳过登录页，直接走已认证的 Host 路由。
   - 跳过浏览器历史 `?path=` 写入，避免污染 DSH URL。
   - 上传改为逐个文件原始流式 XHR。
   - PhotoSwipe 资源走 `/kexplorer-assets`。
3. 独立模式保持原行为（Go server/API、multipart 上传、`/vendor` 资源）。

### 阶段 E：构建与文档

1. `web/vite.dsh.config.ts` 产出单文件 IIFE + CSS。
2. `scripts/build-dsh.mjs`：
   - 裁剪 Remix Icon 非 woff2 字体以减小体积。
   - 将 `:root` 选择器映射为 Shadow DOM 的 `:host`。
   - 追加 DSH 主题令牌、布局与窗口尺寸覆盖。
   - 生成 `lib/client.js`。
3. README 说明插件安装、入口位置、构建命令与独立版本保留情况。

## 4. 文件清单

```text
package.json                 DSH bundle 声明、脚本、导出
pnpm-lock.yaml               remixicon 依赖锁定
cordis.patch.yml             Host 插件行
host/index.js                Host HTTP API + 工作区挂载
client/template.js           Client 模块模板（React 外壳 + 注册逻辑）
scripts/build-dsh.mjs        组装 lib/client.js
lib/client.js                构建产物（插件实际加载）
web/vite.dsh.config.ts       DSH Client 构建配置
web/src/embed.ts             Shadow DOM 挂载入口
web/src/api/client.ts        双模式 API 客户端
web/src/App.vue              嵌入模式初始化、默认侧栏状态
web/src/stores/explorer.ts   嵌入模式禁用 URL 历史同步
web/src/composables/useTheme.ts  作用域主题目标、外部主题同步
web/src/components/PreviewPane.vue 嵌入模式禁用 Teleport
web/src/plugins/preview/photoswipe.ts 资源基址适配
web/src/utils/icon.ts        内联 SVG 文件图标
web/src/styles/base.css      Remix Icon 引入、去壁纸依赖
web/src/styles/...           原有样式
locale/en.json, locale/zh.json
icon.svg
README.md                    插件说明
test/host.test.mjs           Host API 集成测试
PLAN.md                      本计划文档
```

## 5. 验证计划

1. **Host API 集成测试**：`pnpm test:plugin`（已通过初版）。
2. **独立前端类型检查与构建**：`pnpm build`（已通过初版）。
3. **插件构建与语法检查**：`pnpm build:plugin` + `node --check lib/client.js`（已通过初版）。
4. **插件安装/重载**：`plugin_manager` `install_bundle` 或 `set_plugin enabled: true`，确认 `application: applied`。
5. **Live Slot 检查**：`cordis_inspect` 确认 `sidebar.right.pane.tab` 存在 active 的 `dsh-kexplorer`。
6. **真实页面验证**（当前环境无浏览器控制，需用户在 GUI 中确认或提供浏览器控制）：
   - 右侧栏引导页出现「KExplorer 文件管理」入口，位置紧邻「工作区文件」。
   - 点击后在侧栏标签页打开，显示当前 Session 工作区根目录内容。
   - 切换 Session 后标签挂载对应工作区。
   - 浏览/预览/编辑/上传/重命名/复制/移动/删除/权限修改可用。
   - 明暗主题、窄侧栏布局、弹窗、右键菜单、图片灯箱正常。
   - 内置「工作区文件」行为保持不变。

## 6. 待确认的后续改进（来自 UX 评审）

以下为评审发现及处理状态（用户已确认继续执行）：

1. **键盘事件作用域**（高）✅ 已修复：`useFileActions.ts` 从 `event.composedPath()` 取真实目标，限制事件必须来自本插件的 `.frame-main-explorer`，输入/交互控件上不劫持快捷键。
2. **窄侧栏布局**（高）✅ 已改善：根容器启用 `container-type: inline-size`，`@container (max-width: 560px)` 下隐藏工具栏文字、压缩搜索框与文件列表列。活动栏保留 48px。
3. **焦点可见性**（高）✅ 已修复：嵌入样式末尾补充 `:focus-visible` 品牌色轮廓，并覆盖原有 `outline:none`。
4. **暗色弹层**（高）✅ 已修复：右键菜单、对话框、输入/按钮、属性面板、上传卡片改用 DSH 遮罩/表面/边框/文本令牌。
5. **可访问性**（中高）✅ 部分修复：文件行增加 `role="option"`、`tabindex`、键盘选择/打开；工具栏视图按钮增加 `aria-label`/`aria-pressed`；排序按钮补标签；属性权限复选框补 `aria-label`。目录树与预览弹窗焦点管理尚未全面改造。
6. **主题同步**（中）✅ 已修复：`setTheme` 同步 `useTheme` 的 `resolvedMode`，嵌入模式隐藏 KExplorer 内部主题切换按钮。
7. **浮层尺寸**（中）✅ 已修复：嵌入模式对话框遮罩、上传遮罩、右键菜单、预览弹窗改为相对插件容器的绝对定位，并调整预览拖拽与右键菜单坐标计算。
8. **错误状态**（中）✅ 已修复：store 增加持久化 `loadError`，文件列表显示错误信息与「重试」按钮。
9. **未保存编辑**（中）🟡 部分修复：`ConfirmDialog` 增加 `confirmText` 参数，编辑器关闭确认显示「放弃修改」；DSH 标签/会话关闭时的未保存保护仍需 DSH 关闭处理器支持。
10. **上传/灯箱细节**（低中）⬜ 未做：上传取消、部分失败后刷新、同名覆盖确认；PhotoSwipe 仍使用宿主 document 挂载灯箱。
11. **本地化与细节**（低）🟡 部分修复：字体回退补充 `Segoe UI`；大量硬编码中文、减少动效偏好仍未处理。

## 7. 风险与边界

- 当前没有浏览器自动化控制，真实页面渲染/点击/暗色视觉需人工确认。
- 插件通过 Host 路由读写 Session 工作区，权限等同 DSH 登录用户；路径已限制在工作区内，但文件删除/上传仍为真实磁盘操作。
- 原 Go server 未改动；Windows 下其 `go test` 受原仓库 `syscall.Access` 跨平台问题影响。
- 插件以 `link:E:\dsh-explorer` 形式安装到当前 profile；修改 `lib/client.js` 后需 `set_plugin` 重载 Client。
- 是否需要把当前初版改动提交到 `dsh-explorer` 分支，待用户确认。

## 8. 执行确认结果

用户已确认选择 **A. 继续按计划执行**。已完成第 6 节中标记 ✅ 的修复，重新执行：

- `pnpm test:plugin`
- `pnpm build:plugin` + `node --check lib/client.js`
- `pnpm build`
- `plugin_manager set_plugin include:kexplorer enabled: true`（`application: applied`）

仍需在真实 DSH GUI 中人工确认渲染与交互效果；标记 ⬜/🟡 的事项可在后续迭代中处理。
