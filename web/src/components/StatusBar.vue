<template>
  <footer class="kexplorer-status">
    <span class="status-item">共 {{ store.entries.length }} 项</span>
    <span class="status-item">已选 {{ store.selectedCount }} 项</span>
    <span class="status-path" :title="store.currentPath">{{ store.currentPath }}</span>
    <span class="status-item status-view">{{ viewLabel }}</span>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useExplorerStore } from '@/stores/explorer'

const store = useExplorerStore()

const viewLabel = computed(() => {
  if (store.viewMode === 'icon') return '图标视图'
  if (store.viewMode === 'split') return '分栏视图'
  return '详情视图'
})
</script>
