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
