import { test, expect, type Page } from '@playwright/test'
import { fileItem, openRoot } from './helpers'

async function borderWidths(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element)
    return [
      style.borderTopWidth,
      style.borderRightWidth,
      style.borderBottomWidth,
      style.borderLeftWidth
    ]
  })
}

test.describe('文件列表精简展示', () => {
  test('列表不显示大小和日期，文件与文件夹无边框且悬停块更紧凑', async ({ page }) => {
    await openRoot(page)

    await expect(page.locator('[data-testid="file-item"] .file-size')).toHaveCount(0)
    await expect(page.locator('[data-testid="file-item"] .file-mtime')).toHaveCount(0)
    const head = page.locator('.file-list-head')
    await expect(head).toContainText('名称')
    await expect(head).not.toContainText('大小')
    await expect(head).not.toContainText('修改时间')

    const listBox = await page.getByTestId('file-list').boundingBox()
    const fileBox = await fileItem(page, '/hello.txt').boundingBox()
    expect(listBox && fileBox).toBeTruthy()
    if (listBox && fileBox) {
      expect(fileBox.width).toBeLessThan(listBox.width - 4)
      expect(fileBox.height).toBeLessThanOrEqual(32)
    }

    for (const path of ['/hello.txt', '/docs']) {
      const item = fileItem(page, path)
      await item.hover()
      expect(await borderWidths(page, `[data-testid="file-item"][data-path="${path}"]`)).toEqual([
        '0px',
        '0px',
        '0px',
        '0px'
      ])
    }

    await page.getByTestId('view-icon').click()
    await fileItem(page, '/hello.txt').click()
    expect(await borderWidths(page, '[data-testid="file-item"].selected')).toEqual([
      '0px',
      '0px',
      '0px',
      '0px'
    ])

    await page.getByTestId('view-split').click()
    await fileItem(page, '/hello.txt').click()
    expect(await borderWidths(page, '[data-testid="file-item"].selected')).toEqual([
      '0px',
      '0px',
      '0px',
      '0px'
    ])
  })
})
