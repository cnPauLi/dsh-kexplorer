import { test, expect } from '@playwright/test'
import { currentPaths, fileItem, openRoot } from './helpers'

test.describe('视图、排序与搜索', () => {
  test('三种视图容器类名正确切换', async ({ page }) => {
    await openRoot(page)
    const list = page.getByTestId('file-list')

    await expect(list).toHaveClass(/file-list-list/)

    for (const testId of ['view-list', 'view-icon', 'view-split']) {
      const glyph = await page
        .getByTestId(testId)
        .locator('i')
        .evaluate((element) => getComputedStyle(element, '::before').content)
      expect(glyph).not.toBe('none')
      expect(glyph).not.toBe('normal')
    }

    await page.getByTestId('view-icon').click()
    await expect(list).toHaveClass(/file-list-icon/)

    await page.getByTestId('view-split').click()
    await expect(list).toHaveClass(/file-list-split/)

    await page.getByTestId('view-list').click()
    await expect(list).toHaveClass(/file-list-list/)
  })

  test('切换视图后选中状态保留', async ({ page }) => {
    await openRoot(page)
    const hello = fileItem(page, '/hello.txt')

    await hello.click()
    await expect(hello).toHaveClass(/selected/)

    await page.getByTestId('view-icon').click()
    await expect(hello).toHaveClass(/selected/)

    await page.getByTestId('view-split').click()
    await expect(hello).toHaveClass(/selected/)

    await page.getByTestId('view-list').click()
    await expect(hello).toHaveClass(/selected/)
    await expect(page.getByText('已选 1 项')).toBeVisible()
  })

  test('按时间排序并切换升降序后条目顺序变化', async ({ page }) => {
    await openRoot(page)
    const byName = await currentPaths(page)

    await page.getByTestId('sort-select').selectOption('mtime')
    // 等待按时间排序的结果加载完成（与名称排序不同）
    await expect.poll(async () => (await currentPaths(page)).join(',')).not.toBe(byName.join(','))
    const byMtimeAsc = await currentPaths(page)

    await page.getByTestId('sort-order').click()
    await expect.poll(async () => (await currentPaths(page)).join(',')).not.toBe(byMtimeAsc.join(','))

    // 降序再次点击应回到与升序一致
    await page.getByTestId('sort-order').click()
    await expect.poll(async () => (await currentPaths(page)).join(',')).toBe(byMtimeAsc.join(','))
  })

  test('搜索框按关键字过滤列表', async ({ page }) => {
    await openRoot(page)
    const items = page.locator('[data-testid="file-item"]')
    const total = await items.count()
    expect(total).toBeGreaterThan(1)

    await page.getByTestId('search-input').fill('hello')
    await expect(items).toHaveCount(1)
    await expect(fileItem(page, '/hello.txt')).toBeVisible()
    await expect(page.getByText(`共 ${total} 项`)).toBeVisible()

    await page.getByTestId('search-input').fill('')
    await expect(items).toHaveCount(total)
  })
})
