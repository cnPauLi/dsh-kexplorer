<template>
  <div class="file-list-wrap">
    <div
      class="file-list"
      :class="[viewClass, { 'drag-over': dragOver }]"
      data-testid="file-list"
      role="listbox"
      aria-multiselectable="true"
      @click.self="store.clearSelection()"
      @contextmenu.prevent="onBlankContext"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent="onDragOver"
      @dragleave="onDragLeave"
      @drop.prevent="onDrop"
    >
      <div v-if="isList" class="file-list-head">
        <span class="file-head-cell head-icon"></span>
        <button type="button" class="file-head-cell head-sort" @click="store.setSort('name')">
          <span>名称</span>
          <i v-if="store.sortKey === 'name'" :class="sortIcon" aria-hidden="true"></i>
        </button>
        <button type="button" class="file-head-cell head-sort" @click="store.setSort('size')">
          <span>大小</span>
          <i v-if="store.sortKey === 'size'" :class="sortIcon" aria-hidden="true"></i>
        </button>
        <button type="button" class="file-head-cell head-sort" @click="store.setSort('mtime')">
          <span>修改时间</span>
          <i v-if="store.sortKey === 'mtime'" :class="sortIcon" aria-hidden="true"></i>
        </button>
      </div>

      <div v-if="store.loading" class="file-list-state">加载中…</div>
      <div v-else-if="store.loadError" class="file-list-state">
        <p>{{ store.loadError }}</p>
        <button type="button" class="kexplorer-btn" @click="store.refresh()">重试</button>
      </div>
      <div v-else-if="store.entries.length === 0" class="file-list-state">此文件夹为空</div>
      <div v-else-if="store.visibleEntries.length === 0" class="file-list-state">没有匹配的文件</div>
      <template v-else>
        <FileItem
          v-for="entry in store.visibleEntries"
          :key="entry.path"
          :entry="entry"
          :selected="store.selectedPaths.includes(entry.path)"
          :list="isList"
          @select="onSelect"
          @open="onOpen"
          @contextmenu="onItemContext"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FileEntry } from '@/api/types'
import FileItem from './FileItem.vue'
import { useExplorerStore } from '@/stores/explorer'

interface ContextMenuPayload {
  entry: FileEntry | null
  event: MouseEvent
}

const emit = defineEmits<{
  (e: 'open', entry: FileEntry): void
  (e: 'contextmenu', payload: ContextMenuPayload): void
  (e: 'drop-files', files: File[]): void
}>()

const store = useExplorerStore()

const dragOver = ref(false)
let dragDepth = 0

const isList = computed(() => store.viewMode === 'list')

const viewClass = computed(() => {
  if (store.viewMode === 'icon') return 'file-list-icon'
  if (store.viewMode === 'split') return 'file-list-split'
  return 'file-list-list'
})

const sortIcon = computed(() => (store.sortOrder === 'asc' ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'))

function onSelect(payload: { entry: FileEntry; event: MouseEvent }): void {
  store.toggleSelect(payload.entry.path, {
    ctrl: payload.event.ctrlKey || payload.event.metaKey,
    shift: payload.event.shiftKey
  })
}

function onOpen(entry: FileEntry): void {
  emit('open', entry)
}

function onItemContext(payload: { entry: FileEntry; event: MouseEvent }): void {
  if (!store.selectedPaths.includes(payload.entry.path)) {
    store.toggleSelect(payload.entry.path)
  }
  emit('contextmenu', { entry: payload.entry, event: payload.event })
}

function onBlankContext(event: MouseEvent): void {
  if (store.selectedCount > 0) store.clearSelection()
  emit('contextmenu', { entry: null, event })
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

function onDragEnter(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth += 1
  dragOver.value = true
}

function onDragOver(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(event: DragEvent): void {
  if (!hasFiles(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragOver.value = false
}

function onDrop(event: DragEvent): void {
  dragDepth = 0
  dragOver.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length) emit('drop-files', files)
}
</script>
