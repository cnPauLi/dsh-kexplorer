import { test, expect, type APIRequestContext } from '@playwright/test'
import { deletePaths, fileItem, openRoot } from './helpers'

const multiSelectModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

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

test.describe('批量重命名', () => {
  test('校验非法名称/批内重名/同级冲突，成功后更新选中与提示', async ({ page, request }) => {
    const originals = ['/e2e-rn-a.txt', '/e2e-rn-b.txt', '/e2e-rn-c.txt']
    const renamed = ['/e2e-rn-a2.txt', '/e2e-rn-b2.txt', '/e2e-rn-c2.txt']
    for (const file of originals) await mkfile(request, file)
    try {
      await openRoot(page)
      await fileItem(page, originals[0]).click()
      await fileItem(page, originals[1]).click({ modifiers: [multiSelectModifier] })
      await fileItem(page, originals[2]).click({ modifiers: [multiSelectModifier] })
      await fileItem(page, originals[0]).click({ button: 'right' })
      await page.getByTestId('menu-batch-rename').click()

      const dialog = page.getByTestId('dialog-batch-rename')
      await expect(dialog).toBeVisible()
      const inputs = page.getByTestId('batch-rename-input')
      await expect(inputs).toHaveCount(3)
      const confirm = page.getByTestId('batch-rename-confirm')
      await expect(confirm).toBeDisabled()

      // 批内重名（大小写不敏感）
      await inputs.nth(0).fill('dup.txt')
      await inputs.nth(1).fill('DUP.txt')
      await expect(page.getByTestId('batch-rename-row-error')).toHaveCount(2)
      await expect(dialog).toContainText('批内名称重复')
      await expect(confirm).toBeDisabled()

      // 与未选中同级条目冲突
      await inputs.nth(0).fill('hello.txt')
      await inputs.nth(1).fill('e2e-rn-b2.txt')
      await inputs.nth(2).fill('e2e-rn-c2.txt')
      await expect(page.getByTestId('batch-rename-row').nth(0)).toContainText('同级已存在同名项')
      await expect(confirm).toBeDisabled()

      // 非法字符
      await inputs.nth(0).fill('bad/name.txt')
      await expect(page.getByTestId('batch-rename-row').nth(0)).toContainText('名称不能包含')
      await expect(confirm).toBeDisabled()

      // 修正为合法名称
      await inputs.nth(0).fill('e2e-rn-a2.txt')
      await expect(page.getByTestId('batch-rename-row-error')).toHaveCount(0)
      await expect(confirm).toBeEnabled()
      await confirm.click()

      await expect(dialog).toBeHidden()
      for (const file of renamed) await expect(fileItem(page, file)).toBeVisible()
      for (const file of originals) await expect(fileItem(page, file)).toBeHidden()
      await expect(page.getByText('已选 3 项')).toBeVisible()
      await expect(page.getByText('已重命名 3 项')).toBeVisible()
    } finally {
      await deletePaths(request, [...originals, ...renamed])
    }
  })

  test('部分失败保留失败项并汇总错误，重试成功后保留此前成功项', async ({ page, request }) => {
    const originals = ['/e2e-pr-a.txt', '/e2e-pr-b.txt']
    const renamed = ['/e2e-pr-a2.txt', '/e2e-pr-b2.txt', '/e2e-pr-b3.txt']
    for (const file of originals) await mkfile(request, file)
    try {
      await openRoot(page)
      await fileItem(page, originals[0]).click()
      await fileItem(page, originals[1]).click({ modifiers: [multiSelectModifier] })
      // 多选时 F2 打开批量重命名
      await page.keyboard.press('F2')

      const dialog = page.getByTestId('dialog-batch-rename')
      await expect(dialog).toBeVisible()
      const inputs = page.getByTestId('batch-rename-input')
      await inputs.nth(0).fill('e2e-pr-a2.txt')
      await inputs.nth(1).fill('e2e-pr-b2.txt')

      // 对话框打开后制造后端冲突：第二项将因同名失败
      await mkfile(request, '/e2e-pr-b2.txt')
      await page.getByTestId('batch-rename-confirm').click()

      await expect(page.getByTestId('batch-rename-errors')).toBeVisible()
      await expect(page.getByTestId('batch-rename-errors')).toContainText('e2e-pr-b2.txt')
      await expect(page.getByTestId('batch-rename-errors')).toContainText('同名文件已存在')
      await expect(page.getByTestId('batch-rename-row')).toHaveCount(1)
      await expect(page.getByTestId('batch-rename-row')).toHaveAttribute('data-path', '/e2e-pr-b.txt')

      const names = await rootNames(request)
      expect(names).toContain('e2e-pr-a2.txt')
      expect(names).not.toContain('e2e-pr-a.txt')
      expect(names).toContain('e2e-pr-b.txt')

      const retry = page.getByTestId('batch-rename-input')
      await retry.fill('e2e-pr-b3.txt')
      await expect(page.getByTestId('batch-rename-confirm')).toBeEnabled()
      await page.getByTestId('batch-rename-confirm').click()

      await expect(dialog).toBeHidden()
      await expect(fileItem(page, '/e2e-pr-b3.txt')).toBeVisible()
      await expect(fileItem(page, '/e2e-pr-a2.txt')).toBeVisible()
      // 此前成功的项仍保留选中
      await expect(page.getByText('已选 2 项')).toBeVisible()
      await expect(page.getByText('已重命名 1 项')).toBeVisible()
    } finally {
      await deletePaths(request, [...originals, ...renamed])
    }
  })
})
