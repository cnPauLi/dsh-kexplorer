<template>
  <div class="tree-node-wrap">
    <div
      class="tree-node"
      :class="{ active: isActive }"
      :style="{ paddingLeft: `${6 + depth * 14}px` }"
      :data-path="path"
      :title="path"
      data-testid="tree-node"
      @click="onOpen"
    >
      <span class="tree-arrow" @click.stop="onToggle">
        <i v-if="loading" class="ri-loader-line-4 tree-spin" aria-hidden="true"></i>
        <i
          v-else-if="hasChildren || !loaded"
          :class="expanded ? 'ri-arrow-down-s-line' : 'ri-arrow-right-s-line'"
          aria-hidden="true"
        ></i>
      </span>
      <i :class="isRoot ? 'ri-folder-line-2' : 'ri-folder-line-3'" class="tree-ico" aria-hidden="true"></i>
      <span class="tree-label" @dblclick.stop="onToggleDouble">{{ label }}</span>
    </div>

    <div v-if="loading" class="tree-loading" :style="{ paddingLeft: `${28 + depth * 14}px` }">加载中…</div>

    <template v-if="expanded && !loading">
      <TreeNode
        v-for="child in node?.children || []"
        :key="child"
        :path="child"
        :depth="depth + 1"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useExplorerStore } from '@/stores/explorer'

defineOptions({ name: 'TreeNode' })

const props = defineProps<{
  path: string
  depth: number
}>()

const store = useExplorerStore()

const node = computed(() => store.treeNodes[props.path])
const loaded = computed(() => node.value?.loaded ?? false)
const loading = computed(() => node.value?.loading ?? false)
const expanded = computed(() => node.value?.expanded ?? false)
const hasChildren = computed(() => (node.value?.children.length ?? 0) > 0)
const isRoot = computed(() => props.path === store.rootPath)
const isActive = computed(() => store.currentPath === props.path)
const label = computed(() => {
  if (isRoot.value) return '全部文件'
  const parts = props.path.split('/').filter(Boolean)
  return parts[parts.length - 1] || props.path
})

function onOpen(): void {
  void store.navigate(props.path)
}

function onToggle(): void {
  void store.toggleTreeExpand(props.path)
}

function onToggleDouble(): void {
  void store.toggleTreeExpand(props.path)
}
</script>
