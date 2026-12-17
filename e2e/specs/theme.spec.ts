import { test, expect, type Page } from '@playwright/test'
import { fileItem, openRoot, treeNode } from './helpers'

const THEME_KEY = 'kexplorer:theme'
const MODIFIED_CONTENT = 'theme switch must preserve this unsaved content\n'

const LIGHT_COLORS = {
  previewBackground: 'rgb(255, 255, 255)',
  previewForeground: 'rgb(36, 41, 47)',
  previewKeyword: 'rgb(207, 34, 46)',
  editorBackground: 'rgb(255, 255, 255)',
  editorForeground: 'rgb(36, 41, 47)',
  gutterBackground: 'rgb(246, 248, 250)',
  activeTabBackground: 'rgb(255, 255, 255)',
  editorTabsBorderWidth: '2px',
  previewCloseBackground: 'rgba(0, 0, 0, 0)',
  previewCloseBorderWidth: '0px',
  previewCloseColor: 'rgb(92, 102, 114)'
}

const DARK_COLORS = {
  previewBackground: 'rgb(40, 44, 52)',
  previewForeground: 'rgb(171, 178, 191)',
  previewKeyword: 'rgb(198, 120, 221)',
  editorBackground: 'rgb(40, 44, 52)',
  editorForeground: 'rgb(171, 178, 191)',
  gutterBackground: 'rgb(40, 44, 52)',
  activeTabBackground: 'rgb(40, 44, 52)',
  editorTabsBorderWidth: '1px',
  previewCloseBackground: 'rgba(0, 0, 0, 0)',
  previewCloseBorderWidth: '0px',
  previewCloseColor: 'rgb(200, 204, 210)'
}

function editorTab(page: Page, path: string) {
  return page.locator(`[data-testid="editor-tab"][data-path="${path}"]`)
}

function editorPanel(page: Page, path: string) {
  return page.locator(`[data-testid="editor-panel"][data-path="${path}"]`)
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
  await page.locator(`[data-testid="editor-tree-file"][data-path="${path}"]`).click()
  await expect(editorTab(page, path)).toHaveAttribute('aria-selected', 'true')
  await expect(editorPanel(page, path).locator('.cm-content')).toBeVisible()
}

async function openPreviewAndDirtyEditor(page: Page): Promise<void> {
  await openRoot(page)
  await page.locator('[data-module="editor"]').click()
  await openEditorFile(page, '/hello.txt')
  await openEditorFile(page, '/src/app.js')
  await editorTab(page, '/hello.txt').click()
  await editorPanel(page, '/hello.txt').locator('.cm-content').fill(MODIFIED_CONTENT)
  await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()

  await page.locator('[data-module="files"]').click()
  await treeNode(page, '/src').locator('.tree-label').click()
  await fileItem(page, '/src/app.js').dblclick()
  await expect(page.getByTestId('preview-pane')).toBeVisible()
  await expect(page.getByTestId('preview-code').locator('.hljs-keyword').first()).toBeVisible()

  await page.locator('[data-module="editor"]').click()
  await expect(page.getByTestId('code-workspace')).toBeVisible()
  await expect(page.getByTestId('preview-pane')).toBeVisible()
  await expect(editorTab(page, '/hello.txt')).toHaveAttribute('aria-selected', 'true')
}

async function computedThemeColors(page: Page): Promise<typeof LIGHT_COLORS> {
  const preview = page.getByTestId('preview-pane')
  const previewContent = preview.locator('.aui-content')
  const editor = editorPanel(page, '/hello.txt').locator('.cm-editor')
  const gutter = editor.locator('.cm-gutters').first()
  const activeTab = page.locator('.editor-tab-wrap.active')
  const tabs = page.locator('.editor-tabs')
  const previewClose = preview.getByTestId('preview-close')

  return {
    previewBackground: await previewContent.evaluate(
      element => getComputedStyle(element).backgroundColor
    ),
    previewForeground: await previewContent.evaluate(element => getComputedStyle(element).color),
    previewKeyword: await preview
      .locator('.hljs-keyword')
      .first()
      .evaluate(element => getComputedStyle(element).color),
    editorBackground: await editor.evaluate(element => getComputedStyle(element).backgroundColor),
    editorForeground: await editor.evaluate(element => getComputedStyle(element).color),
    gutterBackground: await gutter.evaluate(element => getComputedStyle(element).backgroundColor),
    activeTabBackground: await activeTab.evaluate(
      element => getComputedStyle(element).backgroundColor
    ),
    editorTabsBorderWidth: await tabs.evaluate(element => getComputedStyle(element).borderBottomWidth),
    previewCloseBackground: await previewClose.evaluate(
      element => getComputedStyle(element).backgroundColor
    ),
    previewCloseBorderWidth: await previewClose.evaluate(
      element => getComputedStyle(element).borderTopWidth
    ),
    previewCloseColor: await previewClose.evaluate(element => getComputedStyle(element).color)
  }
}

async function expectThemeStatePreserved(page: Page): Promise<void> {
  await expect(page.getByTestId('preview-pane')).toHaveCount(1)
  await expect(page.getByTestId('preview-pane')).toBeVisible()
  await expect(page.getByTestId('preview-header')).toContainText('app.js')
  await expect(page.getByTestId('preview-code')).toContainText('function greet(name)')
  await expect(page.getByTestId('editor-tab')).toHaveCount(2)
  await expect(editorTab(page, '/hello.txt')).toHaveAttribute('aria-selected', 'true')
  await expect(editorTab(page, '/src/app.js')).toBeVisible()
  await expect(editorTab(page, '/hello.txt').getByTestId('editor-tab-dirty')).toBeVisible()
  await expect(editorTab(page, '/src/app.js').getByTestId('editor-tab-dirty')).toHaveCount(0)
  await expect(editorPanel(page, '/hello.txt').locator('.cm-content')).toContainText(
    'theme switch must preserve this unsaved content'
  )
}

test.describe('弹窗与代码编辑器主题同步', () => {
  test('light → dark 同步改变真实颜色并保留弹窗、Tab、内容和脏状态', async ({ page }) => {
    await openPreviewAndDirtyEditor(page)
    await expect.poll(() => computedThemeColors(page)).toEqual(LIGHT_COLORS)

    await page.getByTestId('theme-toggle').click()
    await expect.poll(() => computedThemeColors(page)).toEqual(DARK_COLORS)
    await expectThemeStatePreserved(page)
  })

  test('auto 下系统亮暗变化即时同步两处实际颜色且不丢编辑状态', async ({ page }) => {
    await page.addInitScript(
      ({ key }) => localStorage.setItem(key, 'auto'),
      { key: THEME_KEY }
    )
    await page.emulateMedia({ colorScheme: 'light' })
    await openPreviewAndDirtyEditor(page)
    await expect.poll(() => computedThemeColors(page)).toEqual(LIGHT_COLORS)

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => computedThemeColors(page)).toEqual(DARK_COLORS)
    await expectThemeStatePreserved(page)

    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => computedThemeColors(page)).toEqual(LIGHT_COLORS)
    await expectThemeStatePreserved(page)
  })
})
