import { test, expect } from '@playwright/test'
import { clickBlank, fileItem, openRoot } from './helpers'

test.describe('右键菜单', () => {
  test('右键目录不出现下载项', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/empty-folder').click({ button: 'right' })
    const menu = page.getByTestId('context-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('menu-open')).toBeVisible()
    await expect(page.getByTestId('menu-download')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  test('右键文件出现下载项，Esc 可关闭', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/hello.txt').click({ button: 'right' })
    const menu = page.getByTestId('context-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('menu-download')).toBeVisible()
    await expect(page.getByTestId('menu-rename')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })

  test('右键文件选择编辑后进入编辑模式并展开文件树定位该文件', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/src').dblclick()
    await expect(fileItem(page, '/src/app.js')).toBeVisible()
    await fileItem(page, '/src/app.js').click({ button: 'right' })
    await expect(page.getByTestId('menu-edit')).toBeVisible()
    await page.getByTestId('menu-edit').click()

    await expect(page.getByTestId('code-workspace')).toBeVisible()
    const tab = page.locator('[data-testid="editor-tab"][data-path="/src/app.js"]')
    await expect(tab).toBeVisible()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(
      page.locator('[data-testid="editor-panel"][data-path="/src/app.js"]').locator('.cm-content')
    ).toContainText('const answer = 42')

    const srcDirectory = page.locator(
      '[data-testid="editor-tree-directory"][data-path="/src"]'
    )
    await expect(srcDirectory).toHaveAttribute('aria-expanded', 'true')
    await expect(
      page.locator('[data-testid="editor-tree-file"][data-path="/src/app.js"]')
    ).toHaveClass(/active/)
  })

  test('右键空白处出现新建菜单', async ({ page }) => {
    await openRoot(page)

    await clickBlank(page, 'right')
    const menu = page.getByTestId('context-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('menu-new-folder')).toBeVisible()
    await expect(page.getByTestId('menu-new-file')).toBeVisible()
    await expect(page.getByTestId('menu-download')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })
})
