#!/usr/bin/env node
/**
 * 创建/重置 E2E 专用的 fixture 根目录（e2e/.tmp-root）。
 *
 * 所有用例只操作该目录内的文件，绝不触碰仓库源码，保证 CRUD 可安全执行。
 * 每次运行先递归清空再重建，幂等可重复执行。
 *
 * 用法：
 *   node e2e/scripts/prepare-root.mjs
 * 也可被 global-setup.ts 直接 import 调用。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_ROOT = path.resolve(__dirname, '..', '.tmp-root')

// 1x1 透明 PNG（合法最小图片，用于图片预览插件）
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

// 纯色 PNG（不同尺寸），用于第二张图与 gallery 左右切换；均由 zlib 生成，尺寸合法
const PNG_PHOTO2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAAB4CAIAAAD6wG44AAAAzUlEQVR42u3RAQ0AAAjDsHtCLWrBx9NkCtbMnoqLBYAFWIAFWIAFWIABC7AAC7AAC7AAAxZgARZgARZgARZgwAIswAIswAIswIAFWIAFWIAFWIABC7AAC7AAC7AACzBgARZgARZgARZgwAIswAIswAIswIBdACzAAizAAizAAgxYgAVYgAVYgAUYsAALsAALsAALsAADFmABFmABFmABBizAAizAAizAAgxYgAVYgAVYgAVYgAELsAALsAALsAADFmABFmABFmABBuxCcw9taoDbfeprZwAAAABJRU5ErkJggg==',
  'base64'
)

const PNG_GALLERY_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAABaCAIAAAD8YgW4AAAAjklEQVR42u3QMQ0AAAgDsKmc/xcXuCAcTaqgmZYDUSBaNKJFi7YgWjSiRYu2IFo0okWLRrRoRIsWjWjRiBYtGtGiES1aNKJFI1q0aESLRrRo0YgWjWjRohEtGtGiRSNaNKJFi0a0aESLFo1o0YgWLRrRohEtWjSiRSNatGhEi0a0aNGIFo1o0aIRLRrRXyzPy8HPHsi57gAAAABJRU5ErkJggg==',
  'base64'
)

const PNG_GALLERY_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABICAIAAACGBWc0AAAAcklEQVR42u3QMQ0AAAgDsAlEEOrQhgNujiZV0NQ0hygQJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkCBBggQJQpAgQYK+WDx3uFlcgq1sAAAAAElFTkSuQmCC',
  'base64'
)

const PNG_GALLERY_C = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAGwAAABRCAIAAAC44NTpAAAAgElEQVR42u3QMQ0AAAgDsCnmRixiEMFHmlRB0zUcRYFEiRKRKFGiRCRKlCgRiRIlSkSiRIkSkShRokQkSpSIRIkSJSJRokSJSJQoUSISJUqUiESJEiUiUaJEiUiUKBGJEiVKRKJEiRKRKFGiRCRKlCgRiRIlSkSiRIkSLUiU+MQCzTgU3dezPh8AAAAASUVORK5CYII=',
  'base64'
)

const GUIDE_MD = `# 指南

这是 KExplorer E2E 使用的 Markdown 示例文件。

## 第一节

第一段内容：用于验证 Markdown 高亮与文本预览能力。

## 第二节

第二段内容：包含中文、English 以及 \`inline code\`。

- 列表项一
- 列表项二
`

const APP_JS = `// E2E fixture: 用于验证 JavaScript 代码高亮
const answer = 42;

function greet(name) {
  if (!name) {
    return 'hello'
  }
  return \`hello, \${name}\`
}

export default greet
`

const STYLE_CSS = `/* E2E fixture style */
:kexplorer-e2e-root {
  display: flex;
  color: #333;
}
`

const DATA_JSON = `{
  "name": "kexplorer-e2e",
  "answer": 42,
  "items": ["docs", "src"]
}
`

const HELLO_TXT = `hello kexplorer
这是第二行纯文本内容
third line for plain text preview
`

// 无扩展名与未知扩展名的文本文件：应默认按文本方式打开
const README_NO_EXT = `no extension text file
无扩展名文件应按文本打开
`

const UNKNOWN_EXT_TXT = `unknown extension text file
未知后缀文件应按文本打开
`

const MTIME_BASE = Date.UTC(2024, 0, 1, 0, 0, 0)

function writeFileWithMtime(filePath, content, mtimeMs) {
  fs.writeFileSync(filePath, content)
  const date = new Date(mtimeMs)
  fs.utimesSync(filePath, date, date)
}

/**
 * 重置 fixture 根目录。
 * @param {string} [rootDir] 目标目录，默认 e2e/.tmp-root
 * @returns {string} 实际的根目录绝对路径
 */
export async function prepareRoot(rootDir = DEFAULT_ROOT) {
  fs.rmSync(rootDir, { recursive: true, force: true })
  fs.mkdirSync(rootDir, { recursive: true })

  // 目录
  fs.mkdirSync(path.join(rootDir, 'docs'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'docs', 'sub'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'src'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'gallery'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'empty-folder'), { recursive: true })

  // docs
  writeFileWithMtime(path.join(rootDir, 'docs', 'guide.md'), GUIDE_MD, MTIME_BASE)
  writeFileWithMtime(path.join(rootDir, 'docs', 'sub', 'notes.md'), '# 子目录笔记\n\n用于验证目录树展开。\n', MTIME_BASE)

  // src
  writeFileWithMtime(path.join(rootDir, 'src', 'app.js'), APP_JS, MTIME_BASE)
  writeFileWithMtime(path.join(rootDir, 'src', 'style.css'), STYLE_CSS, MTIME_BASE)
  writeFileWithMtime(path.join(rootDir, 'src', 'data.json'), DATA_JSON, MTIME_BASE)

  // gallery：三张图片，用于 PhotoSwipe 左右切换与计数断言（按名称 a/b/c 排序）
  writeFileWithMtime(path.join(rootDir, 'gallery', 'a.png'), PNG_GALLERY_A, MTIME_BASE + 9 * 3600_000)
  writeFileWithMtime(path.join(rootDir, 'gallery', 'b.png'), PNG_GALLERY_B, MTIME_BASE + 10 * 3600_000)
  writeFileWithMtime(path.join(rootDir, 'gallery', 'c.png'), PNG_GALLERY_C, MTIME_BASE + 11 * 3600_000)

  // 根目录文件：给予彼此不同的 mtime，保证按“时间”排序可稳定断言升降序
  writeFileWithMtime(path.join(rootDir, 'hello.txt'), HELLO_TXT, MTIME_BASE + 1 * 3600_000)
  writeFileWithMtime(path.join(rootDir, 'README'), README_NO_EXT, MTIME_BASE + 1.5 * 3600_000)
  writeFileWithMtime(path.join(rootDir, 'config.unknown'), UNKNOWN_EXT_TXT, MTIME_BASE + 1.6 * 3600_000)
  fs.writeFileSync(path.join(rootDir, 'photo.png'), PNG_1X1)
  const pngDate = new Date(MTIME_BASE + 2 * 3600_000)
  fs.utimesSync(path.join(rootDir, 'photo.png'), pngDate, pngDate)

  // 第二张图片（与 photo.png 不同的合法 PNG）
  fs.writeFileSync(path.join(rootDir, 'photo2.png'), PNG_PHOTO2)
  const png2Date = new Date(MTIME_BASE + 2.5 * 3600_000)
  fs.utimesSync(path.join(rootDir, 'photo2.png'), png2Date, png2Date)

  fs.writeFileSync(path.join(rootDir, 'blob.bin'), Buffer.from([0xff, 0xfe, 0x00, 0x01]))
  const binDate = new Date(MTIME_BASE + 3 * 3600_000)
  fs.utimesSync(path.join(rootDir, 'blob.bin'), binDate, binDate)

  // 2MB + 1 字节，超过文本预览上限（2MB），用于 too-large 断言
  fs.writeFileSync(path.join(rootDir, 'big.log'), Buffer.alloc(2 * 1024 * 1024 + 1, 0x41))
  const bigDate = new Date(MTIME_BASE + 4 * 3600_000)
  fs.utimesSync(path.join(rootDir, 'big.log'), bigDate, bigDate)

  // 目录也设置不同 mtime（目录优先排序，升降序时目录内部顺序会翻转）
  const dirDates = [
    ['docs', 5],
    ['src', 6],
    ['empty-folder', 7],
    ['gallery', 8]
  ]
  for (const [name, hours] of dirDates) {
    const date = new Date(MTIME_BASE + hours * 3600_000)
    fs.utimesSync(path.join(rootDir, name), date, date)
  }

  console.log(`[prepare-root] fixture 根目录已重置: ${rootDir}`)
  return rootDir
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  prepareRoot().catch((err) => {
    console.error('[prepare-root] 初始化失败:', err)
    process.exitCode = 1
  })
}
