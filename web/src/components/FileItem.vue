<template>
  <div
    class="file-item"
    :class="{ selected, 'file-item-line': list, 'is-dir': entry.isDir }"
    :data-path="entry.path"
    :data-name="entry.name"
    :title="entry.name"
    data-testid="file-item"
    role="option"
    :aria-selected="selected"
    tabindex="0"
    @click="onClick"
    @dblclick="onDoubleClick"
    @contextmenu.prevent="onContextMenu"
    @keydown="onKeydown"
  >
    <i
      class="file-ico kexplorer-file-icon"
      :class="[entryIcon.className, `tone-${entryIcon.tone}`]"
      aria-hidden="true"
    ></i>
    <div class="file-meta">
      <span class="file-name">{{ entry.name }}</span>
      <span class="file-size">{{ entry.isDir ? '—' : formatSize(entry.size) }}</span>
      <span class="file-mtime">{{ formatTime(entry.mtime) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { FileEntry } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import { iconForEntry } from '@/utils/icon'

const props = defineProps<{
  entry: FileEntry
  selected: boolean
  list: boolean
}>()

const store = useExplorerStore()

const emit = defineEmits<{
  (e: 'select', payload: { entry: FileEntry; event: MouseEvent }): void
  (e: 'open', entry: FileEntry): void
  (e: 'contextmenu', payload: { entry: FileEntry; event: MouseEvent }): void
}>()

const entryIcon = computed(() => iconForEntry(props.entry))

function onClick(event: MouseEvent): void {
  emit('select', { entry: props.entry, event })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  emit('select', { entry: props.entry, event: event as unknown as MouseEvent })
  if (event.key === 'Enter') {
    if (props.entry.isDir) void store.navigate(props.entry.path)
    else emit('open', props.entry)
  }
}

function onDoubleClick(): void {
  if (props.entry.isDir) {
    void store.navigate(props.entry.path)
  } else {
    emit('open', props.entry)
  }
}

function onContextMenu(event: MouseEvent): void {
  event.stopPropagation()
  emit('contextmenu', { entry: props.entry, event })
}

function formatSize(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '—'
  if (size < 1024) return `${size} B`
  const units = ['B', 'KB', 'MB', 'GB']
  let value = size
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTime(mtime: number): string {
  if (!mtime) return '—'
  const date = new Date(mtime)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
</script>
