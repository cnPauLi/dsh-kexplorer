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

</script>
