/**
 * KExplorer Host half.
 *
 * Serves the original KExplorer HTTP API under `/kexplorer-api/*`, with the
 * session's workspace root mounted as the virtual `/`. The client plugin owns
 * the sidebar tab and mounts the Vue app inside it; this file never serves an
 * HTML document.
 *
 * `/kexplorer-assets/*` serves the vendored PhotoSwipe assets used by the
 * image preview. Both route prefixes require the normal DSH Web authentication;
 * writes additionally require the `x-kexplorer-api: 1` header and a JSON
 * content type (raw uploads require only the header).
 */

import { createReadStream, constants as fsConstants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { extractArchive, ExtractError } from './extract.js'

export const inject = ['webServer', 'workspaceFiles']

const API_PREFIX = '/kexplorer-api'
const ASSET_PREFIX = '/kexplorer-assets'
const ASSET_ROOT = fileURLToPath(new URL('../web/public', import.meta.url))
const CSRF_HEADER = 'x-kexplorer-api'
const WRITE_LIMIT = 100 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_JSON_BYTES = 4 * 1024 * 1024

class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

const errBadPath = () => new ApiError(400, 'BAD_PATH', '非法的文件路径')
const errInvalidMode = () => new ApiError(400, 'INVALID_MODE', '非法的权限模式，需为 0~0777 之间的八进制数')
const errInvalidName = () => new ApiError(400, 'INVALID_NAME', '非法的文件名')
const errForbidden = message => new ApiError(403, 'FORBIDDEN', message)
const errNotFound = message => new ApiError(404, 'NOT_FOUND', message)
const errExists = message => new ApiError(409, 'EXISTS', message)
const errTooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', '文件超过大小限制')
const errNotText = () => new ApiError(415, 'NOT_TEXT', '文件内容不是合法的 UTF-8 文本')
const errInternal = error => new ApiError(500, 'INTERNAL', `服务器内部错误：${error instanceof Error ? error.message : String(error)}`)

function mapFSError(error) {
  if (error instanceof ApiError) return error
  switch (error?.code) {
    case 'ENOENT':
      return errNotFound('目标不存在')
    case 'EEXIST':
      return errExists('目标已存在')
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return errForbidden('只读或没有权限访问该路径')
    default:
      return errInternal(error)
  }
}

function sendJSON(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  })
  res.end(body)
}

function sendAPIError(res, error) {
  const mapped = mapFSError(error)
  if (res.headersSent) {
    res.destroy()
    return
  }
  sendJSON(res, mapped.status, { error: { code: mapped.code, message: mapped.message } })
}

function requireMethod(req, method) {
  if (req.method !== method) {
    throw new ApiError(405, 'FORBIDDEN', '不支持该请求方法')
  }
}

function sanitizeVirtualPath(raw) {
  if (typeof raw !== 'string') raw = raw == null ? '' : String(raw)
  if (raw.includes('\0')) throw errBadPath()
  if (raw === '') raw = '/'
  if (!raw.startsWith('/')) raw = `/${raw}`
  for (const segment of raw.split('/')) {
    if (segment === '..') throw errBadPath()
  }
  let cleaned = path.posix.normalize(raw)
  if (cleaned === '.') cleaned = '/'
  if (!cleaned.startsWith('/')) cleaned = `/${cleaned}`
  return cleaned
}

function withinRoot(root, target) {
  const rel = path.relative(root, target)
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${path.sep}`)
}

/**
 * Resolve a virtual path inside `root`, rejecting `..` segments and any target
 * that resolves (or whose nearest existing ancestor resolves) outside `root`.
 */
async function resolveVirtual(root, raw) {
  const virtual = sanitizeVirtualPath(raw)
  const full = virtual === '/'
    ? root
    : path.join(root, ...virtual.slice(1).split('/'))
  if (!withinRoot(root, full)) throw errBadPath()

  let info
  try {
    info = await fs.lstat(full)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw mapFSError(error)
    let parent = path.dirname(full)
    for (;;) {
      if (!withinRoot(root, parent)) throw errBadPath()
      try {
        const realParent = await fs.realpath(parent)
        if (!withinRoot(root, realParent)) throw errBadPath()
        break
      } catch (parentError) {
        if (parentError instanceof ApiError) throw parentError
        if (parentError?.code !== 'ENOENT') throw mapFSError(parentError)
        const next = path.dirname(parent)
        if (next === parent) break
        parent = next
      }
    }
    return { virtual, full }
  }

  try {
    const real = await fs.realpath(full)
    if (!withinRoot(root, real)) throw errBadPath()
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (info.isSymbolicLink()) throw errBadPath()
    if (error?.code !== 'ENOENT') throw errInternal(error)
  }
  return { virtual, full }
}

function parentVirtual(virtual) {
  if (virtual === '/') return '/'
  const parent = path.posix.dirname(virtual)
  return parent === '.' || parent === '' ? '/' : parent
}

const mimeByExt = {
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  html: 'text/html', htm: 'text/html', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', ts: 'text/typescript',
  json: 'application/json', xml: 'application/xml',
  yml: 'application/yaml', yaml: 'application/yaml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon',
  pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip',
  tar: 'application/x-tar', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  sh: 'text/x-shellscript', go: 'text/x-go', php: 'text/x-php',
  py: 'text/x-python', java: 'text/x-java-source', c: 'text/x-c',
  h: 'text/x-c', cpp: 'text/x-c++', sql: 'application/sql', ini: 'text/plain',
}

const languageByExt = {
  js: 'javascript', mjs: 'javascript', ts: 'typescript', php: 'php', json: 'json',
  md: 'markdown', markdown: 'markdown', css: 'css', html: 'html', htm: 'html',
  xml: 'xml', yml: 'yaml', yaml: 'yaml', sh: 'bash', bash: 'bash', go: 'go',
  py: 'python', python: 'python', java: 'java', c: 'c', h: 'c', cpp: 'cpp',
  sql: 'sql', ini: 'ini', txt: 'plaintext', plain: 'plaintext',
}

function entryExt(name) {
  if (name.startsWith('.') && (name.match(/\./g) ?? []).length === 1) return ''
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index + 1).toLowerCase() : ''
}

function mimeForName(name, isDirEntry) {
  if (isDirEntry) return 'inode/directory'
  return mimeByExt[entryExt(name)] ?? 'application/octet-stream'
}

function languageForName(name) {
  return languageByExt[entryExt(name)] ?? 'plaintext'
}

function buildEntryAt(virtual, full, info) {
  const name = path.basename(full)
  const isDir = info.isDirectory()
  return {
    name,
    path: virtual,
    isDir,
    size: info.size,
    mtime: Math.floor(info.mtimeMs),
    mode: (info.mode & 0o777).toString(8).padStart(4, '0'),
    ext: entryExt(name),
    mime: mimeForName(name, isDir),
  }
}

function compareEntries(a, b, field) {
  switch (field) {
    case 'size':
      return a.size < b.size ? -1 : a.size > b.size ? 1 : 0
    case 'mtime':
      return a.mtime < b.mtime ? -1 : a.mtime > b.mtime ? 1 : 0
    case 'type':
      return a.ext < b.ext ? -1 : a.ext > b.ext ? 1 : 0
    default: {
      const an = a.name.toLowerCase()
      const bn = b.name.toLowerCase()
      if (an !== bn) return an < bn ? -1 : 1
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    }
  }
}

function sortEntries(entries, field, order) {
  const desc = order === 'desc'
  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    const cmp = compareEntries(a, b, field)
    if (cmp === 0) {
      const an = a.name.toLowerCase()
      const bn = b.name.toLowerCase()
      return an < bn ? -1 : an > bn ? 1 : 0
    }
    return desc ? -cmp : cmp
  })
}

function stripBOM(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3)
  }
  return buffer
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

function decodeText(buffer) {
  const stripped = stripBOM(buffer)
  try {
    return { ok: true, text: utf8Decoder.decode(stripped) }
  } catch {
    return { ok: false, text: '' }
  }
}

function readBodyBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false
    const fail = error => {
      if (done) return
      done = true
      reject(error)
    }
    req.on('data', chunk => {
      if (done) return
      total += chunk.length
      if (total > limit) {
        fail(new ApiError(413, 'FILE_TOO_LARGE', '请求体超过大小限制'))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', fail)
    req.on('aborted', () => fail(new ApiError(400, 'BAD_PATH', '请求已中断')))
  })
}

async function readJSON(req) {
  const buffer = await readBodyBuffer(req, MAX_JSON_BYTES)
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    throw errBadPath()
  }
}

function validateEntryName(name) {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..'
    || name.includes('/') || name.includes('\\') || name.includes('\0')) {
    throw errInvalidName()
  }
}

function sanitizeUploadName(name) {
  if (typeof name !== 'string') return ''
  return path.posix.basename(name.replaceAll('\\', '/'))
}

function parseMode(raw) {
  let text = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith('0o') || text.startsWith('0O')) text = text.slice(2)
  if (!/^[0-7]{3,4}$/.test(text)) throw errInvalidMode()
  const value = Number.parseInt(text, 8)
  if (!Number.isFinite(value) || value > 0o777) throw errInvalidMode()
  return value
}

function isSameOrInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`))
}

async function uniqueTarget(dir, name, isDir) {
  let candidate = path.join(dir, name)
  try {
    await fs.lstat(candidate)
  } catch (error) {
    if (error?.code === 'ENOENT') return candidate
  }
  let stem = name
  let ext = ''
  if (!isDir && !name.startsWith('.')) {
    const index = name.lastIndexOf('.')
    if (index > 0) {
      stem = name.slice(0, index)
      ext = name.slice(index)
    }
  }
  for (let i = 1; i <= 10000; i += 1) {
    candidate = path.join(dir, `${stem} (${i})${ext}`)
    try {
      await fs.lstat(candidate)
    } catch (error) {
      if (error?.code === 'ENOENT') return candidate
    }
  }
  throw errInternal(new Error(`无法为 ${name} 生成不冲突的文件名`))
}

async function copyPath(src, dst) {
  const info = await fs.stat(src)
  if (!info.isDirectory()) {
    await fs.copyFile(src, dst, fsConstants.COPYFILE_EXCL)
    await fs.chmod(dst, info.mode & 0o777)
    await fs.utimes(dst, new Date(), info.mtime)
    return
  }
  await fs.mkdir(dst, { mode: info.mode & 0o777 })
  const children = await fs.readdir(src)
  for (const child of children) {
    await copyPath(path.join(src, child), path.join(dst, child))
  }
  await fs.utimes(dst, new Date(), info.mtime)
}

function rwxString(mode) {
  const symbols = 'rwxrwxrwx'
  const out = Array.from('---------')
  for (let i = 0; i < 9; i += 1) {
    if ((mode & (1 << (8 - i))) !== 0) out[i] = symbols[i]
  }
  return out.join('')
}

async function canAccess(full, mode) {
  try {
    await fs.access(full, mode)
    return true
  } catch {
    return false
  }
}

function asciiFallbackName(name) {
  let out = ''
  for (const char of name) {
    const code = char.codePointAt(0)
    if (code < 0x20 || code > 0x7e || char === '"' || char === '\\') out += '_'
    else out += char
  }
  return out
}

function rfc5987Escape(value) {
  const bytes = Buffer.from(value, 'utf8')
  let out = ''
  for (const byte of bytes) {
    const isAttr = (byte >= 0x61 && byte <= 0x7a)
      || (byte >= 0x41 && byte <= 0x5a)
      || (byte >= 0x30 && byte <= 0x39)
      || '!#$&+-.^_`|~'.includes(String.fromCharCode(byte))
    out += isAttr ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

async function isTextFile(full, size) {
  if (size > MAX_TEXT_BYTES) return false
  try {
    const data = await fs.readFile(full)
    if (data.length > MAX_TEXT_BYTES) return false
    return decodeText(data).ok
  } catch {
    return false
  }
}

async function canonicalRoot(root) {
  try {
    return await fs.realpath(root)
  } catch {
    return path.resolve(root)
  }
}

async function sessionRoot(ctx, url) {
  const sessionId = url.searchParams.get('session')
  if (!sessionId) throw new ApiError(400, 'BAD_PATH', '缺少会话标识')
  const scope = await ctx.workspaceFiles.scopeOf(sessionId)
  if (scope === undefined) throw errNotFound('会话不存在，或该会话没有工作区目录')
  return canonicalRoot(scope.workspaceRoot)
}

async function readList(root, raw, sort, order) {
  const resolved = await resolveVirtual(root, raw)
  const info = await fs.stat(resolved.full)
  if (!info.isDirectory()) throw errBadPath()
  const dirEntries = await fs.readdir(resolved.full, { withFileTypes: true })
  const entries = []
  for (const dirent of dirEntries) {
    const full = path.join(resolved.full, dirent.name)
    let childInfo
    try {
      childInfo = await fs.lstat(full)
    } catch {
      continue
    }
    entries.push(buildEntryAt(path.posix.join(resolved.virtual, dirent.name), full, childInfo))
  }
  sortEntries(entries, sort || 'name', order === 'desc' ? 'desc' : 'asc')
  return { path: resolved.virtual, parent: parentVirtual(resolved.virtual), entries }
}

async function handleList(root, url, res) {
  const payload = await readList(
    root,
    url.searchParams.get('path') || '/',
    url.searchParams.get('sort') || 'name',
    url.searchParams.get('order') || 'asc',
  )
  sendJSON(res, 200, payload)
}

async function handleTree(root, url, res) {
  const resolved = await resolveVirtual(root, url.searchParams.get('path') || '/')
  const info = await fs.stat(resolved.full)
  if (!info.isDirectory()) throw errBadPath()
  const dirEntries = await fs.readdir(resolved.full, { withFileTypes: true })
  const entries = []
  for (const dirent of dirEntries) {
    if (!dirent.isDirectory()) continue
    const full = path.join(resolved.full, dirent.name)
    let childInfo
    try {
      childInfo = await fs.lstat(full)
    } catch {
      continue
    }
    entries.push(buildEntryAt(path.posix.join(resolved.virtual, dirent.name), full, childInfo))
  }
  sortEntries(entries, 'name', 'asc')
  sendJSON(res, 200, { path: resolved.virtual, entries })
}

async function handleInfo(root, url, res) {
  const resolved = await resolveVirtual(root, url.searchParams.get('path') || '/')
  const info = await fs.stat(resolved.full)
  let isText = false
  if (!info.isDirectory() && info.isFile()) isText = await isTextFile(resolved.full, info.size)
  sendJSON(res, 200, {
    entry: buildEntryAt(resolved.virtual, resolved.full, info),
    rwx: rwxString(info.mode),
    readable: await canAccess(resolved.full, fsConstants.R_OK),
    writable: await canAccess(resolved.full, fsConstants.W_OK),
    isText,
  })
}

async function handleFile(root, url, res) {
  const resolved = await resolveVirtual(root, url.searchParams.get('path') || '/')
  const info = await fs.stat(resolved.full)
  if (info.isDirectory()) throw errBadPath()
  if (info.size > MAX_TEXT_BYTES) throw errTooLarge()
  const data = await fs.readFile(resolved.full)
  if (data.length > MAX_TEXT_BYTES) throw errTooLarge()
  const decoded = decodeText(data)
  if (!decoded.ok) throw errNotText()
  sendJSON(res, 200, {
    path: resolved.virtual,
    content: decoded.text,
    size: info.size,
    mtime: Math.floor(info.mtimeMs),
    language: languageForName(path.basename(resolved.full)),
  })
}

async function handleSaveFile(root, req, res) {
  const body = await readJSON(req)
  const content = typeof body.path === 'string' ? body.content : undefined
  if (typeof body.path !== 'string' || typeof content !== 'string') throw errBadPath()
  if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) throw errTooLarge()
  const resolved = await resolveVirtual(root, body.path)
  let targetFull
  try {
    targetFull = await fs.realpath(resolved.full)
  } catch (error) {
    throw mapFSError(error)
  }
  if (!withinRoot(root, targetFull)) throw errBadPath()
  const info = await fs.stat(targetFull)
  if (!info.isFile()) throw errBadPath()
  if (info.size > MAX_TEXT_BYTES) throw errTooLarge()
  if ((info.mode & 0o222) === 0 || !(await canAccess(targetFull, fsConstants.W_OK))) {
    throw errForbidden('只读或没有权限访问该路径')
  }
  const existing = await fs.readFile(targetFull)
  if (existing.length > MAX_TEXT_BYTES) throw errTooLarge()
  if (!decodeText(existing).ok) throw errNotText()

  const tempName = path.join(path.dirname(targetFull), `.kexplorer-save-${randomBytes(6).toString('hex')}`)
  try {
    await fs.writeFile(tempName, content, { encoding: 'utf8', mode: info.mode & 0o777, flag: 'wx' })
    await fs.chmod(tempName, info.mode & 0o777)
    await fs.rename(tempName, targetFull)
  } catch (error) {
    await fs.rm(tempName, { force: true }).catch(() => {})
    throw mapFSError(error)
  }
  const updated = await fs.stat(targetFull)
  sendJSON(res, 200, {
    ok: true,
    path: resolved.virtual,
    size: updated.size,
    mtime: Math.floor(updated.mtimeMs),
  })
}

async function handleRaw(root, req, url, res) {
  const resolved = await resolveVirtual(root, url.searchParams.get('path') || '/')
  const info = await fs.stat(resolved.full)
  if (info.isDirectory()) throw errBadPath()
  const name = path.basename(resolved.full)
  const contentType = mimeForName(name, false) || 'application/octet-stream'
  const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline'
  res.setHeader('Content-Type', contentType)
  res.setHeader('Content-Disposition', `${disposition}; filename="${asciiFallbackName(name)}"; filename*=UTF-8''${rfc5987Escape(name)}`)
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Cache-Control', 'no-store')

  let start = 0
  let end = info.size - 1
  let status = 200
  const range = req.headers.range
  if (typeof range === 'string') {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (match) {
      const [, rawStart, rawEnd] = match
      if (rawStart === '' && rawEnd !== '') {
        const suffix = Number.parseInt(rawEnd, 10)
        start = Math.max(0, info.size - suffix)
      } else {
        start = rawStart === '' ? 0 : Number.parseInt(rawStart, 10)
        end = rawEnd === '' ? info.size - 1 : Number.parseInt(rawEnd, 10)
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= info.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` })
        res.end()
        return
      }
      end = Math.min(end, info.size - 1)
      status = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`)
    }
  }
  const length = info.size === 0 ? 0 : end - start + 1
  res.writeHead(status, { 'Content-Length': length })
  if (req.method === 'HEAD' || length === 0) {
    res.end()
    return
  }
  const stream = createReadStream(resolved.full, { start, end })
  stream.on('error', error => {
    if (!res.headersSent) sendAPIError(res, error)
    else res.destroy()
  })
  stream.pipe(res)
}

async function handleMkdir(root, req, res) {
  const body = await readJSON(req)
  const resolved = await resolveVirtual(root, body.path)
  await fs.mkdir(resolved.full)
  sendJSON(res, 200, { ok: true })
}

async function handleMkfile(root, req, res) {
  const body = await readJSON(req)
  const resolved = await resolveVirtual(root, body.path)
  const handle = await fs.open(resolved.full, 'wx', 0o644)
  await handle.close()
  sendJSON(res, 200, { ok: true })
}

async function handleRename(root, req, res) {
  const body = await readJSON(req)
  validateEntryName(body.name)
  const resolved = await resolveVirtual(root, body.path)
  if (resolved.virtual === '/') throw errForbidden('不能重命名根目录')
  await fs.lstat(resolved.full)
  const targetFull = path.join(path.dirname(resolved.full), body.name)
  if (!withinRoot(root, targetFull)) throw errBadPath()
  const targetVirtual = path.posix.join(path.posix.dirname(resolved.virtual), body.name)
  try {
    await fs.lstat(targetFull)
    throw errExists('同名文件已存在')
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error?.code !== 'ENOENT') throw errInternal(error)
  }
  await fs.rename(resolved.full, targetFull)
  sendJSON(res, 200, { ok: true, path: targetVirtual })
}

async function handleDelete(root, req, res) {
  const body = await readJSON(req)
  if (!Array.isArray(body.paths) || body.paths.length === 0) throw errBadPath()
  let deleted = 0
  for (const item of body.paths) {
    const resolved = await resolveVirtual(root, item)
    if (resolved.virtual === '/') throw errForbidden('不能删除根目录')
    try {
      await fs.lstat(resolved.full)
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw mapFSError(error)
    }
    await fs.rm(resolved.full, { recursive: true, force: true })
    deleted += 1
  }
  sendJSON(res, 200, { ok: true, deleted })
}

async function handleTransfer(root, req, res, move) {
  const body = await readJSON(req)
  if (!Array.isArray(body.paths) || body.paths.length === 0) throw errBadPath()
  const destResolved = await resolveVirtual(root, body.dest)
  const destInfo = await fs.stat(destResolved.full)
  if (!destInfo.isDirectory()) throw errBadPath()
  const newPaths = []
  for (const item of body.paths) {
    const srcResolved = await resolveVirtual(root, item)
    if (srcResolved.virtual === '/') throw errForbidden('不能对根目录执行该操作')
    const srcInfo = await fs.lstat(srcResolved.full)
    if (srcInfo.isDirectory() && isSameOrInside(srcResolved.full, destResolved.full)) {
      throw errForbidden('不能把目录复制或移动到自身或其子目录')
    }
    const targetFull = await uniqueTarget(destResolved.full, path.basename(srcResolved.full), srcInfo.isDirectory())
    if (move) {
      try {
        await fs.rename(srcResolved.full, targetFull)
      } catch (error) {
        if (error?.code !== 'EXDEV') throw mapFSError(error)
        await copyPath(srcResolved.full, targetFull)
        await fs.rm(srcResolved.full, { recursive: true, force: true })
      }
    } else {
      await copyPath(srcResolved.full, targetFull)
    }
    newPaths.push(path.posix.join(destResolved.virtual, path.basename(targetFull)))
  }
  sendJSON(res, 200, { ok: true, entries: newPaths })
}

async function handleChmod(root, req, res) {
  const body = await readJSON(req)
  const mode = parseMode(body.mode)
  const resolved = await resolveVirtual(root, body.path)
  if (resolved.virtual === '/') throw errForbidden('不能修改根目录权限')
  await fs.lstat(resolved.full)
  await fs.chmod(resolved.full, mode)
  sendJSON(res, 200, { ok: true, mode: mode.toString(8).padStart(4, '0') })
}

async function handleUpload(root, req, url, res) {
  const resolved = await resolveVirtual(root, url.searchParams.get('path') || '/')
  const destInfo = await fs.stat(resolved.full)
  if (!destInfo.isDirectory()) throw errBadPath()
  const name = sanitizeUploadName(url.searchParams.get('name') || '')
  validateEntryName(name)
  const targetFull = path.join(resolved.full, name)
  if (!withinRoot(root, targetFull)) throw errBadPath()
  try {
    const existing = await fs.lstat(targetFull)
    if (existing.isDirectory()) throw errExists('同名目录已存在')
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error?.code !== 'ENOENT') throw mapFSError(error)
  }
  const tempName = path.join(resolved.full, `.kexplorer-upload-${randomBytes(8).toString('hex')}`)
  const handle = await fs.open(tempName, 'wx', 0o644)
  let written = 0
  try {
    for await (const chunk of req) {
      written += chunk.length
      if (written > WRITE_LIMIT) throw errTooLarge()
      await handle.write(chunk)
    }
    await handle.close()
    await fs.chmod(tempName, 0o644)
    await fs.rename(tempName, targetFull)
  } catch (error) {
    await handle.close().catch(() => {})
    await fs.rm(tempName, { force: true }).catch(() => {})
    throw error instanceof ApiError ? error : mapFSError(error)
  }
  const info = await fs.stat(targetFull)
  sendJSON(res, 200, {
    ok: true,
    entries: [buildEntryAt(path.posix.join(resolved.virtual, name), targetFull, info)],
  })
}

async function handleExtract(root, req, res) {
  const body = await readJSON(req)
  if (typeof body.path !== 'string' || typeof body.dest !== 'string') throw errBadPath()
  if (body.conflict !== undefined && body.conflict !== 'skip' && body.conflict !== 'overwrite') {
    throw new ApiError(400, 'BAD_PATH', '无效的同名文件处理方式')
  }
  const conflict = body.conflict === 'overwrite' ? 'overwrite' : 'skip'

  const archiveResolved = await resolveVirtual(root, body.path)
  const archiveInfo = await fs.stat(archiveResolved.full)
  if (!archiveInfo.isFile()) throw errBadPath()

  const destResolved = await resolveVirtual(root, body.dest)
  let destInfo
  try {
    destInfo = await fs.stat(destResolved.full)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw mapFSError(error)
    await fs.mkdir(destResolved.full, { recursive: true })
    destInfo = await fs.stat(destResolved.full)
  }
  if (!destInfo.isDirectory()) throw errBadPath()
  const destReal = await fs.realpath(destResolved.full)
  if (!withinRoot(root, destReal)) throw errBadPath()

  let stats
  try {
    stats = await extractArchive({
      root,
      archiveFull: archiveResolved.full,
      archiveName: path.basename(archiveResolved.full),
      destFull: destReal,
      conflict,
    })
  } catch (error) {
    if (error instanceof ExtractError) throw new ApiError(error.status, error.code, error.message)
    throw error
  }
  sendJSON(res, 200, {
    ok: true,
    dest: destResolved.virtual,
    extracted: stats.extracted,
    skipped: stats.skipped,
    overwritten: stats.overwritten,
  })
}

const routeMethods = {
  '/auth': 'GET',
  '/login': 'POST',
  '/list': 'GET',
  '/tree': 'GET',
  '/info': 'GET',
  '/file': 'GET',
  '/raw': 'GET',
  '/mkdir': 'POST',
  '/mkfile': 'POST',
  '/rename': 'POST',
  '/delete': 'POST',
  '/copy': 'POST',
  '/move': 'POST',
  '/chmod': 'POST',
  '/upload': 'POST',
  '/extract': 'POST',
}

export function createApiHandler(ctx) {
  return async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost')
    let route = url.pathname.slice(API_PREFIX.length)
    if (route === '') route = '/'
    try {
      const expected = routeMethods[route]
      if (expected === undefined) throw errNotFound('接口不存在')
      if (route === '/file' && req.method === 'PUT') {
        // handled below
      } else if (route === '/raw' && req.method === 'HEAD') {
        // handled below
      } else {
        requireMethod(req, expected)
      }

      const isWrite = req.method !== 'GET' && req.method !== 'HEAD'
      if (isWrite) {
        if (req.headers[CSRF_HEADER] !== '1') {
          throw new ApiError(403, 'FORBIDDEN', '写操作缺少 x-kexplorer-api 请求头')
        }
        if (route !== '/upload') {
          const contentType = String(req.headers['content-type'] || '')
          if (!contentType.toLowerCase().includes('application/json')) {
            throw new ApiError(403, 'FORBIDDEN', '写操作需要 application/json 请求体')
          }
        }
      }

      if (route === '/auth') {
        sendJSON(res, 200, { required: false, authenticated: true })
        return
      }
      if (route === '/login') {
        await readJSON(req)
        sendJSON(res, 200, { ok: true })
        return
      }

      const root = await sessionRoot(ctx, url)
      switch (route) {
        case '/list':
          await handleList(root, url, res)
          return
        case '/tree':
          await handleTree(root, url, res)
          return
        case '/info':
          await handleInfo(root, url, res)
          return
        case '/file':
          if (req.method === 'PUT') await handleSaveFile(root, req, res)
          else await handleFile(root, url, res)
          return
        case '/raw':
          await handleRaw(root, req, url, res)
          return
        case '/mkdir':
          await handleMkdir(root, req, res)
          return
        case '/mkfile':
          await handleMkfile(root, req, res)
          return
        case '/rename':
          await handleRename(root, req, res)
          return
        case '/delete':
          await handleDelete(root, req, res)
          return
        case '/copy':
          await handleTransfer(root, req, res, false)
          return
        case '/move':
          await handleTransfer(root, req, res, true)
          return
        case '/chmod':
          await handleChmod(root, req, res)
          return
        case '/upload':
          await handleUpload(root, req, url, res)
          return
        case '/extract':
          await handleExtract(root, req, res)
          return
        default:
          throw errNotFound('接口不存在')
      }
    } catch (error) {
      sendAPIError(res, error)
    }
  }
}

const assetTypes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export function createAssetHandler() {
  return async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      const url = new URL(req.url || '/', 'http://localhost')
      let relative = decodeURIComponent(url.pathname.slice(ASSET_PREFIX.length))
      if (!relative.startsWith('/')) relative = `/${relative}`
      for (const segment of relative.split('/')) {
        if (segment === '..' || segment.includes('\0')) throw new Error('bad path')
      }
      const full = path.join(ASSET_ROOT, ...relative.split('/').filter(Boolean))
      if (!withinRoot(ASSET_ROOT, full)) throw new Error('bad path')
      const info = await fs.stat(full)
      if (!info.isFile()) throw new Error('not a file')
      const type = assetTypes[path.extname(full).toLowerCase()] || 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': info.size,
        'Cache-Control': 'public, max-age=3600',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      createReadStream(full).on('error', () => res.destroy()).pipe(res)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
    }
  }
}

export function apply(ctx) {
  const apiHandler = createApiHandler(ctx)
  const assetHandler = createAssetHandler()
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: apiHandler }),
    'kexplorer: API routes',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ASSET_PREFIX, handler: assetHandler }),
    'kexplorer: asset routes',
  )
}
