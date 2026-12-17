<template>
  <div class="kexplorer-browser">
    <aside v-if="showTree" class="kexplorer-sidebar">
      <TreePanel />
    </aside>
    <div class="kexplorer-browser-main">
      <PathBar />
      <Toolbar
        v-if="showToolbar"
        @upload="emit('upload')"
        @new-folder="emit('new-folder')"
        @new-file="emit('new-file')"
        @props="emit('props')"
      />
      <FileList
        @open="emit('open', $event)"
        @contextmenu="emit('contextmenu', $event)"
        @drop-files="emit('drop-files', $event)"
      />
      <StatusBar v-if="showStatusBar" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { FileEntry } from '@/api/types'
import TreePanel from './TreePanel.vue'
import PathBar from './PathBar.vue'
import Toolbar from './Toolbar.vue'
import FileList from './FileList.vue'
import StatusBar from './StatusBar.vue'

interface FileContextMenuPayload {
  entry: FileEntry | null
  event: MouseEvent
}

withDefaults(
  defineProps<{
    showTree?: boolean
    showToolbar?: boolean
    showStatusBar?: boolean
  }>(),
  {
    showTree: true,
    showToolbar: true,
    showStatusBar: true
  }
)

const emit = defineEmits<{
  (e: 'upload'): void
  (e: 'new-folder'): void
  (e: 'new-file'): void
  (e: 'props'): void
  (e: 'open', entry: FileEntry): void
  (e: 'contextmenu', payload: FileContextMenuPayload): void
  (e: 'drop-files', files: File[]): void
}>()
</script>
