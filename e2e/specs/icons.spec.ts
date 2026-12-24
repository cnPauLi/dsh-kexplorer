import { test, expect, type APIRequestContext } from '@playwright/test'
import { deletePaths, fileItem, openRoot } from './helpers'

async function mkfile(request: APIRequestContext, path: string): Promise<void> {
  const response = await request.post('/api/mkfile', { data: { path } })
  expect(response.ok()).toBeTruthy()
}

test.describe('文件图标', () => {
  test.beforeEach(async ({ request }) => {
    await mkfile(request, '/.env.example')
    await mkfile(request, '/.gitignore')
  })

  test.afterEach(async ({ request }) => {
    await deletePaths(request, ['/.env.example', '/.gitignore'])
  })

  test('未知后缀、点文件与无后缀文件统一使用通用文件图标', async ({ page }) => {
    await openRoot(page)

    for (const path of ['/README', '/.gitignore', '/.env.example', '/config.unknown']) {
      const icon = fileItem(page, path).locator('.file-ico')
      await expect(icon).toHaveClass(/ri-file-fill/)
      await expect(icon).toHaveClass(/tone-file/)
      await expect(icon).not.toHaveClass(/has-ext/)
      expect(await icon.getAttribute('data-ext-label')).toBeNull()
      const masked = await icon.evaluate((element) => {
        const style = getComputedStyle(element)
        return `${style.maskImage} ${style.getPropertyValue('-webkit-mask-image')}`
      })
      expect(masked).not.toContain('data:image/svg')
    }

    const folderIcon = fileItem(page, '/docs').locator('.file-ico')
    await expect(folderIcon).toHaveClass(/ri-folder-fill/)
    await expect(folderIcon).toHaveClass(/tone-folder/)
  })

  test('已识别扩展名使用对应的类型图标', async ({ page }) => {
    await openRoot(page)

    const helloIcon = fileItem(page, '/hello.txt').locator('.file-ico')
    await expect(helloIcon).toHaveClass(/ri-file-text-fill/)
    await expect(helloIcon).toHaveClass(/tone-text/)

    await fileItem(page, '/src').dblclick()
    await expect(fileItem(page, '/src/app.js').locator('.file-ico')).toHaveClass(/ri-file-code-fill/)
    await expect(fileItem(page, '/src/app.js').locator('.file-ico')).toHaveClass(/tone-code/)
    await expect(fileItem(page, '/src/style.css').locator('.file-ico')).toHaveClass(/ri-file-code-fill/)
    await expect(fileItem(page, '/src/data.json').locator('.file-ico')).toHaveClass(/ri-file-code-fill/)
  })
})
