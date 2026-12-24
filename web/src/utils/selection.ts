import type { FileEntry } from '@/api/types'

/** 视口坐标下的矩形（与 getBoundingClientRect 一致） */
export interface SelectionRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface RectItem {
  path: string
  rect: SelectionRect
}

export type MarqueeMode = 'replace' | 'add'

export interface EntryPermissions {
  readable: boolean
  writable: boolean
  deletable: boolean
}

/**
 * 从锚点到目标项（含两端）按当前视图顺序计算闭区间；锚点缺失时退化为仅目标项。
 */
export function resolveRange(
  viewPaths: string[],
  anchorPath: string | null,
  targetPath: string
): string[] {
  const targetIndex = viewPaths.indexOf(targetPath)
  if (targetIndex < 0) return []
  const anchorIndex = anchorPath ? viewPaths.indexOf(anchorPath) : -1
  if (anchorIndex < 0) return [targetPath]
  const start = Math.min(anchorIndex, targetIndex)
  const end = Math.max(anchorIndex, targetIndex)
  return viewPaths.slice(start, end + 1)
}

/** 去重、剔除当前视图中不存在的项，并按视图顺序稳定排序。 */
export function normalizeSelection(paths: string[], viewPaths: string[]): string[] {
  const wanted = new Set(paths)
  return viewPaths.filter((path) => wanted.has(path))
}

/** 两个视口坐标矩形相交即视为命中（不要求完全包含）。 */
export function rectsIntersect(a: SelectionRect, b: SelectionRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

/**
 * 计算框选结果。items 需按当前视图顺序排列；add 模式在 base 基础上追加，
 * 结果始终按视图顺序稳定排序。
 */
export function computeMarqueeSelection(
  items: RectItem[],
  rect: SelectionRect,
  base: string[],
  mode: MarqueeMode
): string[] {
  const baseSet = mode === 'add' ? new Set(base) : null
  const result: string[] = []
  for (const item of items) {
    if (rectsIntersect(item.rect, rect) || baseSet?.has(item.path)) {
      result.push(item.path)
    }
  }
  return result
}

/** 由文件权限位推导操作权限（与属性面板展示的 0xxx 模式一致）。 */
export function entryPermissions(entry: Pick<FileEntry, 'mode'>): EntryPermissions {
  const mode = Number.parseInt(entry.mode || '0', 8)
  const safeMode = Number.isNaN(mode) ? 0 : mode
  const writable = (safeMode & 0o222) !== 0
  return {
    readable: (safeMode & 0o444) !== 0,
    writable,
    deletable: writable
  }
}

/** 判断路径是否等于目录或位于其内部。 */
export function isSameOrInside(parent: string, child: string): boolean {
  if (parent === child) return true
  const normalized = parent.endsWith('/') ? parent : `${parent}/`
  return child.startsWith(normalized)
}

export function pathsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}
