import { test, expect } from '@playwright/test'
import { clickBlank, openRoot } from './helpers'

test.describe('选择行为', () => {
  // macOS 上 Ctrl+单击会被 Chromium 当作右键，因此多选用平台原生修饰键（Cmd / Ctrl）
  const multiSelectModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

  test('单击选中、Ctrl 多选、Shift 连选、Ctrl+A 全选与空白清空', async ({ page }) => {
    await openRoot(page)
    const items = page.locator('[data-testid="file-item"]')
    const total = await items.count()
    expect(total).toBeGreaterThanOrEqual(4)

    // 单击选中 1 个
    await items.nth(0).click()
    await expect(items.nth(0)).toHaveClass(/selected/)
    await expect(page.getByText('已选 1 项')).toBeVisible()

    // 按住修饰键单击选中第 2 个
    await items.nth(1).click({ modifiers: [multiSelectModifier] })
    await expect(page.getByText('已选 2 项')).toBeVisible()
    await expect(items.nth(0)).toHaveClass(/selected/)
    await expect(items.nth(1)).toHaveClass(/selected/)

    // Shift 连选：从上次点击的第 2 个起扩展到第 4 个，共 3 项
    await items.nth(3).click({ modifiers: ['Shift'] })
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await expect(page.locator('[data-testid="file-item"].selected')).toHaveCount(3)
    await expect(items.nth(1)).toHaveClass(/selected/)
    await expect(items.nth(3)).toHaveClass(/selected/)

    // Ctrl+A 全选
    await page.keyboard.press('Control+a')
    await expect(page.getByText(`已选 ${total} 项`)).toBeVisible()
    await expect(page.locator('[data-testid="file-item"].selected')).toHaveCount(total)

    // 点击列表空白处清空选择
    await clickBlank(page)
    await expect(page.getByText('已选 0 项')).toBeVisible()
    await expect(page.locator('[data-testid="file-item"].selected')).toHaveCount(0)
  })
})
