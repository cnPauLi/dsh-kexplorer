import { test, expect, type APIRequestContext } from '@playwright/test'
import { chmod, clickBlank, deletePaths, fileItem, openRoot } from './helpers'

const multiSelectModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

async function mkdir(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.post('/api/mkdir', { data: { path } })
  expect(response.ok(), await response.text()).toBeTruthy()
}

async function mkfile(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.post('/api/mkfile', { data: { path } })
  expect(response.ok(), await response.text()).toBeTruthy()
}

async function rootNames(request: APIRequestContext): Promise<string[]> {
  const response = await request.get('/api/list?path=/')
  expect(response.ok()).toBeTruthy()
  const body = (await response.json()) as { entries: { name: string }[] }
  return body.entries.map((entry) => entry.name)
}

test.describe('右键菜单与批量操作', () => {
  test('多选菜单三态与批量复制粘贴', async ({ page, request }) => {
    await mkdir(request, '/e2e-batch-copy')
    await openRoot(page)

    await fileItem(page, '/hello.txt').click()
    await fileItem(page, '/README').click({ modifiers: [multiSelectModifier] })
    await fileItem(page, '/hello.txt').click({ button: 'right' })

    const menu = page.getByTestId('context-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('menu-header-count')).toHaveText('已选 2 项')
    await expect(page.getByTestId('menu-copy')).toBeVisible()
    await expect(page.getByTestId('menu-cut')).toBeVisible()
    await expect(page.getByTestId('menu-delete')).toBeVisible()
    await expect(page.getByTestId('menu-batch-rename')).toBeVisible()
    await expect(page.getByTestId('menu-copy-to')).toBeVisible()
    await expect(page.getByTestId('menu-move-to')).toBeVisible()
    await expect(page.getByTestId('menu-props')).toBeVisible()
    // 多选时不应出现单文件/单目录语义的菜单项
    await expect(page.getByTestId('menu-open')).toHaveCount(0)
    await expect(page.getByTestId('menu-edit')).toHaveCount(0)
    await expect(page.getByTestId('menu-download')).toHaveCount(0)
    await expect(page.getByTestId('menu-new-folder')).toHaveCount(0)

    await page.getByTestId('menu-copy').click()
    await expect(page.getByText('已复制 2 项')).toBeVisible()

    await fileItem(page, '/e2e-batch-copy').dblclick()
    await expect(page.getByTestId('file-list')).toContainText('此文件夹为空')
    await clickBlank(page, 'right')
    await expect(page.getByTestId('menu-paste')).toBeVisible()
    await page.getByTestId('menu-paste').click()

    await expect(fileItem(page, '/e2e-batch-copy/hello.txt')).toBeVisible()
    await expect(fileItem(page, '/e2e-batch-copy/README')).toBeVisible()
    await expect(page.getByText('已选 0 项')).toBeVisible()

    // 复制操作后剪贴板保留
    await clickBlank(page, 'right')
    await expect(page.getByTestId('menu-paste')).toBeVisible()
    await page.keyboard.press('Escape')

    await deletePaths(request, ['/e2e-batch-copy'])
  })

  test('多选剪切粘贴：剪切态视觉、粘贴后清空剪贴板', async ({ page, request }) => {
    await mkdir(request, '/e2e-batch-cut')
    await mkfile(request, '/e2e-batch-cut-a.txt')
    await mkfile(request, '/e2e-batch-cut-b.txt')
    try {
      await openRoot(page)
      await fileItem(page, '/e2e-batch-cut-a.txt').click()
      await fileItem(page, '/e2e-batch-cut-b.txt').click({ modifiers: [multiSelectModifier] })
      await fileItem(page, '/e2e-batch-cut-a.txt').click({ button: 'right' })
      await page.getByTestId('menu-cut').click()
      await expect(page.getByText('已剪切 2 项')).toBeVisible()
      await expect(page.locator('[data-testid="file-item"].cut-pending')).toHaveCount(2)

      await fileItem(page, '/e2e-batch-cut').dblclick()
      await expect(page.getByTestId('file-list')).toContainText('此文件夹为空')
      await clickBlank(page, 'right')
      await page.getByTestId('menu-paste').click()

      await expect(fileItem(page, '/e2e-batch-cut/e2e-batch-cut-a.txt')).toBeVisible()
      await expect(fileItem(page, '/e2e-batch-cut/e2e-batch-cut-b.txt')).toBeVisible()

      // 剪切成功后才清空剪贴板
      await clickBlank(page, 'right')
      await expect(page.getByTestId('menu-paste')).toHaveCount(0)
      await page.keyboard.press('Escape')

      const names = await rootNames(request)
      expect(names).not.toContain('e2e-batch-cut-a.txt')
      expect(names).not.toContain('e2e-batch-cut-b.txt')
    } finally {
      await deletePaths(request, [
        '/e2e-batch-cut',
        '/e2e-batch-cut-a.txt',
        '/e2e-batch-cut-b.txt'
      ])
    }
  })

  test('多选删除确认显示数量与示例名称，支持取消与确认', async ({ page, request }) => {
    const files = [
      '/e2e-del-a.txt',
      '/e2e-del-b.txt',
      '/e2e-del-c.txt',
      '/e2e-del-d.txt'
    ]
    for (const file of files) await mkfile(request, file)
    try {
      await openRoot(page)
      await fileItem(page, files[0]).click()
      for (const file of files.slice(1)) {
        await fileItem(page, file).click({ modifiers: [multiSelectModifier] })
      }
      await expect(page.getByText('已选 4 项')).toBeVisible()

      await fileItem(page, files[0]).click({ button: 'right' })
      await page.getByTestId('menu-delete').click()
      const dialog = page.getByTestId('dialog-confirm')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('确定要删除选中的 4 项')
      await expect(dialog).toContainText('e2e-del-a.txt、e2e-del-b.txt、e2e-del-c.txt 等 4 项')

      await page.getByTestId('confirm-cancel').click()
      await expect(dialog).toBeHidden()
      await expect(page.getByText('已选 4 项')).toBeVisible()
      for (const file of files) await expect(fileItem(page, file)).toBeVisible()

      await fileItem(page, files[0]).click({ button: 'right' })
      await page.getByTestId('menu-delete').click()
      await page.getByTestId('confirm-ok').click()

      for (const file of files) await expect(fileItem(page, file)).toBeHidden()
      await expect(page.getByText('已选 0 项')).toBeVisible()
      await expect(page.getByText('已删除 4 项')).toBeVisible()
    } finally {
      await deletePaths(request, files)
    }
  })

  test('右键已选/未选/空白三态语义', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/docs').click()
    await fileItem(page, '/empty-folder').click({ modifiers: [multiSelectModifier] })
    await fileItem(page, '/docs').click({ button: 'right' })
    await expect(page.getByTestId('menu-header-count')).toHaveText('已选 2 项')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('context-menu')).toBeHidden()

    // 右键未选中项：切换为仅选中该项并显示单选菜单
    await fileItem(page, '/hello.txt').click({ button: 'right' })
    await expect(page.getByText('已选 1 项')).toBeVisible()
    await expect(page.getByTestId('menu-header-count')).toHaveCount(0)
    await expect(page.getByTestId('menu-open')).toBeVisible()
    await expect(page.getByTestId('menu-download')).toBeVisible()
    await expect(page.getByTestId('menu-batch-rename')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 右键空白：清空选区并显示空白菜单
    await clickBlank(page, 'right')
    await expect(page.getByText('已选 0 项')).toBeVisible()
    await expect(page.getByTestId('menu-new-folder')).toBeVisible()
    await expect(page.getByTestId('menu-header-count')).toHaveCount(0)
    await expect(page.getByTestId('menu-open')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test('多选项中含无权限项时对应操作禁用并提示原因', async ({ page, request }) => {
    await chmod(request, '/hello.txt', '0444')
    try {
      await openRoot(page)
      await fileItem(page, '/hello.txt').click()
      await fileItem(page, '/README').click({ modifiers: [multiSelectModifier] })
      await fileItem(page, '/hello.txt').click({ button: 'right' })

      await expect(page.getByTestId('menu-delete')).toBeDisabled()
      await expect(page.getByTestId('menu-cut')).toBeDisabled()
      await expect(page.getByTestId('menu-move-to')).toBeDisabled()
      await expect(page.getByTestId('menu-batch-rename')).toBeDisabled()
      await expect(page.getByTestId('menu-copy')).toBeEnabled()
      await expect(page.getByTestId('menu-copy-to')).toBeEnabled()
      await expect(page.getByTestId('menu-delete')).toHaveAttribute('title', '部分选中项无权限')
      await page.keyboard.press('Escape')

      // 单选只读文件同样禁用写入类操作
      await fileItem(page, '/hello.txt').click()
      await fileItem(page, '/hello.txt').click({ button: 'right' })
      await expect(page.getByTestId('menu-rename')).toBeDisabled()
      await expect(page.getByTestId('menu-delete')).toBeDisabled()
      await expect(page.getByTestId('menu-rename')).toHaveAttribute('title', '无权限')
      await expect(page.getByTestId('menu-copy')).toBeEnabled()
      await page.keyboard.press('Escape')
    } finally {
      await chmod(request, '/hello.txt', '0644')
    }
  })

  test('多选属性汇总弹窗', async ({ page }) => {
    await openRoot(page)
    await fileItem(page, '/hello.txt').click()
    await fileItem(page, '/README').click({ modifiers: [multiSelectModifier] })
    await fileItem(page, '/hello.txt').click({ button: 'right' })
    await page.getByTestId('menu-props').click()

    const dialog = page.getByTestId('batch-property-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('batch-prop-count')).toHaveText('2')
    await expect(page.getByTestId('batch-prop-kinds')).toContainText('2 个文件，0 个文件夹')
    await expect(page.getByTestId('batch-prop-size')).not.toHaveText('')
    await page.getByTestId('batch-prop-close').click()
    await expect(dialog).toBeHidden()
  })
})
