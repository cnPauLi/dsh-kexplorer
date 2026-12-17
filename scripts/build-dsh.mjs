#!/usr/bin/env node
/**
 * Assemble the DeepSeek Harness Client module from the Vite IIFE and CSS.
 *
 * Run after `pnpm --filter kexplorer-web build:dsh`:
 *   node scripts/build-dsh.mjs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'web', 'dist-dsh')
const jsFile = path.join(distDir, 'kexplorer-vue.js')
const cssFile = path.join(distDir, 'kexplorer-vue.css')
const templateFile = path.join(root, 'client', 'template.js')
const outDir = path.join(root, 'lib')
const outFile = path.join(outDir, 'client.js')

const js = await readFile(jsFile, 'utf8')
const rawCss = await readFile(cssFile, 'utf8')
const template = await readFile(templateFile, 'utf8')

// Remix Icon ships eot/woff/ttf/svg alongside woff2. Keep only the woff2 data
// URI so the embedded stylesheet does not grow by several megabytes.
function extractRemixiconFont(css) {
  const start = css.indexOf('@font-face{font-family:remixicon;')
  if (start < 0) return { css, fontData: '' }
  const end = css.indexOf('}', start)
  if (end < 0) return { css, fontData: '' }
  const block = css.slice(start, end + 1)
  const match = block.match(/url\((data:[^)]+)\)\s*format\("woff2"\)/)
  if (!match) return { css, fontData: '' }
  // Drop the @font-face from the shadow stylesheet; the client module registers
  // this woff2 globally through the FontFace API so it also applies inside
  // shadow roots, where an @font-face rule is not reliably honored.
  return { css: css.slice(0, start) + css.slice(end + 1), fontData: match[1] }
}

const { css: trimmedCss, fontData } = extractRemixiconFont(rawCss)
if (!fontData) throw new Error('built CSS does not contain the Remix Icon woff2 font')

// The standalone app uses document `:root`. Inside the DSH shadow root the
// mounted host element is the shadow host, so map those selectors to `:host`.
const scopedCss = trimmedCss.replace(/:root(\[[^\]]*\])?/g, (_, attr) =>
  attr ? `:host(${attr})` : ':host'
)

const embedCss = `
:host(.kexplorer-dsh-host) {
  display: flex;
  flex: 1 1 auto;
  align-self: stretch;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, #333);
  background: var(--dsw-alias-bg-base, transparent);
  font-family: var(--dsh-font-family-text, "Segoe UI", -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  --kexplorer-primary: #108ee9;
  --border: var(--dsw-alias-border-l2, #e6e8eb);
  --text: var(--dsw-alias-label-primary, #333);
  --text-secondary: var(--dsw-alias-label-secondary, #888);
  --bg: var(--dsw-alias-bg-base, transparent);
  --kexplorer-hover: rgba(16, 142, 233, 0.08);
  --kexplorer-selected: rgba(16, 142, 233, 0.16);
  --ks-activity-bg: var(--dsw-alias-bg-base, transparent);
  --ks-sidebar-bg: var(--dsw-alias-bg-base, transparent);
  --ks-main-bg: transparent;
  --ks-border: var(--dsw-alias-border-l2, #c8ced6);
  --ks-layout-border-width: 1px;
  --ks-text: var(--dsw-alias-label-primary, #333);
  --ks-text-secondary: var(--dsw-alias-label-secondary, #8a919a);
  --ks-icon: var(--dsw-alias-label-secondary, #5c6672);
  --ks-hover: rgba(16, 142, 233, 0.08);
  --ks-accent: #108ee9;
  --ks-scrollbar: var(--dsw-alias-border-l2, #cdd3db);
  --ks-scrollbar-hover: var(--dsw-alias-label-secondary, #aeb7c2);
  --ks-code-background: var(--dsw-alias-bg-layer-1, #ffffff);
  --ks-code-foreground: var(--dsw-alias-label-primary, #24292f);
  --ks-code-panel-background: var(--dsw-alias-bg-layer-2, #f6f8fa);
  --ks-code-gutter-background: var(--dsw-alias-bg-layer-2, #f6f8fa);
  --ks-code-gutter-foreground: var(--dsw-alias-label-secondary, #8c959f);
  --ks-code-active-gutter: var(--dsw-alias-label-primary, #57606a);
  --ks-code-active-line: rgba(16, 142, 233, 0.06);
  --ks-code-cursor: #0969da;
  --ks-code-selection: rgba(9, 105, 218, 0.2);
  --ks-code-scrollbar: var(--dsw-alias-border-l2, #cdd3db);
  --ks-code-scrollbar-hover: var(--dsw-alias-label-secondary, #aeb7c2);
}
:host(.kexplorer-dsh-host[data-theme='dark']) {
  --kexplorer-primary: #4aa3f0;
  --kexplorer-hover: rgba(74, 163, 240, 0.16);
  --kexplorer-selected: rgba(74, 163, 240, 0.24);
  --ks-hover: rgba(74, 163, 240, 0.16);
  --ks-accent: #4aa3f0;
  --ks-code-active-line: rgba(255, 255, 255, 0.06);
  --ks-code-cursor: #7cc4ff;
  --ks-code-selection: rgba(74, 163, 240, 0.28);
}
:host(.kexplorer-dsh-host) .kexplorer-root-container {
  display: flex;
  position: relative;
  container-type: inline-size;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
:host(.kexplorer-dsh-host) .frame-main-explorer {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}
:host(.kexplorer-dsh-host) :where(button, a, input, select, textarea, [tabindex]):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #108ee9) !important;
  outline-offset: 2px;
}
:host(.kexplorer-dsh-host) .file-item:focus-visible {
  outline-offset: -2px;
}
:host(.kexplorer-dsh-host) .kexplorer-dialog-mask,
:host(.kexplorer-dsh-host) .kexplorer-upload-mask {
  position: absolute;
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu {
  position: absolute;
  background: var(--dsw-alias-bg-overlay, var(--ks-code-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-item {
  color: var(--dsw-alias-label-primary, var(--ks-text));
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-item > i {
  color: var(--dsw-alias-label-secondary, var(--ks-text-secondary));
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-item.danger {
  color: var(--dsw-alias-state-error-primary, #e5484d);
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-item.danger > i {
  color: var(--dsw-alias-state-error-primary, #e5484d);
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-item.danger:hover {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5484d) 12%, transparent);
}
:host(.kexplorer-dsh-host) .kexplorer-context-menu .context-menu-sep {
  background: var(--dsw-alias-border-l2, #eef0f3);
}
:host(.kexplorer-dsh-host) .kexplorer-dialog {
  max-height: calc(100% - 16px);
  color: var(--dsw-alias-label-primary, var(--ks-text));
  background: var(--dsw-alias-bg-overlay, var(--ks-code-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .kexplorer-dialog .kexplorer-dialog-head,
:host(.kexplorer-dsh-host) .kexplorer-dialog .kexplorer-dialog-foot {
  color: var(--dsw-alias-label-primary, var(--ks-text));
  background: var(--dsw-alias-bg-layer-2, var(--ks-code-panel-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .kexplorer-dialog .kexplorer-dialog-message {
  color: var(--dsw-alias-label-primary, var(--ks-text));
}
:host(.kexplorer-dsh-host) .kexplorer-dialog .kexplorer-dialog-close {
  color: var(--dsw-alias-label-secondary, var(--ks-text-secondary));
}
:host(.kexplorer-dsh-host) .kexplorer-input,
:host(.kexplorer-dsh-host) .kexplorer-btn {
  color: var(--dsw-alias-label-primary, var(--ks-text));
  background: var(--dsw-alias-bg-layer-1, var(--ks-code-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .property-panel {
  color: var(--dsw-alias-label-primary, var(--ks-text));
  background: var(--dsw-alias-bg-overlay, var(--ks-code-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .kexplorer-upload-card {
  color: var(--dsw-alias-label-primary, var(--ks-text));
  background: var(--dsw-alias-bg-overlay, var(--ks-code-background));
  border-color: var(--dsw-alias-border-l2, var(--ks-border));
}
:host(.kexplorer-dsh-host) .kexplorer-preview-dialog {
  position: absolute;
  width: min(760px, calc(100% - 16px));
  height: min(560px, calc(100% - 16px));
}
:host(.kexplorer-dsh-host) .kexplorer-preview-dialog.is-maximized {
  top: 8px;
  left: 8px;
  width: calc(100% - 16px);
  height: calc(100% - 16px);
}
@container (max-width: 560px) {
  .kexplorer-browser .toolbar .toolbar-item > span {
    display: none;
  }
  .kexplorer-browser .toolbar .toolbar-search input {
    width: 90px;
  }
  .kexplorer-browser .toolbar {
    padding: 0 6px;
  }
  .kexplorer-browser .file-list-list .file-list-head,
  .kexplorer-browser .file-list-list .file-item {
    grid-template-columns: 32px minmax(0, 1fr) 78px;
  }
  .kexplorer-browser .file-list-list .file-item .file-mtime,
  .kexplorer-browser .file-list-list .file-list-head .head-sort:last-child {
    display: none;
  }
}
`

const fullCss = `${scopedCss}\n${embedCss}`
if (!js.includes('KExplorerVue')) {
  throw new Error('built IIFE does not expose the KExplorerVue global')
}

const output = template
  .replace('__KEXPLORER_CSS__', () => JSON.stringify(fullCss))
  .replace('__KEXPLORER_ICON_FONT__', () => JSON.stringify(fontData))
  .replace('/*__KEXPLORER_IIFE__*/', () => js)

await mkdir(outDir, { recursive: true })
await writeFile(outFile, output, 'utf8')
console.log(`[build-dsh] wrote ${path.relative(root, outFile)} (${(Buffer.byteLength(output) / 1024).toFixed(1)} KiB)`)
