# dsh-kexplorer

English | [简体中文](README.zh-CN.md)

KExplorer is a DeepSeek Harness (DSH) sidebar plugin that mounts the current
Session workspace as a file manager. A standalone Vue 3 preview/dev mode is
also included and runs entirely on Node.js.

The plugin registers a **KExplorer files** (`KExplorer 文件管理`) entry on the
right sidebar guide page, next to the built-in **Workspace files** entry. The
built-in `files` tab type and its page are left untouched.

## Features

- Directory tree and file list with list / icon / split views, sorting, search,
  multi-select and drag-and-drop upload.
- Text and code preview (unknown extensions and files without an extension are
  opened as plain text), image lightbox (PhotoSwipe), and an in-place code
  editor (CodeMirror) with save and unsaved-change confirmation.
- Create folder/file, rename, copy, cut/paste, move, delete, download, upload
  and Unix permission (`chmod`) editing in the properties panel.
- Open a file in the editor from the file context menu, and close editor tabs
  from the tab context menu (close left, close right, close current, close all).
- The editor file tree automatically expands to and highlights the active file
  when a file is opened from the browser, a tab is switched, or a tab is closed.
- Archive extraction for `.zip`, `.tar`, `.tar.gz`, `.tgz` and `.gz`, with
  destination selection and skip/overwrite conflict handling.
- Light / dark / auto theme following DSH, with a unified translucent frosted
  glass style for menus, dialogs, trees and file panels.
- Session-scoped isolation: each DSH Session browses its own workspace root.

## Install into DeepSeek Harness

1. Build the client bundle (the built `lib/client.js` is committed and is what
   DSH actually loads):

   ```sh
   pnpm install
   pnpm build:plugin
   ```

2. Install this package directory as a DSH bundle:

   - In the DSH desktop/web UI open **Plugins → Add plugin** and select this
     repository directory, or
   - call `plugin_manager` with `action: "install_bundle"` and `target` set to
     the absolute repository path.

3. Select **KExplorer 文件管理 / KExplorer files** from the right sidebar guide
   page. Entering a Session mounts that Session's workspace as `/`.

After rebuilding an already-installed plugin, reload it with
`plugin_manager` `set_plugin` (`target: "include:kexplorer"`,
`enabled: true`) and refresh the DSH page.

## Plugin architecture

- `host/index.js` — Host half. Registers `/kexplorer-api/*` for file operations
  and `/kexplorer-assets/*` for vendored PhotoSwipe assets. The mounted root
  comes from `ctx.workspaceFiles.scopeOf(sessionId)`. Path traversal and
  symlink escapes are rejected. Write routes require the normal DSH Web login,
  the `x-kexplorer-api: 1` header and a JSON content type for JSON requests.
- `host/extract.js` — archive extraction implementation used by the Host API.
- `client/template.js` — Client module template. Registers the guide entry and
  the `sidebar.right.pane.tab` body, and mounts the Vue app inside a Shadow DOM
  so the bundled stylesheet cannot leak into DSH.
- `web/src/embed.ts` — embedded mount entry, theme/API configuration and Shadow
  DOM bootstrap.
- `web/src/api/client.ts` — API client supporting both the embedded base URL
  (`/kexplorer-api`) and the standalone base URL (`/api`). Uploads use raw
  per-file streaming in both modes.
- `scripts/build-dsh.mjs` — assembles the built IIFE and stylesheet into
  `lib/client.js`, inlines the Remix Icon woff2 font, maps `:root` to `:host`,
  and injects DSH theme tokens and layout overrides.
- `scripts/standalone-server.mjs` — local Node HTTP server that reuses the
  Host API handler for standalone preview/development.
- `e2e/` — Playwright specs against a generated fixture workspace served by
  `scripts/standalone-server.mjs`.
- `test/host.test.mjs` — Host API integration tests.

## Build and test

```sh
pnpm install

# DSH plugin client bundle → lib/client.js
pnpm build:plugin
node --check lib/client.js

# Host API tests
pnpm test:plugin

# Standalone front-end type check + production build → web/dist
pnpm build

# Playwright E2E tests (run `pnpm --filter kexplorer-e2e exec playwright install chromium` once if needed)
pnpm test:e2e
```

## Standalone preview

The Vue app can run outside DSH for development and UI work:

```sh
# Dev: local Node API on 127.0.0.1:18090 + Vite on 127.0.0.1:5173
pnpm dev

# Production: serve web/dist and /api from 127.0.0.1:18090
pnpm build
pnpm start
```

By default the workspace root is the current directory. Override it with
`KEXPLORER_ROOT=<dir>` or pass `--root <dir>` to
`scripts/standalone-server.mjs`.

## Notes

- Version `0.1.1` is the current release; tags are published from this
  repository (`v0.1.1`).
- The plugin is intended to be installed from this repository; local profile
  installs may use a `link:` dependency to this directory.
- Source repository: <https://github.com/cnPauLi/dsh-kexplorer>
