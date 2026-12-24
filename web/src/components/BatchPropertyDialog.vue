<template>
  <div v-if="entries.length" class="kexplorer-dialog-mask" @click.self="emit('close')">
    <section
      class="kexplorer-dialog property-panel batch-property-panel"
      data-testid="batch-property-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="多选属性"
      @mousedown.stop
      @keydown.esc.stop.prevent="emit('close')"
    >
      <header class="kexplorer-dialog-head">
        <span>属性（{{ totalCount }} 项）</span>
        <button type="button" class="kexplorer-dialog-close" title="关闭" @click="emit('close')">
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </header>

      <div class="kexplorer-dialog-body property-body">
        <dl class="property-list">
          <dt>总项数</dt>
          <dd data-testid="batch-prop-count">{{ totalCount }}</dd>
          <dt>文件 / 文件夹</dt>
          <dd data-testid="batch-prop-kinds">
            {{ fileCount }} 个文件，{{ folderCount }} 个文件夹
          </dd>
          <dt>总大小</dt>
          <dd data-testid="batch-prop-size">{{ formatSize(totalSize) }}</dd>
          <dt>所在目录</dt>
          <dd class="property-path">{{ store.currentPath }}</dd>
          <dt>权限</dt>
          <dd data-testid="batch-prop-perm">{{ readableText }} / {{ permissionText }}</dd>
        </dl>
      </div>

      <footer class="kexplorer-dialog-foot">
        <button type="button" class="kexplorer-btn" data-testid="batch-prop-close" @click="emit('close')">
          关闭
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { FileEntry } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import { formatSize } from '@/utils/format'
import { entryPermissions } from '@/utils/selection'

const props = defineProps<{
  entries: FileEntry[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const store = useExplorerStore()

const totalCount = computed(() => props.entries.length)
const fileEntries = computed(() => props.entries.filter((entry) => !entry.isDir))
const fileCount = computed(() => fileEntries.value.length)
const folderCount = computed(() => totalCount.value - fileCount.value)
const totalSize = computed(() =>
  fileEntries.value.reduce(
    (sum, entry) => sum + (Number.isFinite(entry.size) ? entry.size : 0),
    0
  )
)

const permissions = computed(() => props.entries.map((entry) => entryPermissions(entry)))

const readableText = computed(() => {
  const list = permissions.value
  const count = list.filter((item) => item.readable).length
  if (count === list.length) return '全部可读'
  if (count === 0) return '全部不可读'
  return `${count} 项可读，${list.length - count} 项不可读`
})

const permissionText = computed(() => {
  const list = permissions.value
  const count = list.filter((item) => item.writable).length
  if (count === list.length) return '全部可写'
  if (count === 0) return '全部只读'
  return `${count} 项可写，${list.length - count} 项只读`
})
</script>
