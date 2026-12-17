import {
  test,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Page
} from '@playwright/test'
import { chmod, deletePaths, openRoot } from './helpers'

const HELLO_CONTENT = `hello kexplorer
这是第二行纯文本内容
third line for plain text preview
`

function editorTab(page: Page, path: string) {
  return page.locator(`[data-testid="editor-tab"][data-path="${path}"]`)
}

function editorTreeFile(page: Page, path: string) {
  return page.locator(`[data-testid="editor-tree-file"][data-path="${path}"]`)
}

function editorPanel(page: Page, path: string) {
  return page.locator(`[data-testid="editor-panel"][data-path="${path}"]`)
}

async function openEditorModule(page: Page): Promise<void> {
  await openRoot(page)
  await page.locator('[data-module="editor"]').click()
  await expect(page.getByTestId('editor-file-tree')).toBeVisible()
  await expect(page.getByTestId('code-workspace')).toBeVisible()
}

async function openEditorFile(page: Page, path: string): Promise<void> {
  const segments = path.split('/').filter(Boolean)
  let directoryPath = ''
  for (const segment of segments.slice(0, -1)) {
    directoryPath += `/${segment}`
    const directory = page.locator(
      `[data-testid="editor-tree-directory"][data-path="${directoryPath}"]`
    )
    await expect(directory).toBeVisible()
    if ((await directory.getAttribute('aria-expanded')) === 'false') {
      await directory.click()
    }
    await expect(directory).toHaveAttribute('aria-expanded', 'true')
  }
  await editorTreeFile(page, path).click()
  await expect(editorTab(page, path)).toHaveAttribute('aria-selected', 'true')
  await expect(editorPanel(page, path)).toBeVisible()
  await expect(editorPanel(page, path).locator('.cm-content')).toBeVisible()
}

async function expectSavedFile(
  page: Page,
  request: APIRequestContext,
  path: string,
  content: string,
  response: APIResponse,
  previousMtime: number
): Promise<void> {
  expect(response.status()).toBe(200)
  const saved = (await response.json()) as { path: string; size: number; mtime: number }
  expect(saved.path).toBe(path)
  expect(saved.size).toBe(Buffer.byteLength(content))
  expect(saved.mtime).toBeGreaterThanOrEqual(previousMtime)

  await expect(editorTab(page, path).getByTestId('editor-tab-dirty')).toHaveCount(0)
  const meta = page.getByTestId('editor-file-meta')
  await expect(meta).toHaveAttribute('data-size', String(saved.size))
  await expect(meta).toHaveAttribute('data-mtime', String(saved.mtime))
  await expect(page.locator('.code-workspace-status')).toContainText('已保存')

  const readBack = await request.get(`/api/file?path=${encodeURIComponent(path)}`)
  expect(readBack.status()).toBe(200)
  const disk = (await readBack.json()) as { content: string; size: number; mtime: number }
  expect(disk.content).toBe(content)
  expect(disk.size).toBe(saved.size)
  expect(disk.mtime).toBe(saved.mtime)
}

test.describe('代码编辑工作区', () => {
  test('Tab 右键菜单支持关闭左侧、右侧、当前和所有', async ({ page }) => {
    await openEditorModule(page)
    await openEditorFile(page, '/src/app.js')
    await openEditorFile(page, '/hello.txt')
    await openEditorFile(page, '/src/style.css')

    const menu = page.getByTestId('tab-context-menu')
    await editorTab(page, '/hello.txt').click({ button: 'right' })
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('tab-menu-close-left')).toBeEnabled()
    await expect(page.getByTestId('tab-menu-close-right')).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    // 关闭右侧 Tab 的左侧：只剩被右键的 Tab
    await editorTab(page, '/src/style.css').click({ button: 'right' })
    await page.getByTestId('tab-menu-close-left').click()
    await expect(page.getByTestId('editor-tab')).toHaveCount(1)
    await expect(editorTab(page, '/src/style.css')).toBeVisible()

    await openEditorFile(page, '/src/app.js')
    await openEditorFile(page, '/hello.txt')
    // 关闭左侧 Tab 的右侧：hello.txt 被关闭
    await editorTab(page, '/src/app.js').click({ button: 'right' })
    await page.getByTestId('tab-menu-close-right').click()
    await expect(page.getByTestId('editor-tab')).toHaveCount(2)
    await expect(editorTab(page, '/hello.txt')).toHaveCount(0)

    // 关闭当前
    await editorTab(page, '/src/style.css').click({ button: 'right' })
    await page.getByTestId('tab-menu-close-current').click()
    await expect(page.getByTestId('editor-tab')).toHaveCount(1)
    await expect(editorTab(page, '/src/app.js')).toBeVisible()

    // 关闭所有
    await editorTab(page, '/src/app.js').click({ button: 'right' })
    await page.getByTestId('tab-menu-close-all').click()
    await expect(page.getByTestId('editor-tab')).toHaveCount(0)
    await expect(page.getByTestId('editor-empty')).toBeVisible()
  })

  test('文件树懒加载展开，打开路径去重并支持多 Tab 切换', async ({ page }) => {
    await openEditorModule(page)
    const tabs = page.getByTestId('editor-tab')
    await expect(tabs).toHaveCount(0)

    const srcDirectory = page.locator(
      '[data-testid="editor-tree-directory"][data-path="/src"]'
    )
    await expect(srcDirectory).toHaveAttribute('aria-expanded', 'false')
    await srcDirectory.click()
    await expect(srcDirectory).toHaveAttribute('aria-expanded', 'true')
    await expect(editorTreeFile(page, '/src/app.js')).toBeVisible()
    await expect(editorTreeFile(page, '/src/style.css')).toBeVisible()
    await expect(tabs).toHaveCount(0)

    await openEditorFile(page, '/src/app.js')
    await expect(editorPanel(page, '/src/app.js').locator('.cm-content')).toContainText(
      'const answer = 42'
    )
    await openEditorFile(page, '/hello.txt')
    await openEditorFile(page, '/src/style.css')
    await expect(tabs).toHaveCount(3)
    expect(await tabs.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-path')))).toEqual([
      '/src/app.js',
      '/hello.txt',
      '/src/style.css'
    ])

    await openEditorFile(page, '/src/app.js')
    await expect(tabs).toHaveCount(3)
    await expect(editorPanel(page, '/src/app.js')).toBeVisible()
    await expect(editorPanel(page, '/hello.txt')).toBeHidden()
    await expect(editorPanel(page, '/src/style.css')).toBeHidden()

    await editorTab(page, '/hello.txt').click()
    await expect(editorTab(page, '/hello.txt')).toHaveAttribute('aria-selected', 'true')
    await expect(editorPanel(page, '/hello.txt').locator('.cm-content')).toContainText(
      'hello kexplorer'
    )
    await editorTab(page, '/src/style.css').click()
    await expect(editorPanel(page, '/src/style.css').locator('.cm-content')).toContainText(
      ':kexplorer-e2e-root'
    )
  })

  test('编辑显示脏圆点，恢复基线清除，切换 Tab 和模块保留各自状态', async ({ page }) => {
    await openEditorModule(page)
    await openEditorFile(page, '/hello.txt')
    await openEditorFile(page, '/src/app.js')
    await editorTab(page, '/hello.txt').click()

    const helloContent = editorPanel(page, '/hello.txt').locator('.cm-content')
    const modified = `${HELLO_CONTENT}unsaved editor state\n`
    await helloContent.fill(modified)
    await expect(helloContent).toContainText('unsaved editor state')
    await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()
    await expect(editorTab(page, '/src/app.js').getByTestId('editor-tab-dirty')).toHaveCount(0)
    await expect(page.locator('.code-workspace-status')).toContainText('有未保存的修改')

    await editorTab(page, '/src/app.js').click()
    await expect(editorPanel(page, '/src/app.js').locator('.cm-content')).toContainText(
      'const answer = 42'
    )
    await editorTab(page, '/hello.txt').click()
    await expect(helloContent).toContainText('unsaved editor state')

    await helloContent.fill(HELLO_CONTENT)
    await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toHaveCount(0)
    await helloContent.fill(modified)
    await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()

    await page.locator('[data-module="files"]').click()
    await expect(page.getByTestId('file-list')).toBeVisible()
    await expect(page.getByTestId('code-workspace')).toBeHidden()
    await page.locator('[data-module="editor"]').click()
    await expect(page.getByTestId('editor-tab')).toHaveCount(2)
    await expect(editorTab(page, '/hello.txt')).toHaveAttribute('aria-selected', 'true')
    await expect(helloContent).toContainText('unsaved editor state')
    await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()
    await expect(editorTab(page, '/src/app.js').getByTestId('editor-tab-dirty')).toHaveCount(0)
  })

  test('脏 Tab 关闭需确认，取消保留内容，确认关闭；干净 Tab 直接关闭', async ({ page }) => {
    await openEditorModule(page)
    await openEditorFile(page, '/hello.txt')
    const content = editorPanel(page, '/hello.txt').locator('.cm-content')
    await content.fill('discard or keep this unsaved content\n')
    await expect(content).toContainText('discard or keep this unsaved content')

    await page.locator('[data-testid="editor-tab-close"][data-path="/hello.txt"]').click()
    const confirmation = page.getByTestId('dialog-confirm')
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toHaveAttribute('aria-label', '关闭未保存文件')
    await expect(confirmation).toContainText('hello.txt 有未保存的修改')

    await page.getByTestId('confirm-cancel').click()
    await expect(confirmation).toHaveCount(0)
    await expect(editorTab(page, '/hello.txt')).toBeVisible()
    await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()
    await expect(content).toContainText('discard or keep this unsaved content')

    await page.locator('[data-testid="editor-tab-close"][data-path="/hello.txt"]').click()
    await page.getByTestId('confirm-ok').click()
    await expect(confirmation).toHaveCount(0)
    await expect(editorTab(page, '/hello.txt')).toHaveCount(0)
    await expect(page.getByTestId('editor-empty')).toBeVisible()

    await openEditorFile(page, '/src/app.js')
    await page.locator('[data-testid="editor-tab-close"][data-path="/src/app.js"]').click()
    await expect(confirmation).toHaveCount(0)
    await expect(editorTab(page, '/src/app.js')).toHaveCount(0)
    await expect(page.getByTestId('editor-empty')).toBeVisible()
  })
})

test.describe('代码编辑保存', () => {
  const initialContent = 'save fixture baseline\n'
  const fixtures = [
    '/e2e-editor-button.txt',
    '/e2e-editor-shortcut.txt',
    '/e2e-editor-readonly.txt'
  ]

  test.beforeEach(async ({ request }) => {
    for (const path of fixtures) {
      const created = await request.post('/api/mkfile', { data: { path } })
      if (!created.ok()) throw new Error(`创建保存 fixture 失败: ${path} ${await created.text()}`)
      const initialized = await request.put('/api/file', {
        data: { path, content: initialContent }
      })
      if (!initialized.ok()) {
        throw new Error(`初始化保存 fixture 失败: ${path} ${await initialized.text()}`)
      }
    }
  })

  test.afterEach(async ({ request }) => {
    for (const path of fixtures) {
      try {
        await chmod(request, path, '0644')
      } catch {
        // beforeEach 失败时文件可能尚未创建，统一交给删除接口清理。
      }
    }
    await deletePaths(request, fixtures)
  })

  test('按钮保存后 API 可读回，并以响应更新 size/mtime', async ({ page, request }) => {
    const path = '/e2e-editor-button.txt'
    const nextContent = 'button save 成功\n第二行内容\n'
    await openEditorModule(page)
    await openEditorFile(page, path)
    const previousMtime = Number(
      await page.getByTestId('editor-file-meta').getAttribute('data-mtime')
    )
    await editorPanel(page, path).locator('.cm-content').fill(nextContent)
    await expect(editorTab(page, path).getByTestId('editor-tab-dirty')).toBeVisible()

    const responsePromise = page.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/file' &&
        response.request().method() === 'PUT'
    )
    await page.getByTestId('editor-save').click()
    await expectSavedFile(page, request, path, nextContent, await responsePromise, previousMtime)
  })

  test('Ctrl/Cmd+S 保存当前文件并清除脏标记', async ({ page, request }) => {
    const path = '/e2e-editor-shortcut.txt'
    const nextContent = 'shortcut save: Ctrl/Cmd+S\n快捷键保存成功\n'
    await openEditorModule(page)
    await openEditorFile(page, path)
    const previousMtime = Number(
      await page.getByTestId('editor-file-meta').getAttribute('data-mtime')
    )
    const content = editorPanel(page, path).locator('.cm-content')
    await content.fill(nextContent)
    await expect(editorTab(page, path).getByTestId('editor-tab-dirty')).toBeVisible()

    const responsePromise = page.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/file' &&
        response.request().method() === 'PUT'
    )
    await content.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
    await expectSavedFile(page, request, path, nextContent, await responsePromise, previousMtime)
  })

  test('只读文件保存失败保留编辑内容和脏圆点，磁盘内容不变', async ({ page, request }) => {
    const path = '/e2e-editor-readonly.txt'
    const nextContent = '保存失败后绝不能丢失这段内容\n'
    await openEditorModule(page)
    await openEditorFile(page, path)
    const content = editorPanel(page, path).locator('.cm-content')
    await content.fill(nextContent)
    await chmod(request, path, '0444')

    const responsePromise = page.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/file' &&
        response.request().method() === 'PUT'
    )
    await page.getByTestId('editor-save').click()
    const response = await responsePromise
    expect(response.status()).toBe(403)

    await expect(page.getByTestId('editor-save-error')).toBeVisible()
    await expect(page.getByTestId('editor-save-error')).toContainText('保存失败')
    await expect(content).toContainText('保存失败后绝不能丢失这段内容')
    await expect(editorTab(page, path).getByTestId('editor-tab-dirty')).toBeVisible()
    await expect(page.locator('.code-workspace-status')).toContainText('有未保存的修改')

    const readBack = await request.get(`/api/file?path=${encodeURIComponent(path)}`)
    expect(readBack.status()).toBe(200)
    const disk = (await readBack.json()) as { content: string }
    expect(disk.content).toBe(initialContent)
  })
})
