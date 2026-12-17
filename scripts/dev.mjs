#!/usr/bin/env node
// 同时启动本地 Node API 服务（127.0.0.1:18090）与 Vite 前端（127.0.0.1:5173）。
// 前端通过 Vite 代理访问 /api，避免跨域。
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const children = []

function run(name, command, args, cwd) {
  // detached 让子进程成为独立进程组，退出时可整组终止。
  const child = spawn(command, args, { cwd, stdio: 'inherit', env: process.env, detached: true })
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) console.error(`[${name}] exited with code ${code}`)
    shutdown()
  })
  children.push(child)
  return child
}

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  for (const child of children) {
    if (child.killed || child.pid === undefined) continue
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}

process.on('SIGINT', () => { shutdown(); process.exit(0) })
process.on('SIGTERM', () => { shutdown(); process.exit(0) })

run(
  'server',
  process.execPath,
  [resolve(root, 'scripts', 'standalone-server.mjs'), '--addr', '127.0.0.1:18090', '--root', process.env.KEXPLORER_ROOT || root],
  root
)
run('web', 'pnpm', ['--dir', 'web', 'dev'], root)
