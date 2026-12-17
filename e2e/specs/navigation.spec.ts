import { test, expect } from '@playwright/test'
import { fileItem, openRoot, treeNode } from './helpers'

test.describe('导航：布局、目录树与面包屑', () => {
  test('页面加载后展示主框架、目录树与根目录列表', async ({ page }) => {
    await openRoot(page)

    await expect(page.locator('.frame-main-explorer')).toBeVisible()
    await expect(treeNode(page, '/')).toBeVisible()
    await expect(treeNode(page, '/docs')).toBeVisible()
    await expect(treeNode(page, '/src')).toBeVisible()

    await expect(page.getByTestId('toolbar-refresh')).toBeEnabled()
  })

  test('展开树节点显示子节点，点击节点进入目录并可返回根目录', async ({ page }) => {
    await openRoot(page)

    // 展开 docs：应出现子目录节点
    await treeNode(page, '/docs').locator('.tree-arrow').click()
    await expect(treeNode(page, '/docs/sub')).toBeVisible()

    // 点击 docs 节点进入目录
    await treeNode(page, '/docs').locator('.tree-label').click()
    await expect(page.getByRole('button', { name: 'docs', exact: true })).toBeVisible()
    await expect(fileItem(page, '/docs/guide.md')).toBeVisible()
    await expect(fileItem(page, '/hello.txt')).toBeHidden()

    // URL 同步 path 参数
    await expect.poll(() => new URL(page.url()).searchParams.get('path')).toBe('/docs')
    expect(page.url()).toContain('path=')

    // 点击面包屑“全部文件”回到根目录
    await page.getByRole('button', { name: '全部文件', exact: true }).click()
    await expect(fileItem(page, '/hello.txt')).toBeVisible()
    await expect(fileItem(page, '/docs/guide.md')).toBeHidden()

    // 工具栏刷新可用
    await expect(page.getByTestId('toolbar-refresh')).toBeEnabled()
    await page.getByTestId('toolbar-refresh').click()
    await expect(fileItem(page, '/hello.txt')).toBeVisible()
  })
})
