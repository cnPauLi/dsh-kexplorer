#!/usr/bin/env node
// 将 web/dist 的前端产物同步到 server/webdist/dist，供 Go 在编译时嵌入。
// 同步前清空目标目录（保留 .gitkeep），避免旧产物残留。
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'web', 'dist')
const dest = join(root, 'server', 'webdist', 'dist')

async function ensureSource() {
  let info
  try {
    info = await stat(src)
  } catch {
    console.error(`前端产物目录不存在：${src}`)
    console.error('请先执行 pnpm build 生成 web/dist。')
    process.exit(1)
  }
  if (!info.isDirectory()) {
    console.error(`前端产物路径不是目录：${src}`)
    process.exit(1)
  }
}

async function countFiles(dir) {
  let total = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      total += await countFiles(join(dir, entry.name))
    } else {
      total += 1
    }
  }
  return total
}

async function main() {
  await ensureSource()
  await mkdir(dest, { recursive: true })
  for (const entry of await readdir(dest)) {
    if (entry === '.gitkeep') continue
    await rm(join(dest, entry), { recursive: true, force: true })
  }
  // 逐项复制：dest 已存在且保留 .gitkeep，逐项复制语义更明确。
  for (const entry of await readdir(src, { withFileTypes: true })) {
    await cp(join(src, entry.name), join(dest, entry.name), { recursive: true })
  }
  const count = await countFiles(src)
  console.log(`已同步 ${count} 个前端文件到 ${relative(root, dest)}`)
}

await main()
