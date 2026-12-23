import { test, expect, type Locator, type Page } from '@playwright/test'
import { openRoot } from './helpers'

/** 与 playwright.config.ts 中的 viewport 保持一致 */
const VIEWPORT = { width: 1440, height: 900 }
const THEME_KEY = 'kexplorer:theme'
const ACTIVITY_BAR_WIDTH = 48
const SIDEBAR_WIDTH = 160
const LIGHT_BORDER_COLOR = 'rgba(100, 116, 139, 0.24)'
const DARK_BORDER_COLOR = 'rgba(148, 163, 184, 0.22)'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

async function rect(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('元素没有可视区域')
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height)
  }
}

function cssValue(locator: Locator, prop: string): Promise<string> {
  return locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop)
}

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

function parseColor(value: string): Rgba {
  const match = value.match(/rgba?\(([^)]+)\)/)
  if (!match) throw new Error(`无法解析颜色: ${value}`)
  const parts = match[1].split(',').map((item) => Number(item.trim()))
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
}

/** 感知亮度（0-255），用于区分深浅背景 */
function brightness(color: Rgba): number {
  return (color.r * 299 + color.g * 587 + color.b * 114) / 1000
}

async function backgroundColor(locator: Locator): Promise<Rgba> {
  return parseColor(await cssValue(locator, 'background-color'))
}

async function expectSidebarWidth(page: Page, width: number): Promise<void> {
  await expect.poll(async () => (await rect(page.locator('.kexplorer-sidebar'))).width).toBe(width)
}

async function dragSidebar(page: Page, deltaX: number): Promise<void> {
  const resizer = page.getByTestId('sidebar-resizer')
  const box = await resizer.boundingBox()
  if (!box) throw new Error('侧栏拖动柄没有可视区域')
  const startX = box.x + box.width / 2
  const startY = box.y + Math.min(box.height / 2, 200)
  const targetX = Math.max(1, Math.min(VIEWPORT.width - 1, startX + deltaX))
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(targetX, startY, { steps: 12 })
  await page.mouse.up()
}

function flexGap(locator: Locator): Promise<{ row: number; column: number }> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el)
    const normal = (value: string) => (value === 'normal' ? 0 : parseFloat(value) || 0)
    return { row: normal(style.rowGap), column: normal(style.columnGap) }
  })
}

function themeState(page: Page): Promise<{ theme: string | undefined; stored: string | null }> {
  return page.evaluate((key) => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem(key)
  }), THEME_KEY)
}

async function gotoWithTheme(page: Page, mode: 'light' | 'dark' | 'auto'): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value)
      } catch {
        // 忽略无法访问 localStorage 的情况
      }
    },
    { key: THEME_KEY, value: mode }
  )
}

test.describe('外壳布局', () => {
  test('三段式结构：无旧头部，框架尺寸等于视口且无外边距与间距', async ({ page }) => {
    await openRoot(page)

    await expect(page.locator('.kexplorer-header')).toHaveCount(0)

    const frame = page.locator('.frame-main-explorer')
    await expect(frame).toBeVisible()

    const viewport = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight
    }))
    expect(viewport).toEqual(VIEWPORT)

    await expect.poll(async () => (await rect(frame)).width).toBe(VIEWPORT.width)
    const frameRect = await rect(frame)
    expect(frameRect.height).toBe(VIEWPORT.height)

    expect(await cssValue(frame, 'margin')).toBe('0px')
    expect(await flexGap(frame)).toEqual({ row: 0, column: 0 })
    expect(await cssValue(frame, 'box-sizing')).toBe('border-box')
  })

  test('活动栏依次为文件管理和代码编辑，默认激活 files', async ({ page }) => {
    await openRoot(page)

    const bar = page.locator('.kexplorer-activity-bar')
    await expect(bar).toBeVisible()

    await expect.poll(async () => (await rect(bar)).width).toBe(ACTIVITY_BAR_WIDTH)
    const barRect = await rect(bar)
    expect(barRect.x).toBe(0)
    expect(barRect.height).toBe(VIEWPORT.height)

    const items = bar.getByTestId('activity-item')
    await expect(items).toHaveCount(2)
    expect(
      await items.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-module')))
    ).toEqual(['files', 'editor'])

    const fileButton = bar.locator('[data-module="files"]')
    const editorButton = bar.locator('[data-module="editor"]')
    await expect(fileButton).toHaveAttribute('aria-pressed', 'true')
    await expect(fileButton).toHaveAttribute('title', '文件管理')
    await expect(fileButton.locator('.activity-label')).toHaveText('文件管理')
    await expect(editorButton).toHaveAttribute('aria-pressed', 'false')
    await expect(editorButton).toHaveAttribute('title', '代码编辑')
    await expect(editorButton.locator('.activity-label')).toHaveText('代码编辑')
    await expect(page.getByTestId('file-list')).toBeVisible()
    await expect(page.getByTestId('code-workspace')).toBeHidden()
  })

  test('侧栏默认宽 160（向左拖到底）且与主区紧邻，活动栏与侧栏分隔线统一', async ({ page }) => {
    await openRoot(page)

    const sidebar = page.locator('.kexplorer-sidebar')
    const main = page.locator('.kexplorer-main')
    const bar = page.locator('.kexplorer-activity-bar')

    await expect(sidebar).toHaveCount(1)
    await expect(main).toBeVisible()

    await expect.poll(async () => (await rect(sidebar)).width).toBe(SIDEBAR_WIDTH)

    const sidebarRect = await rect(sidebar)
    const mainRect = await rect(main)
    expect(sidebarRect.x).toBe(ACTIVITY_BAR_WIDTH)
    expect(mainRect.x).toBe(ACTIVITY_BAR_WIDTH + SIDEBAR_WIDTH)
    expect(Math.abs(sidebarRect.x + sidebarRect.width - mainRect.x)).toBeLessThanOrEqual(1)

    // 活动栏与侧栏统一使用 2px 右边框，主区和透明拖动柄不额外画线
    expect(await cssValue(sidebar, 'border-right-width')).toBe('2px')
    expect(await cssValue(sidebar, 'border-right-color')).toBe(LIGHT_BORDER_COLOR)
    expect(await cssValue(bar, 'border-right-width')).toBe('2px')
    expect(await cssValue(bar, 'border-right-color')).toBe(LIGHT_BORDER_COLOR)
    await expect(page.getByTestId('sidebar-resizer')).toHaveCSS('border-width', '0px')
    expect(await cssValue(main, 'border-right-width')).toBe('0px')
    expect(await cssValue(sidebar, 'border-left-width')).toBe('0px')
    expect(await cssValue(main, 'border-left-width')).toBe('0px')

    for (const selector of ['.path-bar', '.toolbar', '.kexplorer-status']) {
      const strip = page.locator(selector)
      await expect(strip).toHaveCSS('border-color', LIGHT_BORDER_COLOR)
    }
    await expect(page.locator('.path-bar')).toHaveCSS('border-bottom-width', '2px')
    await expect(page.locator('.toolbar')).toHaveCSS('border-bottom-width', '2px')
    await expect(page.locator('.kexplorer-status')).toHaveCSS('border-top-width', '2px')
  })

  test('暗色布局分隔线保持 1px 且为半透明灰', async ({ page }) => {
    await gotoWithTheme(page, 'dark')
    await openRoot(page)

    const sidebar = page.locator('.kexplorer-sidebar')
    const bar = page.locator('.kexplorer-activity-bar')
    await expect(sidebar).toHaveCSS('border-right-width', '1px')
    await expect(sidebar).toHaveCSS('border-right-color', DARK_BORDER_COLOR)
    await expect(bar).toHaveCSS('border-right-width', '1px')
    await expect(bar).toHaveCSS('border-right-color', DARK_BORDER_COLOR)
    await expect(page.locator('.path-bar')).toHaveCSS('border-bottom-width', '1px')
    await expect(page.locator('.toolbar')).toHaveCSS('border-bottom-width', '1px')
    await expect(page.locator('.kexplorer-status')).toHaveCSS('border-top-width', '1px')
    for (const selector of ['.path-bar', '.toolbar', '.kexplorer-status']) {
      await expect(page.locator(selector)).toHaveCSS('border-color', DARK_BORDER_COLOR)
    }
  })

  test('body 使用壁纸，外壳三个区域背景半透明', async ({ page }) => {
    await openRoot(page)

    const wallpaper = await page.evaluate(() => getComputedStyle(document.body).backgroundImage)
    expect(wallpaper).toContain('wall_page')

    for (const selector of ['.kexplorer-activity-bar', '.kexplorer-sidebar', '.kexplorer-main']) {
      const color = await backgroundColor(page.locator(selector))
      expect(color.a).toBeGreaterThan(0)
      expect(color.a).toBeLessThan(1)
    }
  })

  test('折叠：点击已激活的活动栏项后侧栏消失、主区占满并保留激活态', async ({ page }) => {
    await openRoot(page)

    const sidebar = page.locator('.kexplorer-sidebar')
    const main = page.locator('.kexplorer-main')
    const files = page.locator('.kexplorer-activity-bar [data-module="files"]')

    await expect(sidebar).toHaveCount(1)
    await expect
      .poll(async () => (await rect(main)).width)
      .toBe(VIEWPORT.width - ACTIVITY_BAR_WIDTH - SIDEBAR_WIDTH)

    await files.click()

    await expect(sidebar).toHaveCount(0)
    await expect
      .poll(async () => (await rect(main)).width)
      .toBe(VIEWPORT.width - ACTIVITY_BAR_WIDTH)
    await expect(files).toHaveAttribute('aria-pressed', 'true')

    await files.click()

    await expect(sidebar).toHaveCount(1)
    await expect.poll(async () => (await rect(sidebar)).width).toBe(SIDEBAR_WIDTH)
    await expect(files).toHaveAttribute('aria-pressed', 'true')
  })

  test('文件管理与代码编辑拖动同一侧栏，折叠和模块切换保持宽度', async ({ page }) => {
    await openRoot(page)
    const files = page.locator('[data-module="files"]')
    const editor = page.locator('[data-module="editor"]')

    await dragSidebar(page, 80)
    await expectSidebarWidth(page, 240)

    await files.click()
    await expect(page.locator('.kexplorer-sidebar')).toHaveCount(0)
    await expect(page.getByTestId('sidebar-resizer')).toHaveCount(0)
    await files.click()
    await expectSidebarWidth(page, 240)

    await editor.click()
    await expect(editor).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('editor-file-tree')).toBeVisible()
    await expect(page.getByTestId('code-workspace')).toBeVisible()
    await expectSidebarWidth(page, 240)

    await dragSidebar(page, -60)
    await expectSidebarWidth(page, 180)
    await files.click()
    await expect(page.getByTestId('file-list')).toBeVisible()
    await expectSidebarWidth(page, 180)
    await editor.click()
    await expectSidebarWidth(page, 180)
  })

  test('侧栏拖动限制 160–480 且主区至少 320，并支持键盘调整', async ({ page }) => {
    await openRoot(page)
    const main = page.locator('.kexplorer-main')
    const resizer = page.getByTestId('sidebar-resizer')

    await dragSidebar(page, -1000)
    await expectSidebarWidth(page, 160)
    expect((await rect(main)).width).toBeGreaterThanOrEqual(320)

    await dragSidebar(page, 1000)
    await expectSidebarWidth(page, 480)
    expect((await rect(main)).width).toBeGreaterThanOrEqual(320)

    await page.setViewportSize({ width: 640, height: VIEWPORT.height })
    await expectSidebarWidth(page, 272)
    await expect.poll(async () => (await rect(main)).width).toBe(320)

    await resizer.focus()
    await page.keyboard.press('ArrowLeft')
    await expectSidebarWidth(page, 262)
    await expect(resizer).toHaveAttribute('aria-valuenow', '262')
    await page.keyboard.press('ArrowRight')
    await expectSidebarWidth(page, 272)

    await page.setViewportSize(VIEWPORT)
    await resizer.focus()
    await page.keyboard.press('ArrowRight')
    await expectSidebarWidth(page, 282)

    await page.locator('[data-module="editor"]').click()
    await expectSidebarWidth(page, 282)
    await resizer.focus()
    await page.keyboard.press('ArrowRight')
    await expectSidebarWidth(page, 292)
    await dragSidebar(page, -1000)
    await expectSidebarWidth(page, 160)
    await dragSidebar(page, 1000)
    await expectSidebarWidth(page, 480)
    expect((await rect(main)).width).toBeGreaterThanOrEqual(320)
  })

  test('主题三态循环：light → dark → auto → light 并写入 localStorage', async ({ page }) => {
    await openRoot(page)

    const toggle = page.getByTestId('theme-toggle')

    await expect.poll(async () => (await themeState(page)).theme).toBe('light')
    expect((await themeState(page)).stored ?? 'light').toBe('light')

    for (const expected of ['dark', 'auto', 'light'] as const) {
      await toggle.click()
      await expect.poll(async () => (await themeState(page)).theme).toBe(expected)
      await expect.poll(async () => (await themeState(page)).stored).toBe(expected)
    }
  })

  test('主题持久化：切到 dark 后刷新仍为 dark', async ({ page }) => {
    await openRoot(page)

    await page.getByTestId('theme-toggle').click()
    await expect.poll(async () => (await themeState(page)).theme).toBe('dark')
    await expect.poll(async () => (await themeState(page)).stored).toBe('dark')

    await page.reload()
    await expect(page.getByTestId('file-list')).toBeVisible()
    await expect.poll(async () => (await themeState(page)).theme).toBe('dark')
    expect((await themeState(page)).stored).toBe('dark')
  })

  test('auto 模式跟随系统深浅色', async ({ page }) => {
    await gotoWithTheme(page, 'auto')
    await page.emulateMedia({ colorScheme: 'dark' })
    await openRoot(page)

    await expect.poll(async () => (await themeState(page)).theme).toBe('auto')

    const sidebar = page.locator('.kexplorer-sidebar')
    await expect
      .poll(async () => brightness(await backgroundColor(sidebar)))
      .toBeLessThan(80)
    await expect(sidebar).toHaveCSS('border-right-width', '1px')
    await expect(sidebar).toHaveCSS('border-right-color', DARK_BORDER_COLOR)

    await page.emulateMedia({ colorScheme: 'light' })

    await expect
      .poll(async () => brightness(await backgroundColor(sidebar)))
      .toBeGreaterThan(200)
    await expect(sidebar).toHaveCSS('border-right-width', '2px')
    await expect(sidebar).toHaveCSS('border-right-color', LIGHT_BORDER_COLOR)
  })

  test('主题引导脚本在首帧前写入已保存的暗色（入口模块不执行）', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('kexplorer:theme', 'dark')
    })
    // 阻断入口模块：此时 data-theme 只能来自 index.html 的同步引导脚本
    await page.route('**/src/main.ts', (route) => route.abort())
    await page.goto('/?path=/')

    await expect.poll(async () => (await themeState(page)).theme).toBe('dark')
    expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark')
  })

  test('auto 模式不再维护无消费者的 data-resolved-theme', async ({ page }) => {
    await gotoWithTheme(page, 'auto')
    await openRoot(page)
    await expect.poll(async () => (await themeState(page)).theme).toBe('auto')

    const hasResolved = await page.evaluate(
      () => 'resolvedTheme' in document.documentElement.dataset
    )
    expect(hasResolved).toBe(false)
  })

  test('文件浏览区脱离外壳祖先独立挂载时仍保持布局', async ({ page }) => {
    await openRoot(page)

    const layout = await page.evaluate(() => {
      const holder = document.createElement('div')
      holder.style.height = '600px'
      holder.innerHTML = [
        '<div class="kexplorer-browser">',
        '  <aside class="kexplorer-sidebar"><div class="tree"></div></aside>',
        '  <div class="kexplorer-browser-main">',
        '    <div class="path-bar"></div>',
        '    <div class="toolbar"></div>',
        '    <div class="file-list"></div>',
        '    <div class="kexplorer-status"></div>',
        '  </div>',
        '</div>'
      ].join('')
      document.body.appendChild(holder)

      const browser = holder.firstElementChild as HTMLElement
      const sidebar = browser.querySelector('.kexplorer-sidebar') as HTMLElement
      const main = browser.querySelector('.kexplorer-browser-main') as HTMLElement
      const list = browser.querySelector('.file-list') as HTMLElement
      const tree = browser.querySelector('.tree') as HTMLElement

      const result = {
        browserDisplay: getComputedStyle(browser).display,
        browserHeight: Math.round(browser.getBoundingClientRect().height),
        sidebarWidth: Math.round(sidebar.getBoundingClientRect().width),
        sidebarBorder: getComputedStyle(sidebar).borderRightWidth,
        mainDisplay: getComputedStyle(main).display,
        mainDirection: getComputedStyle(main).flexDirection,
        listOverflow: getComputedStyle(list).overflowY,
        listFlexGrow: getComputedStyle(list).flexGrow,
        treeDisplay: getComputedStyle(tree).display
      }

      holder.remove()
      return result
    })

    expect(layout.browserDisplay).toBe('flex')
    expect(layout.browserHeight).toBe(600)
    expect(layout.sidebarWidth).toBe(160)
    expect(layout.sidebarBorder).toBe('2px')
    expect(layout.mainDisplay).toBe('flex')
    expect(layout.mainDirection).toBe('column')
    expect(layout.listOverflow).toBe('auto')
    expect(layout.listFlexGrow).toBe('1')
    expect(layout.treeDisplay).toBe('flex')
  })
})
