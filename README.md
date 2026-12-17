# dsh-kexplorer

KExplorer is a DeepSeek Harness sidebar plugin and a standalone Vue 3 + Go file manager.

## Use as a DSH plugin

Install this repository directory from **Plugins → Add plugin** (or `plugin_manager` `install_bundle`).
The bundle adds **KExplorer files** (`KExplorer 文件管理`) beside the built-in **Workspace files**
(`工作区文件`) entry on the right sidebar guide page. Selecting it opens a sidebar tab that mounts
the current Session workspace as `/` and exposes the KExplorer file manager there: directory tree,
file list, previews, code editor, upload/download, rename, copy, move, delete and chmod.

Archives (`.zip`, `.tar`, `.tar.gz`, `.tgz`, `.gz`) expose **Extract to…** in the file context menu.
The dialog shows the destination directory, offers quick choices for extracting into the current
directory or into a new folder named after the archive, and lets you skip or overwrite same-name
files.

The built-in **Workspace files** page and its `files` tab type are untouched.

The Host half serves `/kexplorer-api/*` for the mounted workspace and `/kexplorer-assets/*` for the
PhotoSwipe vendor assets. Routes require the normal DSH Web authentication, and write routes also
require the `x-kexplorer-api: 1` header plus a JSON content type.

Build the Client bundle after changing `web/src`:

```sh
pnpm install
pnpm build:plugin
```

## Standalone app

The original standalone app is kept: `pnpm dev`, `pnpm build:embed`, `pnpm test:server` and
`pnpm test:e2e` still build the Vue front end and Go server.
