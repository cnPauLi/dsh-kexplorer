import { expect, type APIRequestContext, type Page } from '@playwright/test'

/** 根目录路径（虚拟路径） */
export const ROOT = '/'

/** 定位列表条目（data-path 由前端契约提供） */
export function fileItem(page: Page, virtualPath: string) {
  return page.locator(`[data-testid="file-item"][data-path="${virtualPath}"]`)
}

/** 定位目录树节点（data-path 由前端契约提供） */
export function treeNode(page: Page, virtualPath: string) {
  return page.locator(`[data-testid="tree-node"][data-path="${virtualPath}"]`)
}

/** 打开根目录并等待列表渲染完成 */
export async function openRoot(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('file-list')).toBeVisible()
  await expect(fileItem(page, '/hello.txt')).toBeVisible()
}

/** 读取当前可见条目的 data-path 顺序 */
export async function currentPaths(page: Page): Promise<string[]> {
  return page.locator('[data-testid="file-item"]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-path') ?? '')
  )
}

/** 通过 API 清理测试创建的数据（不存在时服务端会跳过） */
export async function deletePaths(request: APIRequestContext, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const response = await request.post('/api/delete', { data: { paths } })
  if (!response.ok()) {
    throw new Error(`清理测试数据失败: ${response.status()} ${await response.text()}`)
  }
}

/** 通过 API 重置文件权限，保证用例可重复执行 */
export async function chmod(request: APIRequestContext, virtualPath: string, mode: string): Promise<void> {
  const response = await request.post('/api/chmod', { data: { path: virtualPath, mode } })
  if (!response.ok()) {
    throw new Error(`重置权限失败: ${response.status()} ${await response.text()}`)
  }
}

/**
 * 点击文件列表内的空白区域（容器底部），用于触发“点击空白清空选择”。
 * 默认列表条目靠上排列，底部留白稳定可点击。
 */
export async function clickBlank(page: Page, button: 'left' | 'right' = 'left'): Promise<void> {
  const list = page.getByTestId('file-list')
  const box = await list.boundingBox()
  const height = box?.height ?? 400
  await list.click({
    button,
    position: { x: 24, y: Math.max(12, height - 12) }
  })
}
