import { computed, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import { api, isEmbedded } from '@/api/client'
import { ApiError, type FileEntry, type SortKey, type SortOrder } from '@/api/types'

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

  let lastSelectedIndex = -1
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
      lastSelectedIndex = -1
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

  function toggleSelect(path: string, options: SelectOptions = {}): void {
    const list = visibleEntries.value
    const index = list.findIndex((entry) => entry.path === path)

    if (options.shift && lastSelectedIndex >= 0 && index >= 0) {
      const start = Math.min(lastSelectedIndex, index)
      const end = Math.max(lastSelectedIndex, index)
      const range = list.slice(start, end + 1).map((entry) => entry.path)
      selectedPaths.value = options.ctrl
        ? Array.from(new Set([...selectedPaths.value, ...range]))
        : range
    } else if (options.ctrl) {
      selectedPaths.value = selectedPaths.value.includes(path)
        ? selectedPaths.value.filter((item) => item !== path)
        : [...selectedPaths.value, path]
    } else {
      selectedPaths.value = [path]
    }

    if (index >= 0) lastSelectedIndex = index
  }

  function selectAll(): void {
    selectedPaths.value = visibleEntries.value.map((entry) => entry.path)
    lastSelectedIndex = visibleEntries.value.length - 1
  }

  function clearSelection(): void {
    selectedPaths.value = []
    lastSelectedIndex = -1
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

  async function renamePath(path: string, newName: string): Promise<void> {
    const trimmed = newName.trim()
    if (!trimmed) return
    try {
      await api.rename(path, trimmed)
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
    }
  }

  async function deletePaths(paths: string[]): Promise<void> {
    if (!paths.length) return
    try {
      await api.remove(paths)
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
    }
  }

  async function copyPaths(paths: string[], dest: string): Promise<void> {
    if (!paths.length) return
    try {
      await api.copy(paths, dest)
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
    }
  }

  async function movePaths(paths: string[], dest: string): Promise<void> {
    if (!paths.length) return
    try {
      await api.move(paths, dest)
      error.value = null
      await refresh()
    } catch (err) {
      setError(err)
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

  async function paste(dest: string): Promise<void> {
    const current = clipboard.value
    if (!current || !current.paths.length) return
    if (current.mode === 'copy') {
      await copyPaths(current.paths, dest)
    } else {
      await movePaths(current.paths, dest)
      if (!error.value) clipboard.value = null
    }
  }

  return {
    rootPath,
    currentPath,
    parentPath,
    entries,
    treeNodes,
    selectedPaths,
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
    visibleEntries,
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
    selectAll,
    clearSelection,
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
