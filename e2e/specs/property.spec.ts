import { test, expect } from '@playwright/test'
import { chmod, fileItem, openRoot } from './helpers'

test.describe('文件属性与权限', () => {
  test.afterEach(async ({ request }) => {
    // 恢复可写权限，保证其它用例可重复执行
    await chmod(request, '/hello.txt', '0644')
  })

  test('属性面板校验八进制、切换执行位与只读位', async ({ page, request }) => {
    await chmod(request, '/hello.txt', '0644')
    await openRoot(page)

    const openPanel = async () => {
      await fileItem(page, '/hello.txt').click()
      await expect(page.getByTestId('toolbar-props')).toBeEnabled()
      await page.getByTestId('toolbar-props').click()
      await expect(page.getByTestId('property-panel')).toBeVisible()
    }

    await openPanel()
    const panel = page.getByTestId('property-panel')
    await expect(panel).toContainText('hello.txt')
    await expect(panel.locator('.property-rwx')).toHaveText(/^[rwx-]{9}$/)

    // 非法八进制：显示错误并禁用保存
    await page.getByTestId('prop-octal').fill('999')
    await expect(page.getByTestId('prop-error')).toBeVisible()
    await expect(page.getByTestId('prop-save')).toBeDisabled()

    // 恢复为 0644 并保存
    await page.getByTestId('prop-octal').fill('644')
    await expect(page.getByTestId('prop-error')).toBeHidden()
    await expect(page.getByTestId('prop-save')).toBeEnabled()
    await page.getByTestId('prop-save').click()
    await expect(page.getByTestId('property-panel')).toBeHidden()

    // 勾选所有者执行位 → 保存
    await openPanel()
    await page.getByTestId('perm-owner-exec').check()
    await expect(page.getByTestId('prop-octal')).toHaveValue('744')
    await page.getByTestId('prop-save').click()
    await expect(page.getByTestId('property-panel')).toBeHidden()

    // 重新打开断言权限已含执行位
    await openPanel()
    await expect(page.getByTestId('perm-owner-exec')).toBeChecked()
    await expect(page.getByTestId('property-panel').locator('.property-rwx')).toHaveText(/^rwx/)
    await expect(page.getByTestId('prop-octal')).toHaveValue('744')

    // 切换为只读 → 保存
    await page.getByTestId('prop-readonly').click()
    await expect(page.getByTestId('perm-owner-write')).not.toBeChecked()
    await expect(page.getByTestId('prop-octal')).toHaveValue('544')
    await page.getByTestId('prop-save').click()
    await expect(page.getByTestId('property-panel')).toBeHidden()

    // 重新打开断言写位为空
    await openPanel()
    await expect(page.getByTestId('perm-owner-write')).not.toBeChecked()
    await expect(page.getByTestId('perm-group-write')).not.toBeChecked()
    await expect(page.getByTestId('perm-other-write')).not.toBeChecked()
    await expect(page.getByTestId('prop-octal')).toHaveValue('544')

    await page.getByTestId('prop-cancel').click()
    await expect(page.getByTestId('property-panel')).toBeHidden()
  })
})
