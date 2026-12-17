import { test, expect } from '@playwright/test'
import { deletePaths, fileItem, openRoot } from './helpers'

const CREATED_PATHS = [
  '/e2e-folder',
  '/e2e-note.txt',
  '/e2e-note2.txt',
  '/e2e-paste',
  '/upload.txt'
]

test.describe('增删改查与上传下载', () => {
  test.afterEach(async ({ request }) => {
    await deletePaths(request, CREATED_PATHS)
  })

  test('新建文件夹与文件、F2 重命名、Delete 删除', async ({ page }) => {
    await openRoot(page)

    // 新建文件夹
    await page.getByTestId('toolbar-new-folder').click()
    await expect(page.getByTestId('dialog-prompt')).toBeVisible()
    await page.getByTestId('prompt-input').fill('e2e-folder')
    await page.getByTestId('prompt-confirm').click()
    await expect(fileItem(page, '/e2e-folder')).toBeVisible()

    // 新建文件
    await page.getByTestId('toolbar-new-file').click()
    await expect(page.getByTestId('dialog-prompt')).toBeVisible()
    await page.getByTestId('prompt-input').fill('e2e-note.txt')
    await page.getByTestId('prompt-confirm').click()
    await expect(fileItem(page, '/e2e-note.txt')).toBeVisible()

    // 选中后 F2 重命名
    await fileItem(page, '/e2e-note.txt').click()
    await page.keyboard.press('F2')
    await expect(page.getByTestId('dialog-prompt')).toBeVisible()
    await page.getByTestId('prompt-input').fill('e2e-note2.txt')
    await page.getByTestId('prompt-confirm').click()
    await expect(fileItem(page, '/e2e-note2.txt')).toBeVisible()
    await expect(fileItem(page, '/e2e-note.txt')).toBeHidden()

    // 选中后 Delete 确认删除
    await fileItem(page, '/e2e-note2.txt').click()
    await page.keyboard.press('Delete')
    await expect(page.getByTestId('dialog-confirm')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await expect(fileItem(page, '/e2e-note2.txt')).toBeHidden()
  })

  test('通过隐藏 input 上传文件', async ({ page }) => {
    await openRoot(page)

    await page.getByTestId('upload-input').setInputFiles({
      name: 'upload.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('uploaded by e2e\n')
    })

    await expect(fileItem(page, '/upload.txt')).toBeVisible({ timeout: 15_000 })
  })

  test('复制 hello.txt 到新建目录并粘贴', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/hello.txt').click()
    await page.keyboard.press('Control+c')

    // 新建 e2e-paste 目录
    await page.getByTestId('toolbar-new-folder').click()
    await page.getByTestId('prompt-input').fill('e2e-paste')
    await page.getByTestId('prompt-confirm').click()
    await expect(fileItem(page, '/e2e-paste')).toBeVisible()

    // 进入该目录后粘贴
    await fileItem(page, '/e2e-paste').dblclick()
    await expect(page.getByRole('button', { name: 'e2e-paste', exact: true })).toBeVisible()
    await page.keyboard.press('Control+v')
    await expect(fileItem(page, '/e2e-paste/hello.txt')).toBeVisible({ timeout: 15_000 })
  })

  test('右键下载 hello.txt', async ({ page }) => {
    await openRoot(page)

    await fileItem(page, '/hello.txt').click({ button: 'right' })
    await expect(page.getByTestId('context-menu')).toBeVisible()

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      page.getByTestId('menu-download').click()
    ])

    expect(download.suggestedFilename()).toBe('hello.txt')
    await download.delete()
  })
})
