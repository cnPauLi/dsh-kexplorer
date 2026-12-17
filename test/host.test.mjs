import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { apply } from '../host/index.js'

function createZip(entries) {
  const chunks = []
  const centralParts = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '', 'utf8')
    const method = entry.method ?? 0
    const compressed = method === 8 ? zlib.deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    chunks.push(local, name, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)
    offset += local.length + name.length + compressed.length
  }
  const centralBuffer = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuffer.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuffer, eocd])
}

function tarHeader(name, size, typeflag) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header.write(typeflag, 156, 1, 'ascii')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let checksum = 0
  for (const byte of header) checksum += byte
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

function createTarGz(entries) {
  const chunks = []
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '', 'utf8')
    chunks.push(tarHeader(entry.name, data.length, entry.type ?? '0'))
    chunks.push(data)
    const padding = (512 - (data.length % 512)) % 512
    if (padding) chunks.push(Buffer.alloc(padding))
  }
  chunks.push(Buffer.alloc(1024))
  return zlib.gzipSync(Buffer.concat(chunks))
}

async function startHarness() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kexplorer-test-'))
  await fs.mkdir(path.join(root, 'sub'))
  await fs.writeFile(path.join(root, 'hello.txt'), 'hello world\n')
  await fs.writeFile(path.join(root, 'sub', 'inner.txt'), 'inner\n')
  const routes = new Map()
  const ctx = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    workspaceFiles: {
      async scopeOf(id) {
        return id === 's1' ? { sessionId: id, workspaceRoot: root } : undefined
      },
    },
    effect(fn) {
      fn()
    },
  }
  apply(ctx)
  const server = http.createServer((req, res) => {
    const prefix = [...routes.keys()].find((p) => req.url === p || req.url.startsWith(`${p}/`) || req.url.startsWith(`${p}?`))
    if (!prefix) {
      res.writeHead(404)
      res.end('no route')
      return
    }
    routes.get(prefix).handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}/kexplorer-api`
  async function call(method, route, body, extra = {}) {
    const headers = { 'x-kexplorer-api': '1', ...extra }
    const init = { method, headers }
    if (body !== undefined) {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        init.body = body
      } else {
        init.body = JSON.stringify(body)
        headers['content-type'] = 'application/json'
      }
    }
    const response = await fetch(`${base}${route}${route.includes('?') ? '&' : '?'}session=s1`, init)
    const text = await response.text()
    let data
    try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data }
  }
  return {
    root,
    port,
    call,
    async close() {
      server.close()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

test('host API mounts the workspace and supports file operations', async () => {
  const harness = await startHarness()
  try {
    const { call, root } = harness
    let r = await call('GET', '/auth')
    assert.equal(r.status, 200)
    assert.deepEqual(r.data, { required: false, authenticated: true })

    r = await call('GET', '/list?path=/')
    assert.equal(r.status, 200)
    assert.ok(r.data.entries.some((entry) => entry.name === 'hello.txt'))
    assert.ok(r.data.entries.some((entry) => entry.name === 'sub' && entry.isDir))

    r = await call('GET', '/list?path=/sub')
    assert.equal(r.data.entries[0].name, 'inner.txt')

    r = await call('GET', '/tree?path=/')
    assert.equal(r.data.entries.length, 1)
    assert.equal(r.data.entries[0].name, 'sub')

    r = await call('GET', '/info?path=/hello.txt')
    assert.equal(r.data.isText, true)

    r = await call('GET', '/file?path=/hello.txt')
    assert.equal(r.data.content, 'hello world\n')

    r = await call('PUT', '/file', { path: '/hello.txt', content: 'saved\n' })
    assert.equal(r.status, 200)
    assert.equal(await fs.readFile(path.join(root, 'hello.txt'), 'utf8'), 'saved\n')

    r = await call('POST', '/mkdir', { path: '/newdir' })
    assert.equal(r.status, 200)
    r = await call('POST', '/mkfile', { path: '/newdir/new.txt' })
    assert.equal(r.status, 200)
    r = await call('POST', '/rename', { path: '/newdir/new.txt', name: 'renamed.txt' })
    assert.equal(r.data.path, '/newdir/renamed.txt')
    r = await call('POST', '/copy', { paths: ['/newdir/renamed.txt'], dest: '/' })
    assert.deepEqual(r.data.entries, ['/renamed.txt'])
    r = await call('POST', '/move', { paths: ['/renamed.txt'], dest: '/newdir' })
    assert.deepEqual(r.data.entries, ['/newdir/renamed (1).txt'])

    r = await call('POST', '/chmod', { path: '/hello.txt', mode: '0644' })
    assert.equal(r.status, 200)

    r = await call('POST', '/upload?path=/newdir&name=up.txt', 'uploaded-body', { 'content-type': 'application/octet-stream' })
    assert.equal(r.status, 200)
    assert.equal(await fs.readFile(path.join(root, 'newdir', 'up.txt'), 'utf8'), 'uploaded-body')

    r = await call('GET', '/raw?path=/hello.txt')
    assert.equal(r.status, 200)
    assert.equal(r.data, 'saved\n')

    r = await call('GET', '/list?path=/../')
    assert.equal(r.status, 400)

    r = await call('POST', '/mkdir', { path: '/bad' }, { 'x-kexplorer-api': '' })
    assert.equal(r.status, 403)

    r = await call('POST', '/delete', { paths: ['/newdir'] })
    assert.equal(r.data.deleted, 1)

    const asset = await fetch(`http://127.0.0.1:${harness.port}/kexplorer-assets/vendor/photoswipe/photoSwipe.html`)
    assert.equal(asset.status, 200)
    assert.match(await asset.text(), /pswp/)
  } finally {
    await harness.close()
  }
})

test('host API extracts archives with destination and conflict options', async () => {
  const harness = await startHarness()
  try {
    const { call, root } = harness
    await fs.writeFile(path.join(root, 'sample.zip'), createZip([
      { name: 'dir/', data: '' },
      { name: 'dir/a.txt', data: 'alpha', method: 8 },
      { name: 'b.txt', data: 'first' },
      { name: '../escape.txt', data: 'bad' },
    ]))

    let r = await call('POST', '/extract', { path: '/sample.zip', dest: '/', conflict: 'skip' })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(r.data.dest, '/')
    assert.equal(r.data.extracted, 2)
    assert.equal(r.data.skipped, 1)
    assert.equal(await fs.readFile(path.join(root, 'dir', 'a.txt'), 'utf8'), 'alpha')
    assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'first')
    await assert.rejects(fs.stat(path.join(path.dirname(root), 'escape.txt')))

    // Same-name conflict: skip keeps the existing file.
    await fs.writeFile(path.join(root, 'b.txt'), 'keep')
    await fs.writeFile(path.join(root, 'sample.zip'), createZip([{ name: 'b.txt', data: 'second' }]))
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/', conflict: 'skip' })
    assert.equal(r.status, 200)
    assert.equal(r.data.extracted, 0)
    assert.equal(r.data.skipped, 1)
    assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'keep')

    // Same-name conflict: overwrite replaces the existing file.
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/', conflict: 'overwrite' })
    assert.equal(r.status, 200)
    assert.equal(r.data.extracted, 1)
    assert.equal(r.data.overwritten, 1)
    assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'second')

    // Extract into a new directory that does not exist yet.
    await fs.writeFile(path.join(root, 'sample.zip'), createZip([{ name: 'inner.txt', data: 'inner' }]))
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/sample', conflict: 'skip' })
    assert.equal(r.status, 200)
    assert.equal(r.data.dest, '/sample')
    assert.equal(await fs.readFile(path.join(root, 'sample', 'inner.txt'), 'utf8'), 'inner')

    // Nested destination is created recursively.
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/deep/nested', conflict: 'skip' })
    assert.equal(r.status, 200)
    assert.equal(await fs.readFile(path.join(root, 'deep', 'nested', 'inner.txt'), 'utf8'), 'inner')

    // tar.gz support.
    await fs.writeFile(path.join(root, 'bundle.tar.gz'), createTarGz([
      { name: 'pkg/', type: '5' },
      { name: 'pkg/file.txt', data: 'from tar' },
    ]))
    r = await call('POST', '/extract', { path: '/bundle.tar.gz', dest: '/tar-out', conflict: 'skip' })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(await fs.readFile(path.join(root, 'tar-out', 'pkg', 'file.txt'), 'utf8'), 'from tar')

    // Unsupported archive formats are rejected.
    await fs.writeFile(path.join(root, 'archive.rar'), 'rar')
    r = await call('POST', '/extract', { path: '/archive.rar', dest: '/', conflict: 'skip' })
    assert.equal(r.status, 415)

    // Invalid conflict mode and illegal destination.
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/', conflict: 'replace-all' })
    assert.equal(r.status, 400)
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/../', conflict: 'skip' })
    assert.equal(r.status, 400)

    // Write endpoint still requires the CSRF header.
    r = await call('POST', '/extract', { path: '/sample.zip', dest: '/', conflict: 'skip' }, { 'x-kexplorer-api': '' })
    assert.equal(r.status, 403)
  } finally {
    await harness.close()
  }
})
