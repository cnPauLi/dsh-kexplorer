import { test, expect, type APIRequestContext } from '@playwright/test'
import { chmod, deletePaths, fileItem, openRoot } from './helpers'

const multiSelectModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

async function mkdir(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.post('/api/mkdir', { data: { path } })
  expect(response.ok(), await response.text()).toBeTruthy()
}

async function mkfile(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.post('/api/mkfile', { data: { path } })
  expect(response.ok(), await response.text()).toBeTruthy()
}

async function listNames(request: APIRequestContext, path: string): Promise<string[]> {
  const response = await request.get(`/api/list?path=${encodeURIComponent(path)}`)
  expect(response.ok()).toBeTruthy()
  const body = (await response.json()) as { entries: { name: string }[] }
  return body.entries.map((entry) => entry.name)
}

test.describe('复制到 / 移动到指定目录', () => {
  test('复制到…批量复制文件并在目标目录可见', async ({ page, request }) => {
    const sources = ['/e2e-c2-a.txt', '/e2e-c2-b.txt']
    await mkdir(request, '/e2e-copy-dest')
    for (const file of sources) await mkfile(request, file)
    try {
      await openRoot(page)
      await fileItem(page, sources[0]).click()
      await fileItem(page, sources[1]).click({ modifiers: [multiSelectModifier] })
      await fileItem(page, sources[0]).click({ button: 'right' })
      await page.getByTestId('menu-copy-to').click()

      const dialog = page.getByTestId('dialog-directory-picker')
      await expect(dialog).toBeVisible()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/')
      await page.locator('[data-testid="picker-dir"][data-path="/e2e-copy-dest"]').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-copy-dest')
      await expect(page.getByTestId('picker-confirm')).toBeEnabled()
      await page.getByTestId('picker-confirm').click()

      await expect(dialog).toBeHidden()
      await expect(page.getByText('已复制 2 项到 /e2e-copy-dest')).toBeVisible()
      expect(await listNames(request, '/e2e-copy-dest')).toEqual(
        expect.arrayContaining(['e2e-c2-a.txt', 'e2e-c2-b.txt'])
      )
      await expect(page.getByText('已选 0 项')).toBeVisible()
    } finally {
      await deletePaths(request, ['/e2e-copy-dest', ...sources])
    }
  })

  test('移动到…批量移动文件，源项消失、目标项出现', async ({ page, request }) => {
    const sources = ['/e2e-m2-a.txt', '/e2e-m2-b.txt']
    await mkdir(request, '/e2e-move-dest')
    for (const file of sources) await mkfile(request, file)
    try {
      await openRoot(page)
      await fileItem(page, sources[0]).click()
      await fileItem(page, sources[1]).click({ modifiers: [multiSelectModifier] })
      await fileItem(page, sources[0]).click({ button: 'right' })
      await page.getByTestId('menu-move-to').click()

      const dialog = page.getByTestId('dialog-directory-picker')
      await expect(dialog).toBeVisible()
      await page.locator('[data-testid="picker-dir"][data-path="/e2e-move-dest"]').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-move-dest')
      await page.getByTestId('picker-confirm').click()

      await expect(dialog).toBeHidden()
      await expect(page.getByText('已移动 2 项到 /e2e-move-dest')).toBeVisible()
      const root = await listNames(request, '/')
      expect(root).not.toContain('e2e-m2-a.txt')
      expect(root).not.toContain('e2e-m2-b.txt')
      expect(await listNames(request, '/e2e-move-dest')).toEqual(
        expect.arrayContaining(['e2e-m2-a.txt', 'e2e-m2-b.txt'])
      )
      await expect(fileItem(page, '/e2e-m2-a.txt')).toBeHidden()
    } finally {
      await deletePaths(request, ['/e2e-move-dest', ...sources])
    }
  })

  test('禁止选择源目录自身或其子目录，可返回上级目录', async ({ page, request }) => {
    await mkdir(request, '/e2e-pick-src')
    await mkdir(request, '/e2e-pick-src/sub')
    try {
      await openRoot(page)
      await fileItem(page, '/e2e-pick-src').click()
      await fileItem(page, '/hello.txt').click({ modifiers: [multiSelectModifier] })
      await fileItem(page, '/e2e-pick-src').click({ button: 'right' })
      await page.getByTestId('menu-copy-to').click()

      const dialog = page.getByTestId('dialog-directory-picker')
      await expect(dialog).toBeVisible()
      await page.locator('[data-testid="picker-dir"][data-path="/e2e-pick-src"]').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-pick-src')
      await expect(page.getByTestId('picker-hint')).toContainText('不能选择源目录自身或其子目录')
      await expect(page.getByTestId('picker-confirm')).toBeDisabled()

      await page.locator('[data-testid="picker-dir"][data-path="/e2e-pick-src/sub"]').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-pick-src/sub')
      await expect(page.getByTestId('picker-confirm')).toBeDisabled()

      await page.getByTestId('picker-up').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-pick-src')
      await page.getByTestId('picker-up').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/')
      await expect(page.getByTestId('picker-confirm')).toBeEnabled()

      await page.getByTestId('picker-cancel').click()
      await expect(dialog).toBeHidden()
    } finally {
      await deletePaths(request, ['/e2e-pick-src'])
    }
  })

  test('只读目标目录禁用确认并提示原因', async ({ page, request }) => {
    await mkdir(request, '/e2e-pick-ro')
    await chmod(request, '/e2e-pick-ro', '0555')
    try {
      await openRoot(page)
      await fileItem(page, '/hello.txt').click()
      await fileItem(page, '/README').click({ modifiers: [multiSelectModifier] })
      await fileItem(page, '/hello.txt').click({ button: 'right' })
      await page.getByTestId('menu-copy-to').click()

      const dialog = page.getByTestId('dialog-directory-picker')
      await expect(dialog).toBeVisible()
      await page.locator('[data-testid="picker-dir"][data-path="/e2e-pick-ro"]').click()
      await expect(page.getByTestId('picker-current-path')).toHaveText('/e2e-pick-ro')
      await expect(page.getByTestId('picker-hint')).toHaveText('目标目录不可写')
      await expect(page.getByTestId('picker-confirm')).toBeDisabled()
      await page.getByTestId('picker-cancel').click()
      await expect(dialog).toBeHidden()
    } finally {
      await chmod(request, '/e2e-pick-ro', '0755')
      await deletePaths(request, ['/e2e-pick-ro'])
    }
  })
})
