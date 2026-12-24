import { computed, reactive, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { api, isEmbedded } from '@/api/client'
import { ApiError, type FileEntry, type SortKey, type SortOrder } from '@/api/types'
import {
  normalizeSelection,
  resolveRange,
  type MarqueeMode
} from '@/utils/selection'

export type ViewMode = 'list' | 'icon' | 'split'
export type ClipboardMode = 'copy' | 'cut'

export interface TreeNodeState {
  path: string
  loaded: boolean
  loading: boolean
  children: string[]
  expanded: boolean
}

export interface Breadcrumb {
  name: string
  path: string
}

export interface SelectOptions {
  ctrl?: boolean
  shift?: boolean
}

const VIEW_STORAGE_KEY = 'kexplorer:view'

function normalizeView(value: string | null): ViewMode {
  return value === 'icon' || value === 'split' || value === 'list' ? value : 'list'
}

export function joinPath(dir: string, name: string): string {
  const base = dir.endsWith('/') ? dir.slice(0, -1) : dir
  return `${base}/${name}`
}

export const useExplorerStore = defineStore('explorer', () => {
  const rootPath = ref('/')
  const currentPath = ref('/')
  const parentPath = ref<string | null>(null)
  const entries = ref<FileEntry[]>([])
  const treeNodes = reactive<Record<string, TreeNodeState>>({})
  const selectedPaths = ref<string[]>([])
  const anchorPath = ref<string | null>(null)
  const focusPath = ref<string | null>(null)
  const viewMode = ref<ViewMode>(
    normalizeView(
      typeof localStorage !== 'undefined' ? localStorage.getItem(VIEW_STORAGE_KEY) : null
    )
  )
  const sortKey = ref<SortKey>('name')
  const sortOrder = ref<SortOrder>('asc')
  const searchKeyword = ref('')
  const loading = ref(false)
  const loadError = ref<string | null>(null)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const clipboard = ref<{ mode: ClipboardMode; paths: string[] } | null>(null)

  let errorTimer: ReturnType<typeof setTimeout> | undefined
  let noticeTimer: ReturnType<typeof setTimeout> | undefined

  function ensureTreeNode(path: string): TreeNodeState {
    if (!treeNodes[path]) {
      treeNodes[path] = {
        path,
        loaded: false,
        loading: false,
        children: [],
        expanded: false
      }
    }
    return treeNodes[path]
  }

  ensureTreeNode(rootPath.value)

  const selectedEntries = computed(() =>
    entries.value.filter((entry) => selectedPaths.value.includes(entry.path))
  )

  const visibleEntries = computed(() => {
    const keyword = searchKeyword.value.trim().toLowerCase()
    if (!keyword) return entries.value
    return entries.value.filter((entry) => entry.name.toLowerCase().includes(keyword))
  })

  const visiblePaths = computed(() => visibleEntries.value.map((entry) => entry.path))

  const selectedVisibleEntries = computed(() =>
    visibleEntries.value.filter((entry) => selectedPaths.value.includes(entry.path))
  )

  const selectedCount = computed(() => selectedPaths.value.length)

  const breadcrumbs = computed<Breadcrumb[]>(() => {
    const result: Breadcrumb[] = [{ name: '全部文件', path: '/' }]
    const parts = currentPath.value.split('/').filter(Boolean)
    let acc = ''
    for (const part of parts) {
      acc += `/${part}`
      result.push({ name: part, path: acc })
    }
    return result
  })

  function setError(err: unknown): void {
    if (err instanceof ApiError) {
      error.value = err.message
    } else {
      error.value = err instanceof Error ? err.message : String(err)
    }
    if (errorTimer) clearTimeout(errorTimer)
    errorTimer = setTimeout(() => {
      error.value = null
      errorTimer = undefined
    }, 3000)
  }

  function syncHistory(): void {
    if (typeof window === 'undefined' || isEmbedded()) return
    const url = new URL(window.location.href)
    url.searchParams.set('path', currentPath.value)
    window.history.replaceState(window.history.state, '', url)
  }

  function notify(message: string): void {
    notice.value = message
    if (noticeTimer) clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => {
      notice.value = null
      noticeTimer = undefined
    }, 3000)
  }

  async function loadDir(path: string, options: { pushHistory?: boolean } = {}): Promise<void> {
    const target = path || '/'
    loading.value = true
    try {
      const response = await api.list(target, sortKey.value, sortOrder.value)
      currentPath.value = response.path || target
      parentPath.value = response.parent ?? null
      entries.value = Array.isArray(response.entries) ? response.entries : []
      selectedPaths.value = []
      anchorPath.value = null
      focusPath.value = null
      error.value = null
      loadError.value = null
      if (options.pushHistory !== false) syncHistory()
    } catch (err) {
      loadError.value = err instanceof ApiError
        ? err.message
        : err instanceof Error ? err.message : String(err)
      setError(err)
    } finally {
      loading.value = false
    }
  }

  async function init(): Promise<void> {
    let initialPath = rootPath.value
    if (typeof window !== 'undefined' && !isEmbedded()) {
      const params = new URLSearchParams(window.location.search)
      initialPath = params.get('path') || rootPath.value
    }
    await Promise.all([loadDir(initialPath, { pushHistory: false }), loadTreeChildren(rootPath.value)])
    syncHistory()
  }

  function navigate(path: string): Promise<void> {
    if (!path) return Promise.resolve()
    return loadDir(path, { pushHistory: true })
  }

  function goUp(): Promise<void> {
    if (!parentPath.value) return Promise.resolve()
    return navigate(parentPath.value)
  }

  function refresh(): Promise<void> {
    return loadDir(currentPath.value, { pushHistory: false })
  }

  function setView(view: ViewMode): void {
    viewMode.value = normalizeView(view)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, viewMode.value)
    } catch {
      // 忽略隐私模式下的存储异常
    }
  }

  function setSort(key: SortKey): Promise<void> {
    if (sortKey.value === key) {
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortKey.value = key
      sortOrder.value = 'asc'
    }
    return loadDir(currentPath.value, { pushHistory: false })
  }

  function selectOnly(path: string): void {
    const order = visiblePaths.value
    if (!order.includes(path)) return
    selectedPaths.value = [path]
    anchorPath.value = path
    focusPath.value = path
  }

  function togglePath(path: string): void {
    const order = visiblePaths.value
    if (!order.includes(path)) return
    const next = selectedPaths.value.includes(path)
      ? selectedPaths.value.filter((item) => item !== path)
      : [...selectedPaths.value, path]
    selectedPaths.value = normalizeSelection(next, order)
    anchorPath.value = path
    focusPath.value = path
  }

  function extendSelectionTo(path: string, additive = false): void {
    const order = visiblePaths.value
    if (!order.includes(path)) return
    if (!anchorPath.value || !order.includes(anchorPath.value)) {
      anchorPath.value = path
    }
    const range = resolveRange(order, anchorPath.value, path)
    selectedPaths.value = additive
      ? normalizeSelection([...selectedPaths.value, ...range], order)
      : range
    focusPath.value = path
  }

  /** 兼容入口：按修饰键派发到新的锚点/焦点模型 */
  function toggleSelect(path: string, options: SelectOptions = {}): void {
    if (options.shift) {
      extendSelectionTo(path, Boolean(options.ctrl))
      return
    }
    if (options.ctrl) {
      togglePath(path)
      return
    }
    selectOnly(path)
  }

  function selectAllVisible(): void {
    const order = visiblePaths.value
    selectedPaths.value = [...order]
    anchorPath.value = order[0] ?? null
    focusPath.value = order[order.length - 1] ?? null
  }

  const selectAll = selectAllVisible

  function clearSelection(): void {
    selectedPaths.value = []
    anchorPath.value = null
    focusPath.value = null
  }

  /** 直接替换选中集（按当前视图顺序规范化），不改变锚点与焦点 */
  function setSelection(paths: string[]): void {
    selectedPaths.value = normalizeSelection(paths, visiblePaths.value)
  }

  function setAnchor(path: string | null): void {
    anchorPath.value = path && visiblePaths.value.includes(path) ? path : null
  }

  function setFocus(path: string | null): void {
    focusPath.value = path && visiblePaths.value.includes(path) ? path : null
  }

  function moveFocus(
    delta: number,
    options: { extend?: boolean; additive?: boolean; absolute?: 'first' | 'last' } = {}
  ): void {
    const order = visiblePaths.value
    if (!order.length) return
    let index = focusPath.value ? order.indexOf(focusPath.value) : -1
    if (options.absolute === 'first') {
      index = 0
    } else if (options.absolute === 'last') {
      index = order.length - 1
    } else if (index < 0) {
      index = delta < 0 ? order.length - 1 : 0
    } else {
      index = Math.min(order.length - 1, Math.max(0, index + delta))
    }
    const target = order[index]

    if (options.extend) {
      if (!anchorPath.value || !order.includes(anchorPath.value)) {
        anchorPath.value = target
      }
      const range = resolveRange(order, anchorPath.value, target)
      selectedPaths.value = options.additive
        ? normalizeSelection([...selectedPaths.value, ...range], order)
        : range
      focusPath.value = target
      return
    }

    if (options.additive) {
      // Ctrl/Cmd + 方向键：只移动焦点，不改变选中集与锚点
      focusPath.value = target
      return
    }

    selectedPaths.value = [target]
    anchorPath.value = target
    focusPath.value = target
  }

  function applyMarquee(paths: string[], mode: MarqueeMode, base?: string[]): void {
    const order = visiblePaths.value
    const source = mode === 'add' ? [...(base ?? selectedPaths.value), ...paths] : paths
    const next = normalizeSelection(source, order)
    selectedPaths.value = next
    anchorPath.value = next[0] ?? null
    focusPath.value = next[next.length - 1] ?? null
  }

  function restoreSelection(paths: string[], anchor: string | null, focus: string | null): void {
    setSelection(paths)
    setAnchor(anchor)
    setFocus(focus)
  }

  function pruneSelection(): void {
    const order = visiblePaths.value
    selectedPaths.value = normalizeSelection(selectedPaths.value, order)
    if (anchorPath.value && !order.includes(anchorPath.value)) anchorPath.value = null
    if (focusPath.value && !order.includes(focusPath.value)) focusPath.value = null
  }

  function handleSearchChange(): void {
    clearSelection()
  }

  async function loadTreeChildren(path: string, force = false): Promise<void> {
    const node = ensureTreeNode(path)
    if (node.loading) return
    if (node.loaded && !force) {
      node.expanded = true
      return
    }
    node.loading = true
    try {
      const response = await api.tree(path)
      node.children = (response.entries || []).filter((entry) => entry.isDir).map((entry) => entry.path)
      node.children.forEach((child) => ensureTreeNode(child))
      node.loaded = true
      node.expanded = true
    } catch (err) {
      setError(err)
    } finally {
      node.loading = false
    }
  }

  function toggleTreeExpand(path: string): Promise<void> {
    const node = ensureTreeNode(path)
    if (node.expanded) {
      node.expanded = false
      return Promise.resolve()
    }
    if (!node.loaded) return loadTreeChildren(path)
    node.expanded = true
    return Promise.resolve()
  }

  async function createFolder(name: string): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) return
    try {
      await api.mkdir(joinPath(currentPath.value, trimmed))
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
    }
  }

  async function createFile(name: string): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) return
    try {
      await api.mkfile(joinPath(currentPath.value, trimmed))
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
    }
  }

  async function renamePath(path: string, newName: string): Promise<{ ok: boolean; newPath?: string }> {
    const trimmed = newName.trim()
    if (!trimmed) return { ok: false }
    try {
      const response = await api.rename(path, trimmed)
      const parent = path.slice(0, path.lastIndexOf('/')) || '/'
      const newPath = typeof response.path === 'string' ? response.path : joinPath(parent, trimmed)
      error.value = null
      await refresh()
      setSelection([newPath])
      if (selectedPaths.value.includes(newPath)) {
        anchorPath.value = newPath
        focusPath.value = newPath
      }
      return { ok: true, newPath }
    } catch (err) {
      setError(err)
      return { ok: false }
    }
  }

  async function deletePaths(paths: string[]): Promise<boolean> {
    if (!paths.length) return false
    try {
      await api.remove(paths)
      error.value = null
      const removed = new Set(paths)
      const keptSelection = selectedPaths.value.filter((item) => !removed.has(item))
      const keptAnchor = anchorPath.value && !removed.has(anchorPath.value) ? anchorPath.value : null
      const keptFocus = focusPath.value && !removed.has(focusPath.value) ? focusPath.value : null
      await refresh()
      if (keptSelection.length) {
        setSelection(keptSelection)
        if (keptAnchor && selectedPaths.value.includes(keptAnchor)) anchorPath.value = keptAnchor
        if (keptFocus && selectedPaths.value.includes(keptFocus)) focusPath.value = keptFocus
      }
      return true
    } catch (err) {
      setError(err)
      return false
    }
  }

  async function copyPaths(paths: string[], dest: string): Promise<boolean> {
    if (!paths.length) return false
    try {
      await api.copy(paths, dest)
      error.value = null
      await refresh()
      return true
    } catch (err) {
      setError(err)
      return false
    }
  }

  async function movePaths(paths: string[], dest: string): Promise<boolean> {
    if (!paths.length) return false
    try {
      await api.move(paths, dest)
      error.value = null
      await refresh()
      return true
    } catch (err) {
      setError(err)
      return false
    }
  }

  async function chmodPath(path: string, mode: string): Promise<boolean> {
    try {
      await api.chmod(path, mode)
      error.value = null
      await refresh()
      return true
    } catch (err) {
      setError(err)
      return false
    }
  }

  async function setReadOnly(path: string, readOnly: boolean): Promise<void> {
    const entry =
      entries.value.find((item) => item.path === path) ||
      (await api
        .info(path)
        .then((info) => info.entry)
        .catch((err) => {
          setError(err)
          return null
        }))
    if (!entry) return

    const parsed = Number.parseInt(entry.mode || '644', 8)
    if (Number.isNaN(parsed)) {
      setError(new ApiError('INVALID_MODE', '无法识别当前权限', 0))
      return
    }
    const next = readOnly ? parsed & ~0o222 : parsed | 0o200
    await chmodPath(path, next.toString(8).padStart(4, '0'))
  }

  async function uploadFiles(files: File[]): Promise<void> {
    if (!files.length) return
    loading.value = true
    try {
      await api.upload(files, currentPath.value)
      error.value = null
      await loadDir(currentPath.value, { pushHistory: false })
    } catch (err) {
      setError(err)
    } finally {
      loading.value = false
    }
  }

  function reportError(err: unknown): void {
    setError(err)
  }

  function setClipboard(mode: ClipboardMode, paths: string[]): void {
    clipboard.value = paths.length ? { mode, paths: [...paths] } : null
  }

  async function paste(
    dest: string
  ): Promise<{ ok: boolean; mode: ClipboardMode; count: number } | null> {
    const current = clipboard.value
    if (!current || !current.paths.length) return null
    const ok = current.mode === 'copy'
      ? await copyPaths(current.paths, dest)
      : await movePaths(current.paths, dest)
    if (ok && current.mode === 'cut') clipboard.value = null
    return { ok, mode: current.mode, count: current.paths.length }
  }

  // 搜索关键词变化时清空选区，避免对不可见项执行批量操作
  watch(searchKeyword, () => {
    handleSearchChange()
  })

  return {
    rootPath,
    currentPath,
    parentPath,
    entries,
    treeNodes,
    selectedPaths,
    anchorPath,
    focusPath,
    viewMode,
    sortKey,
    sortOrder,
    searchKeyword,
    loading,
    loadError,
    error,
    notice,
    clipboard,
    selectedEntries,
    selectedVisibleEntries,
    visibleEntries,
    visiblePaths,
    selectedCount,
    breadcrumbs,
    init,
    loadDir,
    navigate,
    goUp,
    refresh,
    setView,
    setSort,
    toggleSelect,
    selectOnly,
    togglePath,
    extendSelectionTo,
    selectAll,
    selectAllVisible,
    clearSelection,
    setSelection,
    setAnchor,
    setFocus,
    moveFocus,
    applyMarquee,
    restoreSelection,
    pruneSelection,
    handleSearchChange,
    loadTreeChildren,
    toggleTreeExpand,
    createFolder,
    createFile,
    renamePath,
    deletePaths,
    copyPaths,
    movePaths,
    setReadOnly,
    chmodPath,
    uploadFiles,
    reportError,
    notify,
    setClipboard,
    paste
  }
})
