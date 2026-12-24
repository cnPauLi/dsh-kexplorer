import { test, expect, type Page } from '@playwright/test'
import { clickBlank, currentPaths, fileItem, openRoot } from './helpers'

const multiSelectModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

async function openGallery(page: Page): Promise<void> {
  await page.goto(`/?path=${encodeURIComponent('/gallery')}`)
  await expect(fileItem(page, '/gallery/a.png')).toBeVisible()
}

/** 从列表底部空白处开始拖动到指定视口坐标，松开鼠标 */
async function marqueeTo(
  page: Page,
  endX: number,
  endY: number,
  options: { modifiers?: string[]; hold?: boolean } = {}
): Promise<void> {
  const list = page.getByTestId('file-list')
  const box = await list.boundingBox()
  if (!box) throw new Error('file-list 不可见')
  const startX = box.x + 8
  const startY = box.y + box.height - 8
  for (const mod of options.modifiers ?? []) await page.keyboard.down(mod)
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 12 })
  if (!options.hold) {
    await page.mouse.up()
    for (const mod of options.modifiers ?? []) await page.keyboard.up(mod)
  }
}

test.describe('选择行为', () => {
  // macOS 上 Ctrl+单击会被 Chromium 当作右键，因此多选用平台原生修饰键（Cmd / Ctrl）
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

  test('连续 Shift 点击以首次点击为锚点，Ctrl+Shift 追加范围', async ({ page }) => {
    await openRoot(page)
    const items = page.locator('[data-testid="file-item"]')

    await items.nth(0).click()
    await items.nth(3).click({ modifiers: ['Shift'] })
    await expect(page.getByText('已选 4 项')).toBeVisible()

    // 再次 Shift 点击应围绕最初锚点收缩范围，而不是围绕第 4 项
    await items.nth(1).click({ modifiers: ['Shift'] })
    await expect(page.getByText('已选 2 项')).toBeVisible()
    await expect(items.nth(0)).toHaveClass(/selected/)
    await expect(items.nth(1)).toHaveClass(/selected/)
    await expect(items.nth(2)).not.toHaveClass(/selected/)

    // Ctrl+Shift 在现有选择上追加范围（锚点仍为第 1 项）
    await items.nth(2).click({ modifiers: [multiSelectModifier, 'Shift'] })
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await expect(items.nth(2)).toHaveClass(/selected/)
  })

  test('键盘导航：方向键、Shift/Ctrl 扩展、Home/End 与空格', async ({ page }) => {
    await openRoot(page)
    const items = page.locator('[data-testid="file-item"]')
    const paths = await currentPaths(page)

    await items.nth(0).click()
    await expect(items.nth(0)).toBeFocused()

    await page.keyboard.press('ArrowDown')
    await expect(items.nth(1)).toBeFocused()
    await expect(items.nth(1)).toHaveClass(/selected/)
    await expect(page.getByText('已选 1 项')).toBeVisible()

    // Shift+方向键从锚点扩展
    await page.keyboard.press('Shift+ArrowDown')
    await expect(page.getByText('已选 2 项')).toBeVisible()
    await expect(items.nth(1)).toHaveClass(/selected/)
    await expect(items.nth(2)).toHaveClass(/selected/)

    // Ctrl+方向键只移动焦点，不改变选中
    await page.keyboard.press(`${multiSelectModifier}+ArrowDown`)
    await expect(items.nth(3)).toBeFocused()
    await expect(page.getByText('已选 2 项')).toBeVisible()
    await expect(items.nth(3)).not.toHaveClass(/selected/)

    // 空格切换当前焦点项
    await page.keyboard.press('Space')
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await expect(items.nth(3)).toHaveClass(/selected/)

    // End / Home 选中首尾项
    await page.keyboard.press('End')
    await expect(items.nth(paths.length - 1)).toBeFocused()
    await expect(items.nth(paths.length - 1)).toHaveClass(/selected/)
    await expect(page.getByText('已选 1 项')).toBeVisible()

    await page.keyboard.press('Home')
    await expect(items.nth(0)).toBeFocused()
    await expect(items.nth(0)).toHaveClass(/selected/)

    // Shift+End 从当前锚点扩展到最后一项
    await page.keyboard.press('Shift+End')
    await expect(page.getByText(`已选 ${paths.length} 项`)).toBeVisible()
  })

  test('图标/分栏视图方向键按列移动', async ({ page }) => {
    await openRoot(page)
    await page.getByTestId('view-split').click()
    const items = page.locator('[data-testid="file-item"]')
    const columns = await items.evaluateAll((nodes) => {
      const firstTop = nodes[0].getBoundingClientRect().top
      return nodes.filter(
        (node) => Math.abs(node.getBoundingClientRect().top - firstTop) < 2
      ).length
    })
    expect(columns).toBeGreaterThan(1)
    const total = await items.count()
    expect(total).toBeGreaterThan(columns)

    await items.nth(0).click()
    await page.keyboard.press('ArrowRight')
    await expect(items.nth(1)).toHaveClass(/selected/)

    await items.nth(0).click()
    await page.keyboard.press('ArrowDown')
    await expect(items.nth(columns)).toBeFocused()
    await expect(items.nth(columns)).toHaveClass(/selected/)
  })

  test('空白处拖拽框选（反向拖动）并在松开后保留选中', async ({ page }) => {
    await openGallery(page)
    const list = page.getByTestId('file-list')
    const box = await list.boundingBox()
    if (!box) throw new Error('file-list 不可见')
    const items = page.locator('[data-testid="file-item"]')
    const first = await items.nth(0).boundingBox()
    if (!first) throw new Error('条目不可见')

    await marqueeTo(page, first.x + 50, first.y + first.height / 2, { hold: true })
    await expect(page.getByTestId('selection-marquee')).toBeVisible()
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await page.mouse.up()

    // 框选结束后随后的 click 不应清空选择
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await expect(page.locator('[data-testid="file-item"].selected')).toHaveCount(3)
  })

  test('Ctrl 框选在已有选择上追加', async ({ page }) => {
    await openGallery(page)
    const items = page.locator('[data-testid="file-item"]')
    await items.nth(0).click()
    await expect(page.getByText('已选 1 项')).toBeVisible()

    const last = await items.nth(2).boundingBox()
    if (!last) throw new Error('条目不可见')
    await marqueeTo(page, last.x + 50, last.y + last.height / 2, {
      modifiers: [multiSelectModifier]
    })

    await expect(page.getByText('已选 2 项')).toBeVisible()
    await expect(items.nth(0)).toHaveClass(/selected/)
    await expect(items.nth(2)).toHaveClass(/selected/)
    await expect(items.nth(1)).not.toHaveClass(/selected/)
  })

  test('Esc 取消框选并恢复框选前的选择', async ({ page }) => {
    await openGallery(page)
    const items = page.locator('[data-testid="file-item"]')
    await items.nth(0).click()
    await expect(page.getByText('已选 1 项')).toBeVisible()

    const first = await items.nth(0).boundingBox()
    if (!first) throw new Error('条目不可见')
    await marqueeTo(page, first.x + 50, first.y + first.height / 2, { hold: true })
    await expect(page.getByText('已选 3 项')).toBeVisible()
    await expect(page.getByTestId('selection-marquee')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('selection-marquee')).toBeHidden()
    await expect(page.getByText('已选 1 项')).toBeVisible()
    await page.mouse.up()

    await expect(page.getByText('已选 1 项')).toBeVisible()
    await expect(items.nth(0)).toHaveClass(/selected/)
    await expect(items.nth(1)).not.toHaveClass(/selected/)
  })

  test('详情、图标、分栏三种视图均可框选', async ({ page }) => {
    for (const view of ['view-list', 'view-icon', 'view-split']) {
      await openGallery(page)
      if (view !== 'view-list') await page.getByTestId(view).click()
      const list = page.getByTestId('file-list')
      const box = await list.boundingBox()
      if (!box) throw new Error('file-list 不可见')
      const items = page.locator('[data-testid="file-item"]')
      const rects = await items.evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return { left: rect.left, right: rect.right, top: rect.top }
        })
      )
      const maxRight = Math.max(...rects.map((rect) => rect.right))
      const minTop = Math.min(...rects.map((rect) => rect.top))
      await marqueeTo(page, maxRight - 4, minTop + 4)
      await expect(page.getByText('已选 3 项')).toBeVisible()
      await expect(page.locator('[data-testid="file-item"].selected')).toHaveCount(3)
    }
  })
})
