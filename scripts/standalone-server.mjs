#!/usr/bin/env node
/**
 * Standalone Node HTTP server for KExplorer.
 *
 * Reuses the Host API handler from `host/index.js` (mounting one workspace root
 * as virtual `/`), rewrites the standalone `/api/*` prefix to `/kexplorer-api/*`,
 * and optionally serves the built front end (`web/dist`) as static files.
 *
 * Usage:
 *   node scripts/standalone-server.mjs --root <dir> --addr 127.0.0.1:18090 --dist web/dist
 */
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApiHandler } from '../host/index.js'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index]
    if (!current.startsWith('--')) continue
    const key = current.slice(2)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      args[key] = true
    } else {
      args[key] = value
      index += 1
    }
  }
  return args
}

function parseAddr(raw) {
  const value = raw || '127.0.0.1:18090'
  const split = value.lastIndexOf(':')
  if (split <= 0) throw new Error(`无效的监听地址：${value}`)
  const host = value.slice(0, split)
  const port = Number.parseInt(value.slice(split + 1), 10)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`无效的监听端口：${value}`)
  }
  return { host, port }
}

function withinRoot(root, target) {
  const relative = path.relative(root, target)
  if (relative === '') return true
  if (path.isAbsolute(relative)) return false
  return relative !== '..' && !relative.startsWith(`..${path.sep}`)
}

const staticTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
}

const args = parseArgs(process.argv.slice(2))
const root = path.resolve(args.root || process.env.KEXPLORER_ROOT || process.cwd())
const distDir = args.dist ? path.resolve(args.dist) : null
const { host, port } = parseAddr(args.addr || '127.0.0.1:18090')

try {
  const rootInfo = await fs.stat(root)
  if (!rootInfo.isDirectory()) throw new Error('不是目录')
} catch (error) {
  console.error(`[standalone-server] 工作区根目录不可用：${root}（${error instanceof Error ? error.message : error}）`)
  process.exit(1)
}

const apiHandler = createApiHandler({
  workspaceFiles: {
    async scopeOf() {
      return { workspaceRoot: root }
    },
  },
})

async function serveStatic(req, res, url) {
  if (!distDir) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Method not allowed')
    return
  }
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad request')
    return
  }
  if (pathname === '/') pathname = '/index.html'
  const full = path.join(distDir, ...pathname.split('/').filter(Boolean))
  if (!withinRoot(distDir, full)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  let info
  try {
    info = await fs.stat(full)
    if (!info.isFile()) throw new Error('not a file')
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const type = staticTypes[path.extname(full).toLowerCase()] || 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': info.size,
    'Cache-Control': 'no-cache',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(full).on('error', () => res.destroy()).pipe(res)
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const route = url.pathname.slice('/api'.length) || '/'
    url.pathname = `/kexplorer-api${route}`
    if (!url.searchParams.has('session')) url.searchParams.set('session', 'standalone')
    req.url = `${url.pathname}${url.search}`
    // The standalone server binds to the local machine only; mark writes as
    // coming from the local KExplorer client so the Host API CSRF guard passes.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      req.headers['x-kexplorer-api'] = '1'
    }
    apiHandler(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const body = Buffer.from(JSON.stringify({
        error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) },
      }), 'utf8')
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
      })
      res.end(body)
    })
    return
  }
  void serveStatic(req, res, url)
})

server.listen(port, host, () => {
  console.log(
    `[standalone-server] http://${host}:${port}  root=${root}  dist=${distDir || '未启用'}`,
  )
})

function shutdown() {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 2000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
