import { test, expect, type Locator, type Page } from '@playwright/test'
import { fileItem, openRoot, treeNode } from './helpers'

const previews = (page: Page) => page.getByTestId('preview-pane')

async function paneWidth(pane: Locator): Promise<number> {
  const box = await pane.boundingBox()
  return box?.width ?? 0
}

test.describe('文件预览弹窗', () => {
  test('代码文件弹窗：结构、标题与语法高亮', async ({ page }) => {
    await openRoot(page)
    await treeNode(page, '/src').locator('.tree-label').click()
    await expect(fileItem(page, '/src/app.js')).toBeVisible()

    await fileItem(page, '/src/app.js').dblclick()

    const pane = previews(page)
    await expect(pane).toBeVisible()
    await expect(pane).toHaveClass(/artDialog/)
    await expect(pane).toHaveClass(/dialog-file-panel/)

    const header = page.getByTestId('preview-header')
    await expect(header).toContainText('app.js')
    await expect(header.locator('.aui-title')).toBeVisible()
    await expect(header.locator('.picture .kexplorer-file-icon')).toBeVisible()
    await expect(pane.locator('.aui-content')).toBeVisible()

    const code = page.getByTestId('preview-code')
    await expect(code).toBeVisible()
    await expect(code.locator('code.hljs')).toBeVisible()
    await expect.poll(() => code.locator('[class^="hljs-"]').count()).toBeGreaterThan(0)

    await page.getByTestId('preview-close').click()
    await expect(previews(page)).toHaveCount(0)
  })

  test('点击关闭按钮关闭弹窗', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').dblclick()

    await expect(previews(page)).toHaveCount(1)
    await expect(page.getByTestId('preview-code')).toContainText('hello kexplorer')

    await page.getByTestId('preview-close').click()
    await expect(previews(page)).toHaveCount(0)
  })

  test('按 Escape 关闭弹窗', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').dblclick()

    await expect(previews(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(previews(page)).toHaveCount(0)
  })

  test('最大化后宽度显著变大，再次点击还原', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').dblclick()

    const pane = previews(page)
    await expect(pane).toBeVisible()
    await expect.poll(() => paneWidth(pane)).toBeLessThan(900)

    await page.getByTestId('preview-max').click()
    await expect.poll(() => paneWidth(pane)).toBeGreaterThan(1200)

    await page.getByTestId('preview-max').click()
    await expect.poll(() => paneWidth(pane)).toBeLessThan(900)
  })

  test('拖动标题栏改变弹窗位置', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').dblclick()

    const pane = previews(page)
    await expect(pane).toBeVisible()
    const before = await pane.boundingBox()
    expect(before).not.toBeNull()

    const startX = before!.x + before!.width / 2
    const startY = before!.y + 22
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + 120, startY + 40, { steps: 12 })
    await page.mouse.up()

    await expect
      .poll(async () => {
        const after = await pane.boundingBox()
        return after ? after.x - before!.x : 0
      })
      .toBeGreaterThan(60)
  })

  test('多个弹窗层叠偏移，Esc 仅关闭最上层', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').dblclick()
    await expect(previews(page)).toHaveCount(1)

    // 第二次点击落在条目左上角，避开居中的弹窗遮挡
    await fileItem(page, '/blob.bin').dblclick({ position: { x: 24, y: 12 } })
    await expect(previews(page)).toHaveCount(2)
    await expect(previews(page).nth(0).getByTestId('preview-header')).toContainText('hello.txt')
    await expect(previews(page).nth(1).getByTestId('preview-header')).toContainText('blob.bin')

    const first = await previews(page).nth(0).boundingBox()
    const second = await previews(page).nth(1).boundingBox()
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()

    const dx = second!.x - first!.x
    const dy = second!.y - first!.y
    expect(dx).toBeGreaterThanOrEqual(8)
    expect(dx).toBeLessThanOrEqual(14)
    expect(dy).toBeGreaterThanOrEqual(8)
    expect(dy).toBeLessThanOrEqual(14)

    await page.keyboard.press('Escape')
    await expect(previews(page)).toHaveCount(1)
    await expect(previews(page).nth(0).getByTestId('preview-header')).toContainText('hello.txt')
  })

  test('超大文件显示文件过大提示', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/big.log').dblclick()

    await expect(previews(page)).toBeVisible()
    const tooLarge = page.getByTestId('preview-too-large')
    await expect(tooLarge).toBeVisible()
    await expect(tooLarge).toContainText('文件过大')
  })

  test('二进制文件显示不支持预览', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/blob.bin').dblclick()

    await expect(previews(page)).toBeVisible()
    await expect(page.getByTestId('preview-unsupported')).toBeVisible()
  })

  test('无扩展名与未知扩展名的文本文件按文本预览', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/README').dblclick()
    await expect(previews(page)).toHaveCount(1)
    await expect(page.getByTestId('preview-code')).toContainText('无扩展名文件应按文本打开')
    await page.getByTestId('preview-close').click()

    await fileItem(page, '/config.unknown').dblclick()
    await expect(previews(page)).toHaveCount(1)
    await expect(page.getByTestId('preview-code')).toContainText('未知后缀文件应按文本打开')
    await expect(page.getByTestId('preview-unsupported')).toHaveCount(0)
  })
})

test.describe('图片灯箱（PhotoSwipe）', () => {
  test('打开灯箱、计数与标题正确，左右切换并 Esc 清理', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/gallery').dblclick()
    await expect(fileItem(page, '/gallery/a.png')).toBeVisible()

    await fileItem(page, '/gallery/a.png').dblclick()

    const lightbox = page.locator('.pswp.pswp--open')
    await expect(lightbox).toBeVisible()
    await expect(page.locator('.pswp__counter')).toContainText('1 / 3')
    await expect(
      page.locator('.pswp__caption__center').filter({ hasText: 'a.png' }).first()
    ).toBeVisible()

    await page.locator('.pswp__button--arrow--right').click()
    await expect(page.locator('.pswp__counter')).toContainText('2 / 3')

    // 等待初始缩放动画结束（此时 PhotoSwipe 才绑定 document 键盘事件）
    await expect(page.locator('.pswp.pswp--animated-in')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.pswp_content')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('')
  })

  test('图片走灯箱、文本走弹窗，互不干扰', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/photo2.png').dblclick()
    await expect(page.locator('.pswp.pswp--open')).toBeVisible()
    await expect(previews(page)).toHaveCount(0)

    await expect(page.locator('.pswp.pswp--animated-in')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.pswp_content')).toHaveCount(0)

    await fileItem(page, '/hello.txt').dblclick()
    await expect(previews(page)).toBeVisible()
    await expect(page.locator('.pswp_content')).toHaveCount(0)
  })
})
