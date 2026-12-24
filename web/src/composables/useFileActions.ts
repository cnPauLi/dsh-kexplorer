import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { api, isEmbedded } from '@/api/client'
import type { ExtractConflict, FileEntry } from '@/api/types'
import type { LightboxItem } from '@/plugins/preview/photoswipe'
import { resolvePreview } from '@/plugins/preview/registry'
import type { PreviewDialogPayload, PreviewResult } from '@/plugins/preview/types'
import { joinPath, useExplorerStore } from '@/stores/explorer'
import { isArchiveName } from '@/utils/archive'
import { entryPermissions, type EntryPermissions } from '@/utils/selection'

export type PromptMode = 'new-folder' | 'new-file' | 'rename'

export interface ContextMenuState {
  visible: boolean
  x: number
  y: number
  entry: FileEntry | null
}

export interface PromptState {
  visible: boolean
  mode: PromptMode
  title: string
  label: string
  confirmText: string
  initialValue: string
  targetDir: string
  targetPath: string
}

export interface ConfirmState {
  visible: boolean
  title: string
  message: string
  paths: string[]
}

export interface PropertyState {
  visible: boolean
  entry: FileEntry | null
}

export interface PreviewState {
  id: number
  entry: FileEntry
  payload: PreviewDialogPayload | null
  loading: boolean
}

export interface LightboxState {
  id: number
  entry: FileEntry
  items: LightboxItem[]
  index: number
}

const MAX_PREVIEWS = 6

export interface UploadState {
  visible: boolean
  progress: number
  total: number
}

export interface ExtractState {
  visible: boolean
  entry: FileEntry | null
  busy: boolean
}

export interface BatchRenameItem {
  path: string
  name: string
  originalName: string
  isDir: boolean
  error?: string
}

export interface BatchRenameState {
  visible: boolean
  items: BatchRenameItem[]
  siblingNames: string[]
  busy: boolean
  failures: { name: string; message: string }[]
}

export interface DirectoryPickerSource {
  path: string
  name: string
  isDir: boolean
}

export interface DirectoryPickerState {
  visible: boolean
  purpose: 'copy' | 'move'
  sources: DirectoryPickerSource[]
  startPath: string
  busy: boolean
}

export interface BatchPropertyState {
  visible: boolean
  entries: FileEntry[]
}

export interface FileActionsOptions {
  /** 当前是否处于文件模块（用于限定全局快捷键作用范围） */
  isActive?: () => boolean
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.closest('button, a, [role="button"], [role="tab"], select, summary') !== null
}

export function useFileActions(options: FileActionsOptions = {}) {
  const store = useExplorerStore()

  const contextMenu = reactive<ContextMenuState>({ visible: false, x: 0, y: 0, entry: null })
  const prompt = reactive<PromptState>({
    visible: false,
    mode: 'new-folder',
    title: '',
    label: '',
    confirmText: '确定',
    initialValue: '',
    targetDir: '/',
    targetPath: ''
  })
  const confirm = reactive<ConfirmState>({ visible: false, title: '', message: '', paths: [] })
  const property = reactive<PropertyState>({ visible: false, entry: null })
  const previews = reactive<PreviewState[]>([])
  const lightbox = ref<LightboxState | null>(null)
  const upload = reactive<UploadState>({ visible: false, progress: 0, total: 0 })
  const extract = reactive<ExtractState>({ visible: false, entry: null, busy: false })
  const batchRename = reactive<BatchRenameState>({
    visible: false,
    items: [],
    siblingNames: [],
    busy: false,
    failures: []
  })
  const directoryPicker = reactive<DirectoryPickerState>({
    visible: false,
    purpose: 'copy',
    sources: [],
    startPath: '/',
    busy: false
  })
  const batchProperty = reactive<BatchPropertyState>({ visible: false, entries: [] })
  const busy = reactive({ delete: false, paste: false })

  let previewSeq = 0
  let lightboxSeq = 0

  const hasClipboard = computed(() => Boolean(store.clipboard && store.clipboard.paths.length))

  const propertyEntry = computed<FileEntry | null>(() => (property.visible ? property.entry : null))

  function errorMessage(err: unknown): string {
    if (err instanceof Error) return err.message
    return String(err)
  }

  function selectionAllHave(predicate: (permissions: EntryPermissions) => boolean): boolean {
    const entries = store.selectedEntries
    return entries.length > 0 && entries.every((entry) => predicate(entryPermissions(entry)))
  }

  function openContextMenu(payload: { entry: FileEntry | null; event: MouseEvent }): void {
    contextMenu.entry = payload.entry
    contextMenu.x = payload.event.clientX
    contextMenu.y = payload.event.clientY
    contextMenu.visible = true
  }

  function closeContextMenu(): void {
    contextMenu.visible = false
  }

  function updatePreview(
    id: number,
    patch: Pick<PreviewState, 'payload' | 'loading'>
  ): void {
    const target = previews.find((item) => item.id === id)
    if (!target) return
    target.payload = patch.payload
    target.loading = patch.loading
  }

  function pushPreview(entry: FileEntry): number {
    if (previews.length >= MAX_PREVIEWS) previews.shift()
    const id = ++previewSeq
    previews.push({ id, entry, payload: null, loading: true })
    return id
  }

  async function openPreview(entry: FileEntry): Promise<void> {
    closeContextMenu()
    const id = pushPreview(entry)

    let result: PreviewResult
    try {
      result = await resolvePreview(entry)
    } catch (err) {
      // 竞态：该项已被关闭时 find 不到，结果自动丢弃
      updatePreview(id, {
        loading: false,
        payload: {
          kind: 'error',
          message: err instanceof Error ? err.message : '预览加载失败'
        }
      })
      return
    }

    if (result.type === 'lightbox') {
      // 图片由独立组件承载，不留在弹窗数组中
      closePreview(id)
      lightbox.value = {
        id: ++lightboxSeq,
        entry,
        items: result.items,
        index: result.index
      }
      return
    }

    updatePreview(id, { loading: false, payload: result.payload })
  }

  function closePreview(id?: number): void {
    if (!previews.length) return
    if (id === undefined) {
      previews.pop()
      return
    }
    const index = previews.findIndex((item) => item.id === id)
    if (index >= 0) previews.splice(index, 1)
  }

  function closeAllPreviews(): void {
    if (!previews.length) return
    previews.splice(0, previews.length)
  }

  function closeLightbox(id: number): void {
    if (lightbox.value?.id !== id) return
    lightbox.value = null
  }

  function handleLightboxError(id: number, err: Error): void {
    const current = lightbox.value
    if (!current || current.id !== id) return
    lightbox.value = null
    const fallbackId = pushPreview(current.entry)
    updatePreview(fallbackId, {
      loading: false,
      payload: {
        kind: 'error',
        message: err.message || '图片预览打开失败'
      }
    })
  }

  async function openEntry(entry: FileEntry): Promise<void> {
    closeContextMenu()
    if (entry.isDir) {
      await store.navigate(entry.path)
      return
    }
    await openPreview(entry)
  }

  function startNewFolder(targetDir?: string): void {
    closeContextMenu()
    prompt.mode = 'new-folder'
    prompt.title = '新建文件夹'
    prompt.label = '文件夹名称'
    prompt.confirmText = '创建'
    prompt.initialValue = ''
    prompt.targetPath = ''
    prompt.targetDir = targetDir ?? store.currentPath
    prompt.visible = true
  }

  function startNewFile(targetDir?: string): void {
    closeContextMenu()
    prompt.mode = 'new-file'
    prompt.title = '新建文件'
    prompt.label = '文件名称'
    prompt.confirmText = '创建'
    prompt.initialValue = ''
    prompt.targetPath = ''
    prompt.targetDir = targetDir ?? store.currentPath
    prompt.visible = true
  }

  function startRename(path: string, currentName: string): void {
    closeContextMenu()
    prompt.mode = 'rename'
    prompt.title = '重命名'
    prompt.label = '新名称'
    prompt.confirmText = '确定'
    prompt.initialValue = currentName
    prompt.targetDir = store.currentPath
    prompt.targetPath = path
    prompt.visible = true
  }

  function startRenameEntry(entry: FileEntry): void {
    startRename(entry.path, entry.name)
  }

  function closePrompt(): void {
    prompt.visible = false
  }

  async function confirmPrompt(value: string): Promise<void> {
    const name = value.trim()
    if (!name) return
    const mode = prompt.mode
    const targetDir = prompt.targetDir
    const targetPath = prompt.targetPath
    prompt.visible = false

    if (mode === 'rename') {
      await store.renamePath(targetPath, name)
      return
    }

    try {
      if (mode === 'new-folder') {
        await api.mkdir(joinPath(targetDir, name))
      } else {
        await api.mkfile(joinPath(targetDir, name))
      }
      await store.refresh()
    } catch (err) {
      store.reportError(err)
    }
  }

  function askDeleteSelection(): void {
    if (busy.delete) return
    if (!selectionAllHave((permissions) => permissions.deletable)) {
      if (store.selectedCount > 0) store.notify('部分选中项无权限')
      return
    }
    const selected = store.selectedEntries
    const paths = selected.map((entry) => entry.path)
    if (!paths.length) return
    const names = selected.map((entry) => entry.name)
    confirm.paths = paths
    confirm.title = '删除确认'
    if (names.length === 1) {
      confirm.message = `确定要删除“${names[0]}”吗？此操作不可恢复。`
    } else {
      const preview = names.slice(0, 3).join('、')
      const suffix = names.length > 3 ? ` 等 ${names.length} 项` : ''
      confirm.message = `确定要删除选中的 ${paths.length} 项吗？（${preview}${suffix}）此操作不可恢复。`
    }
    confirm.visible = true
  }

  function cancelConfirm(): void {
    confirm.visible = false
    confirm.paths = []
  }

  async function executeDelete(): Promise<void> {
    if (busy.delete) return
    const paths = [...confirm.paths]
    confirm.visible = false
    confirm.paths = []
    if (!paths.length) return
    busy.delete = true
    try {
      const ok = await store.deletePaths(paths)
      if (ok) store.notify(`已删除 ${paths.length} 项`)
    } finally {
      busy.delete = false
    }
  }

  function copySelection(): void {
    const paths = store.selectedEntries.map((entry) => entry.path)
    if (!paths.length) return
    if (!selectionAllHave((permissions) => permissions.readable)) {
      store.notify('部分选中项无权限')
      return
    }
    store.setClipboard('copy', paths)
    store.notify(`已复制 ${paths.length} 项`)
  }

  function cutSelection(): void {
    const paths = store.selectedEntries.map((entry) => entry.path)
    if (!paths.length) return
    if (!selectionAllHave((permissions) => permissions.deletable)) {
      store.notify('部分选中项无权限')
      return
    }
    store.setClipboard('cut', paths)
    store.notify(`已剪切 ${paths.length} 项`)
  }

  async function pasteTo(dest: string): Promise<void> {
    closeContextMenu()
    if (busy.paste) return
    busy.paste = true
    try {
      const result = await store.paste(dest)
      if (result?.ok) {
        store.notify(`已${result.mode === 'copy' ? '复制' : '移动'} ${result.count} 项`)
      }
    } finally {
      busy.paste = false
    }
  }

  function downloadEntry(entry: FileEntry): void {
    closeContextMenu()
    const link = document.createElement('a')
    link.href = api.rawUrl(entry.path, true)
    link.target = '_blank'
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  function openPropertyPanel(entry: FileEntry | null): void {
    closeContextMenu()
    if (!entry) return
    property.entry = entry
    property.visible = true
  }

  function closeProperties(): void {
    property.visible = false
    property.entry = null
  }

  function openSelectedProperties(): void {
    if (store.selectedCount !== 1) return
    openPropertyPanel(store.selectedEntries[0] ?? null)
  }

  /* ---------------- 批量重命名 ---------------- */

  function startBatchRename(): void {
    closeContextMenu()
    if (!selectionAllHave((permissions) => permissions.writable)) {
      if (store.selectedCount > 0) store.notify('部分选中项无权限')
      return
    }
    const selected = store.selectedEntries.slice()
    if (selected.length < 2) return
    const selectedPaths = new Set(selected.map((entry) => entry.path))
    batchRename.items = selected.map((entry) => ({
      path: entry.path,
      name: entry.name,
      originalName: entry.name,
      isDir: entry.isDir
    }))
    batchRename.siblingNames = store.entries
      .filter((entry) => !selectedPaths.has(entry.path))
      .map((entry) => entry.name)
    batchRename.failures = []
    batchRename.busy = false
    batchRename.visible = true
  }

  function cancelBatchRename(): void {
    if (batchRename.busy) return
    batchRename.visible = false
    batchRename.items = []
    batchRename.failures = []
  }

  async function executeBatchRename(rows: { path: string; name: string }[]): Promise<void> {
    if (batchRename.busy) return
    const items = batchRename.items.slice()
    if (!items.length) return
    const names = new Map(rows.map((row) => [row.path, row.name.trim()]))
    batchRename.busy = true
    const succeeded: { oldPath: string; newPath: string }[] = []
    const failed: BatchRenameItem[] = []
    const batchPaths = new Set(items.map((item) => item.path))
    const keptSelection = store.selectedPaths.filter((path) => !batchPaths.has(path))
    let attempted = 0
    try {
      for (const item of items) {
        const name = names.get(item.path) ?? item.name
        if (!name || name === item.originalName) continue
        attempted += 1
        try {
          const response = await api.rename(item.path, name)
          const parent = item.path.slice(0, item.path.lastIndexOf('/')) || '/'
          const newPath = typeof response.path === 'string' ? response.path : joinPath(parent, name)
          succeeded.push({ oldPath: item.path, newPath })
        } catch (err) {
          failed.push({ ...item, name, error: errorMessage(err) })
        }
      }
      await store.loadDir(store.currentPath, { pushHistory: false })
    } finally {
      batchRename.busy = false
    }

    const newPaths = succeeded.map((entry) => entry.newPath)
    store.setSelection([...keptSelection, ...newPaths])
    const nextSelection = store.selectedPaths
    store.setAnchor(nextSelection[0] ?? null)
    store.setFocus(nextSelection[nextSelection.length - 1] ?? null)

    if (failed.length) {
      const failedPaths = new Set(failed.map((item) => item.path))
      batchRename.items = failed
      batchRename.siblingNames = store.entries
        .filter((entry) => !failedPaths.has(entry.path))
        .map((entry) => entry.name)
      batchRename.failures = failed.map((item) => ({
        name: item.name,
        message: item.error || '重命名失败'
      }))
      store.notify(`已重命名 ${succeeded.length}/${attempted} 项，${failed.length} 项失败`)
      return
    }

    batchRename.visible = false
    batchRename.items = []
    batchRename.failures = []
    if (attempted > 0) store.notify(`已重命名 ${succeeded.length} 项`)
  }

  /* ---------------- 复制到 / 移动到 ---------------- */

  function openDirectoryPicker(purpose: 'copy' | 'move'): void {
    closeContextMenu()
    const allowed = selectionAllHave((permissions) =>
      purpose === 'copy' ? permissions.readable : permissions.deletable
    )
    if (!allowed) {
      if (store.selectedCount > 0) store.notify('部分选中项无权限')
      return
    }
    const selected = store.selectedEntries.slice()
    if (!selected.length) return
    directoryPicker.purpose = purpose
    directoryPicker.sources = selected.map((entry) => ({
      path: entry.path,
      name: entry.name,
      isDir: entry.isDir
    }))
    directoryPicker.startPath = store.currentPath
    directoryPicker.busy = false
    directoryPicker.visible = true
  }

  function startCopyTo(): void {
    openDirectoryPicker('copy')
  }

  function startMoveTo(): void {
    openDirectoryPicker('move')
  }

  function cancelDirectoryPicker(): void {
    if (directoryPicker.busy) return
    directoryPicker.visible = false
    directoryPicker.sources = []
  }

  async function executeCopyTo(dest: string): Promise<void> {
    await executeTransferTo(dest)
  }

  async function executeMoveTo(dest: string): Promise<void> {
    await executeTransferTo(dest)
  }

  async function executeTransferTo(dest: string): Promise<void> {
    if (directoryPicker.busy || !dest) return
    const paths = directoryPicker.sources.map((source) => source.path)
    if (!paths.length) return
    const purpose = directoryPicker.purpose
    directoryPicker.busy = true
    let ok = false
    try {
      ok = purpose === 'copy'
        ? await store.copyPaths(paths, dest)
        : await store.movePaths(paths, dest)
    } finally {
      directoryPicker.busy = false
    }
    if (!ok) return
    directoryPicker.visible = false
    directoryPicker.sources = []
    if (purpose === 'move' && store.clipboard?.mode === 'cut') {
      const moved = new Set(paths)
      store.setClipboard(
        'cut',
        store.clipboard.paths.filter((path) => !moved.has(path))
      )
    }
    store.notify(`已${purpose === 'copy' ? '复制' : '移动'} ${paths.length} 项到 ${dest}`)
  }

  /* ---------------- 多选属性汇总 ---------------- */

  function openBatchProperties(): void {
    closeContextMenu()
    const entries = store.selectedEntries.slice()
    if (entries.length < 2) return
    batchProperty.entries = entries
    batchProperty.visible = true
  }

  function closeBatchProperties(): void {
    batchProperty.visible = false
    batchProperty.entries = []
  }

  function refreshCurrent(): void {
    closeContextMenu()
    void store.refresh()
  }

  async function uploadFiles(files: File[]): Promise<void> {
    if (!files.length) return
    closeContextMenu()
    upload.visible = true
    upload.progress = 0
    upload.total = files.length
    try {
      await api.upload(files, store.currentPath, (percent) => {
        upload.progress = percent
      })
      await store.refresh()
    } catch (err) {
      store.reportError(err)
    } finally {
      upload.visible = false
    }
  }

  function startExtract(entry: FileEntry): void {
    closeContextMenu()
    if (entry.isDir || !isArchiveName(entry.name)) return
    extract.entry = entry
    extract.busy = false
    extract.visible = true
  }

  function closeExtract(): void {
    if (extract.busy) return
    extract.visible = false
    extract.entry = null
  }

  async function confirmExtract(payload: { dest: string; conflict: ExtractConflict }): Promise<void> {
    const entry = extract.entry
    if (!entry || extract.busy) return
    const dest = payload.dest.trim()
    if (!dest) return
    extract.busy = true
    try {
      const result = await api.extract(entry.path, dest, payload.conflict)
      let summary = `已解压 ${result.extracted} 个文件到 ${result.dest}`
      if (result.skipped > 0) summary += `，跳过 ${result.skipped} 个同名项`
      if (result.overwritten > 0) summary += `，覆盖 ${result.overwritten} 个`
      extract.visible = false
      extract.entry = null
      await store.refresh()
      await store.loadTreeChildren(store.currentPath, true)
      store.notify(summary)
    } catch (err) {
      store.reportError(err)
    } finally {
      extract.busy = false
    }
  }

  function closeTopLayer(): boolean {
    if (previews.length) {
      closePreview()
      return true
    }
    if (prompt.visible) {
      closePrompt()
      return true
    }
    if (extract.visible) {
      closeExtract()
      return true
    }
    if (confirm.visible) {
      cancelConfirm()
      return true
    }
    if (batchRename.visible) {
      cancelBatchRename()
      return true
    }
    if (directoryPicker.visible) {
      cancelDirectoryPicker()
      return true
    }
    if (batchProperty.visible) {
      closeBatchProperties()
      return true
    }
    if (contextMenu.visible) {
      closeContextMenu()
      return true
    }
    if (property.visible) {
      closeProperties()
      return true
    }
    return false
  }

  function onKeydown(event: KeyboardEvent): void {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : []
    const actualTarget = (path[0] as EventTarget | undefined) ?? event.target
    if (isEmbedded() && !path.some((node) => node instanceof HTMLElement && node.classList.contains('frame-main-explorer'))) {
      return
    }
    if (event.key === 'Escape') {
      // 输入框内按 Esc 交给控件自身处理，不关闭预览弹窗
      if (isEditableTarget(actualTarget) && previews.length) return
      closeTopLayer()
      return
    }

    if (options.isActive && !options.isActive()) return
    if (isEditableTarget(actualTarget)) return
    if (isInteractiveTarget(actualTarget)) return
    if (
      contextMenu.visible ||
      prompt.visible ||
      extract.visible ||
      confirm.visible ||
      batchRename.visible ||
      directoryPicker.visible ||
      batchProperty.visible ||
      property.visible ||
      previews.length
    ) {
      return
    }

    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'a') {
        event.preventDefault()
        store.selectAllVisible()
        return
      }
      if (key === 'c') {
        if (store.selectedCount) {
          event.preventDefault()
          copySelection()
        }
        return
      }
      if (key === 'x') {
        if (store.selectedCount) {
          event.preventDefault()
          cutSelection()
        }
        return
      }
      if (key === 'v') {
        if (hasClipboard.value) {
          event.preventDefault()
          void pasteTo(store.currentPath)
        }
        return
      }
    }

    if (event.key === 'F2') {
      if (store.selectedCount === 1) {
        const entry = store.selectedEntries[0]
        if (!entry) return
        event.preventDefault()
        if (!entryPermissions(entry).writable) {
          store.notify('无权限')
          return
        }
        startRename(entry.path, entry.name)
      } else if (store.selectedCount > 1) {
        event.preventDefault()
        startBatchRename()
      }
      return
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (store.selectedCount > 0) {
        event.preventDefault()
        askDeleteSelection()
      }
      return
    }

    if (event.key === 'Enter') {
      if (store.selectedCount === 1) {
        event.preventDefault()
        void openEntry(store.selectedEntries[0])
      }
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

  return {
    contextMenu,
    prompt,
    confirm,
    property,
    previews,
    lightbox,
    upload,
    extract,
    batchRename,
    directoryPicker,
    batchProperty,
    busy,
    hasClipboard,
    propertyEntry,
    openContextMenu,
    closeContextMenu,
    openEntry,
    openPreview,
    closePreview,
    closeAllPreviews,
    closeLightbox,
    handleLightboxError,
    startNewFolder,
    startNewFile,
    startRename,
    startRenameEntry,
    confirmPrompt,
    closePrompt,
    askDeleteSelection,
    cancelConfirm,
    executeDelete,
    copySelection,
    cutSelection,
    pasteTo,
    downloadEntry,
    openPropertyPanel,
    closeProperties,
    openSelectedProperties,
    startBatchRename,
    cancelBatchRename,
    executeBatchRename,
    startCopyTo,
    startMoveTo,
    cancelDirectoryPicker,
    executeCopyTo,
    executeMoveTo,
    openBatchProperties,
    closeBatchProperties,
    refreshCurrent,
    uploadFiles,
    startExtract,
    closeExtract,
    confirmExtract
  }
}
