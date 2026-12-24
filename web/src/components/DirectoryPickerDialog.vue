<template>
  <div v-if="visible" class="kexplorer-dialog-mask" @click.self="onCancel">
    <section
      class="kexplorer-dialog kexplorer-dialog-directory-picker"
      data-testid="dialog-directory-picker"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      @mousedown.stop
      @keydown.esc.stop.prevent="onCancel"
    >
      <header class="kexplorer-dialog-head">{{ title }} · 选择目标目录</header>
      <div class="kexplorer-dialog-body">
        <p class="kexplorer-field-label">目标目录</p>
        <div class="picker-path">
          <button
            type="button"
            class="kexplorer-btn picker-up"
            data-testid="picker-up"
            :disabled="!parentPath || loading"
            @click="goUp"
          >
            <i class="ri-arrow-up-line" aria-hidden="true"></i>
            <span>上一级</span>
          </button>
          <span class="picker-current" data-testid="picker-current-path" :title="currentPath">
            {{ currentPath }}
          </span>
          <button
            type="button"
            class="kexplorer-btn picker-root"
            data-testid="picker-root"
            :disabled="currentPath === '/' || loading"
            @click="load('/')"
          >
            根目录
          </button>
        </div>

        <div class="picker-list" role="listbox" aria-label="子目录">
          <div v-if="loading" class="picker-state">加载中…</div>
          <div v-else-if="loadError" class="picker-state picker-error">{{ loadError }}</div>
          <div v-else-if="!dirs.length" class="picker-state">此目录下没有子目录</div>
          <template v-else>
            <button
              v-for="dir in dirs"
              :key="dir.path"
              type="button"
              class="picker-item"
              data-testid="picker-dir"
              :data-path="dir.path"
              @click="openDir(dir)"
            >
              <i class="ri-folder-line" aria-hidden="true"></i>
              <span class="picker-item-name">{{ dir.name }}</span>
              <i class="ri-arrow-right-s-line picker-item-arrow" aria-hidden="true"></i>
            </button>
          </template>
        </div>

        <p
          v-if="invalidReason"
          class="picker-hint picker-error"
          data-testid="picker-hint"
          role="alert"
        >
          {{ invalidReason }}
        </p>
        <p v-else class="picker-hint">
          将{{ purpose === 'copy' ? '复制' : '移动' }} {{ sources.length }} 项到此处。
        </p>
      </div>
      <footer class="kexplorer-dialog-foot">
        <button
          type="button"
          class="kexplorer-btn"
          data-testid="picker-cancel"
          :disabled="busy"
          @click="onCancel"
        >
          取消
        </button>
        <button
          type="button"
          class="kexplorer-btn primary"
          data-testid="picker-confirm"
          :disabled="!canConfirm"
          @click="onConfirm"
        >
          {{ busy ? '正在处理…' : (purpose === 'copy' ? '复制到此处' : '移动到此处') }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api } from '@/api/client'
import type { FileEntry } from '@/api/types'
import type { DirectoryPickerSource } from '@/composables/useFileActions'
import { entryPermissions, isSameOrInside } from '@/utils/selection'

const props = defineProps<{
  visible: boolean
  purpose: 'copy' | 'move'
  sources: DirectoryPickerSource[]
  initialPath: string
  busy: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm', dest: string): void
  (e: 'cancel'): void
}>()

const currentPath = ref('/')
const parentPath = ref<string | null>(null)
const dirs = ref<FileEntry[]>([])
const loading = ref(false)
const loadError = ref('')
const writable = ref(true)
let loadSeq = 0

const title = computed(() => (props.purpose === 'copy' ? '复制到…' : '移动到…'))

const invalidReason = computed(() => {
  if (loading.value) return ''
  if (loadError.value) return loadError.value
  if (!writable.value) return '目标目录不可写'
  for (const source of props.sources) {
    if (isSameOrInside(source.path, currentPath.value)) {
      return '不能选择源目录自身或其子目录'
    }
  }
  return ''
})

const canConfirm = computed(
  () =>
    !props.busy &&
    !loading.value &&
    !loadError.value &&
    !invalidReason.value &&
    Boolean(currentPath.value)
)

async function load(path: string): Promise<void> {
  loadSeq += 1
  const seq = loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const [list, info] = await Promise.all([api.list(path), api.info(path)])
    if (seq !== loadSeq) return
    currentPath.value = list.path || path
    parentPath.value = list.parent ?? null
    dirs.value = list.entries.filter((entry) => entry.isDir)
    writable.value = info.writable && entryPermissions(info.entry).writable
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = err instanceof Error ? err.message : '读取目录失败'
    dirs.value = []
    parentPath.value = null
    writable.value = false
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

watch(
  () => [props.visible, props.initialPath] as const,
  ([visible, initialPath]) => {
    if (!visible) return
    currentPath.value = initialPath || '/'
    parentPath.value = null
    dirs.value = []
    loadError.value = ''
    void load(currentPath.value)
  },
  { immediate: true }
)

function goUp(): void {
  if (!parentPath.value || loading.value) return
  void load(parentPath.value)
}

function openDir(dir: FileEntry): void {
  if (loading.value) return
  void load(dir.path)
}

function onConfirm(): void {
  if (!canConfirm.value) return
  emit('confirm', currentPath.value)
}

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}
</script>
