<template>
  <div
    v-if="visible"
    ref="menuRef"
    class="kexplorer-context-menu"
    data-testid="context-menu"
    :style="{ left: `${left}px`, top: `${top}px` }"
    @mousedown.stop
    @contextmenu.prevent
  >
    <template v-if="isDir">
      <button type="button" class="context-menu-item" data-testid="menu-open" @click="chooseOpen">
        <i class="ri-folder-open-line" aria-hidden="true"></i>
        <span>打开</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-new-folder" @click="chooseNewFolder">
        <i class="ri-folder-add-line" aria-hidden="true"></i>
        <span>新建文件夹</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-new-file" @click="chooseNewFile">
        <i class="ri-file-add-line" aria-hidden="true"></i>
        <span>新建文件</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-rename" @click="chooseRename">
        <i class="ri-edit-line" aria-hidden="true"></i>
        <span>重命名</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-copy" @click="chooseCopy">
        <i class="ri-file-copy-line" aria-hidden="true"></i>
        <span>复制</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-cut" @click="chooseCut">
        <i class="ri-scissors-cut-line" aria-hidden="true"></i>
        <span>剪切</span>
      </button>
      <button
        v-if="hasClipboard"
        type="button"
        class="context-menu-item"
        data-testid="menu-paste"
        @click="choosePaste"
      >
        <i class="ri-clipboard-line" aria-hidden="true"></i>
        <span>粘贴</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item danger" data-testid="menu-delete" @click="chooseDelete">
        <i class="ri-delete-bin-line" aria-hidden="true"></i>
        <span>删除</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-props" @click="chooseProperties">
        <i class="ri-information-line" aria-hidden="true"></i>
        <span>属性</span>
      </button>
    </template>

    <template v-else-if="entry">
      <button type="button" class="context-menu-item" data-testid="menu-open" @click="chooseOpen">
        <i class="ri-file-text-line" aria-hidden="true"></i>
        <span>打开 / 预览</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-edit" @click="chooseEdit">
        <i class="ri-edit-box-line" aria-hidden="true"></i>
        <span>编辑</span>
      </button>
      <button
        v-if="isArchive"
        type="button"
        class="context-menu-item"
        data-testid="menu-extract"
        @click="chooseExtract"
      >
        <i class="ri-file-zip-fill" aria-hidden="true"></i>
        <span>解压到…</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-download" @click="chooseDownload">
        <i class="ri-download-2-line" aria-hidden="true"></i>
        <span>下载</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-rename" @click="chooseRename">
        <i class="ri-edit-line" aria-hidden="true"></i>
        <span>重命名</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-copy" @click="chooseCopy">
        <i class="ri-file-copy-line" aria-hidden="true"></i>
        <span>复制</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-cut" @click="chooseCut">
        <i class="ri-scissors-cut-line" aria-hidden="true"></i>
        <span>剪切</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item danger" data-testid="menu-delete" @click="chooseDelete">
        <i class="ri-delete-bin-line" aria-hidden="true"></i>
        <span>删除</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-props" @click="chooseProperties">
        <i class="ri-information-line" aria-hidden="true"></i>
        <span>属性</span>
      </button>
    </template>

    <template v-else>
      <button type="button" class="context-menu-item" data-testid="menu-new-folder" @click="chooseNewFolder">
        <i class="ri-folder-add-line" aria-hidden="true"></i>
        <span>新建文件夹</span>
      </button>
      <button type="button" class="context-menu-item" data-testid="menu-new-file" @click="chooseNewFile">
        <i class="ri-file-add-line" aria-hidden="true"></i>
        <span>新建文件</span>
      </button>
      <button
        v-if="hasClipboard"
        type="button"
        class="context-menu-item"
        data-testid="menu-paste"
        @click="choosePaste"
      >
        <i class="ri-clipboard-line" aria-hidden="true"></i>
        <span>粘贴</span>
      </button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item" data-testid="menu-refresh" @click="chooseRefresh">
        <i class="ri-refresh-line" aria-hidden="true"></i>
        <span>刷新</span>
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { FileEntry } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import { isEmbedded } from '@/api/client'
import { isArchiveName } from '@/utils/archive'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  entry: FileEntry | null
  hasClipboard: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open', entry: FileEntry): void
  (e: 'edit', entry: FileEntry): void
  (e: 'extract', entry: FileEntry): void
  (e: 'download', entry: FileEntry): void
  (e: 'rename', entry: FileEntry): void
  (e: 'copy'): void
  (e: 'cut'): void
  (e: 'paste', dest: string): void
  (e: 'delete'): void
  (e: 'properties', entry: FileEntry): void
  (e: 'new-folder', dir: string): void
  (e: 'new-file', dir: string): void
  (e: 'refresh'): void
}>()

const store = useExplorerStore()
const menuRef = ref<HTMLElement | null>(null)
const left = ref(props.x)
const top = ref(props.y)

const isDir = computed(() => props.entry?.isDir === true)
const isArchive = computed(() => props.entry !== null && !props.entry.isDir && isArchiveName(props.entry.name))

const pasteDest = computed(() => (props.entry?.isDir ? props.entry.path : store.currentPath))

function positionMenu(): void {
  const el = menuRef.value
  if (!el) return
  const margin = 8
  const rect = el.getBoundingClientRect()
  const bounds = isEmbedded()
    ? el.closest('.kexplorer-root-container')?.getBoundingClientRect() ?? null
    : null
  const viewportWidth = bounds?.width ?? window.innerWidth
  const viewportHeight = bounds?.height ?? window.innerHeight
  let x = props.x - (bounds?.left ?? 0)
  let y = props.y - (bounds?.top ?? 0)
  if (x + rect.width + margin > viewportWidth) {
    x = Math.max(margin, viewportWidth - rect.width - margin)
  }
  if (y + rect.height + margin > viewportHeight) {
    y = Math.max(margin, viewportHeight - rect.height - margin)
  }
  left.value = x
  top.value = y
}

function onScroll(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

function onDocumentMouseDown(): void {
  emit('close')
}

function addListeners(): void {
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('mousedown', onDocumentMouseDown)
  window.addEventListener('resize', positionMenu)
}

function removeListeners(): void {
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mousedown', onDocumentMouseDown)
  window.removeEventListener('resize', positionMenu)
}

watch(
  () => [props.visible, props.x, props.y],
  async () => {
    if (!props.visible) return
    left.value = props.x
    top.value = props.y
    await nextTick()
    positionMenu()
  },
  { immediate: true }
)

watch(
  () => props.visible,
  (visible) => {
    if (visible) addListeners()
    else removeListeners()
  },
  { immediate: true }
)

onBeforeUnmount(removeListeners)

function chooseOpen(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('open', entry)
}

function chooseDownload(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('download', entry)
}

function chooseEdit(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('edit', entry)
}

function chooseExtract(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('extract', entry)
}

function chooseRename(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('rename', entry)
}

function chooseCopy(): void {
  emit('close')
  emit('copy')
}

function chooseCut(): void {
  emit('close')
  emit('cut')
}

function choosePaste(): void {
  const dest = pasteDest.value
  emit('close')
  emit('paste', dest)
}

function chooseDelete(): void {
  emit('close')
  emit('delete')
}

function chooseProperties(): void {
  if (!props.entry) return
  const entry = props.entry
  emit('close')
  emit('properties', entry)
}

function chooseNewFolder(): void {
  const dir = props.entry?.isDir ? props.entry.path : store.currentPath
  emit('close')
  emit('new-folder', dir)
}

function chooseNewFile(): void {
  const dir = props.entry?.isDir ? props.entry.path : store.currentPath
  emit('close')
  emit('new-file', dir)
}

function chooseRefresh(): void {
  emit('close')
  emit('refresh')
}
</script>
