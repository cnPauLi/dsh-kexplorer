<template>
  <div class="editor-file-tree" data-testid="editor-file-tree">
    <div class="editor-tree-header">
      <i class="ri-code-s-slash-line" aria-hidden="true"></i>
      <span>代码文件</span>
    </div>
    <div class="editor-tree-content">
      <EditorTreeNode
        :entry="rootEntry"
        :depth="0"
        :active-path="activePath"
        initially-expanded
        @open="openFile"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { FileEntry } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import EditorTreeNode from './EditorTreeNode.vue'

withDefaults(
  defineProps<{
    activePath?: string
  }>(),
  {
    activePath: ''
  }
)

const emit = defineEmits<{
  (e: 'open', path: string): void
}>()

const store = useExplorerStore()
const rootEntry: FileEntry = {
  name: '全部文件',
  path: store.rootPath,
  isDir: true,
  size: 0,
  mtime: 0,
  mode: '',
  ext: '',
  mime: ''
}

function openFile(path: string): void {
  emit('open', path)
}
</script>
