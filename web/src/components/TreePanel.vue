<template>
  <div class="tree">
    <div class="tree-header">
      <i class="ri-list-check-2" aria-hidden="true"></i>
      <span>目录树</span>
    </div>
    <div class="tree-content">
      <TreeNode :path="store.rootPath" :depth="0" />
    </div>
  </div>
</template>

<script setup lang="ts">
import TreeNode from './TreeNode.vue'
import { useExplorerStore } from '@/stores/explorer'

const store = useExplorerStore()
</script>
