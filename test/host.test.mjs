import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../host/index.js'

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
