<template>
  <div class="editor-tree-node-wrap">
    <button
      ref="nodeRef"
      type="button"
      class="editor-tree-node"
      :class="{ active: isActive, expanded: entry.isDir && expanded }"
      :style="{ paddingLeft: `${8 + depth * 14}px` }"
      :data-testid="entry.isDir ? 'editor-tree-directory' : 'editor-tree-file'"
      :data-path="entry.path"
      :data-depth="depth"
      :aria-expanded="entry.isDir ? expanded : undefined"
      :title="entry.path"
      @click="selectNode"
    >
      <span class="editor-tree-arrow" aria-hidden="true">
        <i v-if="entry.isDir && loading" class="ri-loader-4-line editor-tree-spin"></i>
        <i
          v-else-if="entry.isDir"
          :class="expanded ? 'ri-arrow-down-s-line' : 'ri-arrow-right-s-line'"
        ></i>
      </span>
      <i
        class="editor-tree-icon kexplorer-file-icon"
        :class="[entryIcon.className, `tone-${entryIcon.tone}`]"
        aria-hidden="true"
      ></i>
      <span class="editor-tree-label">{{ entry.name }}</span>
    </button>

    <div
      v-if="entry.isDir && (expanded || loaded || loading)"
      v-show="expanded"
      class="editor-tree-children"
    >
      <div
        v-if="loading"
        class="editor-tree-state"
        :style="{ paddingLeft: `${30 + depth * 14}px` }"
        data-testid="editor-tree-loading"
      >
        加载中…
      </div>
      <div
        v-else-if="loadError"
        class="editor-tree-state editor-tree-error"
        :style="{ paddingLeft: `${30 + depth * 14}px` }"
        :data-path="entry.path"
        data-testid="editor-tree-error"
      >
        <span :title="loadError">{{ loadError }}</span>
        <button type="button" @click="loadChildren">重试</button>
      </div>
      <div
        v-else-if="loaded && children.length === 0"
        class="editor-tree-state"
        :style="{ paddingLeft: `${30 + depth * 14}px` }"
      >
        空目录
      </div>
      <template v-else>
        <EditorTreeNode
          v-for="child in children"
          :key="child.path"
          :entry="child"
          :depth="depth + 1"
          :active-path="activePath"
          @open="emit('open', $event)"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '@/api/client'
import type { FileEntry } from '@/api/types'
import { iconForEntry } from '@/utils/icon'

defineOptions({ name: 'EditorTreeNode' })

const props = withDefaults(
  defineProps<{
    entry: FileEntry
    depth: number
    activePath?: string
    initiallyExpanded?: boolean
  }>(),
  {
    activePath: '',
    initiallyExpanded: false
  }
)

const emit = defineEmits<{
  (e: 'open', path: string): void
}>()

const expanded = ref(false)
const loading = ref(false)
const loaded = ref(false)
const children = ref<FileEntry[]>([])
const loadError = ref('')
const nodeRef = ref<HTMLButtonElement | null>(null)
let loadVersion = 0

const isActive = computed(() => !props.entry.isDir && props.activePath === props.entry.path)
const entryIcon = computed(() => iconForEntry(props.entry))

function isPathAncestor(parent: string, child: string): boolean {
  if (!child) return false
  if (parent === '/') return child.startsWith('/')
  return child === parent || child.startsWith(`${parent}/`)
}

async function revealActive(): Promise<void> {
  const path = props.activePath
  if (!path) return
  if (props.entry.isDir) {
    if (!isPathAncestor(props.entry.path, path) || props.entry.path === path) return
    if (!expanded.value) expanded.value = true
    if (!loaded.value && !loading.value) await loadChildren()
    return
  }
  if (!isActive.value) return
  await nextTick()
  const scroll = (): void => {
    const el = nodeRef.value
    if (!el || el.offsetParent === null) return
    el.scrollIntoView({ block: 'nearest' })
  }
  scroll()
  if (nodeRef.value?.offsetParent === null) {
    requestAnimationFrame(() => {
      scroll()
    })
  }
}

async function loadChildren(): Promise<void> {
  if (!props.entry.isDir || loading.value) return
  const version = ++loadVersion
  loading.value = true
  loadError.value = ''
  try {
    const response = await api.list(props.entry.path)
    if (version !== loadVersion) return
    children.value = Array.isArray(response.entries) ? response.entries : []
    loaded.value = true
  } catch (error) {
    if (version !== loadVersion) return
    loaded.value = false
    loadError.value = error instanceof Error && error.message ? error.message : '目录加载失败'
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

function selectNode(): void {
  if (!props.entry.isDir) {
    emit('open', props.entry.path)
    return
  }
  expanded.value = !expanded.value
  if (expanded.value && !loaded.value && !loading.value) void loadChildren()
}

onMounted(() => {
  if (props.initiallyExpanded && props.entry.isDir) {
    expanded.value = true
    void loadChildren()
  }
})

watch(
  () => props.activePath,
  () => {
    void revealActive()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  loadVersion += 1
})
</script>
