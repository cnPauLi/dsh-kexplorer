<template>
  <div v-if="visible" class="kexplorer-dialog-mask" @click.self="onCancel">
    <section
      class="kexplorer-dialog kexplorer-dialog-batch-rename"
      data-testid="dialog-batch-rename"
      role="dialog"
      aria-modal="true"
      aria-label="批量重命名"
      @mousedown.stop
      @keydown.esc.stop.prevent="onCancel"
    >
      <header class="kexplorer-dialog-head">批量重命名（{{ rows.length }} 项）</header>
      <div class="kexplorer-dialog-body">
        <div
          v-if="failures.length"
          class="batch-rename-failures"
          data-testid="batch-rename-errors"
          role="alert"
        >
          <p>以下条目重命名失败：</p>
          <ul>
            <li v-for="(failure, index) in failures" :key="index">
              {{ failure.name }}：{{ failure.message }}
            </li>
          </ul>
        </div>

        <div class="batch-rename-list">
          <div
            v-for="(row, index) in rows"
            :key="row.path"
            class="batch-rename-row"
            data-testid="batch-rename-row"
            :data-path="row.path"
          >
            <span class="batch-rename-original" :title="row.originalName">
              <i :class="row.isDir ? 'ri-folder-line' : 'ri-file-line'" aria-hidden="true"></i>
              <span>{{ row.originalName }}</span>
            </span>
            <span class="batch-rename-arrow" aria-hidden="true">→</span>
            <input
              v-model="row.name"
              class="kexplorer-input"
              data-testid="batch-rename-input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :disabled="busy"
              :aria-label="`新名称：${row.originalName}`"
              :aria-invalid="rowError(index) ? 'true' : undefined"
            />
            <span
              v-if="rowError(index)"
              class="batch-rename-error"
              data-testid="batch-rename-row-error"
            >
              {{ rowError(index) }}
            </span>
          </div>
        </div>

        <p class="batch-rename-hint">
          名称不能为空、不能包含 / 或控制字符，批内及同级不能重名。
        </p>
      </div>
      <footer class="kexplorer-dialog-foot">
        <button
          type="button"
          class="kexplorer-btn"
          data-testid="batch-rename-cancel"
          :disabled="busy"
          @click="onCancel"
        >
          取消
        </button>
        <button
          type="button"
          class="kexplorer-btn primary"
          data-testid="batch-rename-confirm"
          :disabled="!canConfirm"
          @click="onConfirm"
        >
          {{ busy ? '正在重命名…' : '开始重命名' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

interface BatchRenameRow {
  path: string
  name: string
  originalName: string
  isDir: boolean
}

const props = defineProps<{
  visible: boolean
  items: BatchRenameRow[]
  siblingNames: string[]
  busy: boolean
  failures: { name: string; message: string }[]
}>()

const emit = defineEmits<{
  (e: 'confirm', rows: { path: string; name: string }[]): void
  (e: 'cancel'): void
}>()

const rows = ref<BatchRenameRow[]>([])

watch(
  () => [props.visible, props.items] as const,
  ([visible, items]) => {
    if (!visible) {
      rows.value = []
      return
    }
    rows.value = items.map((item) => ({
      path: item.path,
      name: item.name,
      originalName: item.originalName,
      isDir: item.isDir
    }))
  },
  { immediate: true }
)

const siblingSet = computed(() => new Set(props.siblingNames.map((name) => name.toLowerCase())))

const nameCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const row of rows.value) {
    const name = row.name.trim()
    if (!name) continue
    const key = name.toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
})

function rowError(index: number): string {
  const row = rows.value[index]
  if (!row) return ''
  const name = row.name.trim()
  if (!name) return '名称不能为空'
  if (name === '.' || name === '..') return '不能使用 . 或 ..'
  if (name.includes('/') || name.includes('\\')) return '名称不能包含 / 或 \\'
  if (/[\u0000-\u001f\u007f]/.test(name)) return '名称不能包含控制字符'
  if ((nameCounts.value.get(name.toLowerCase()) ?? 0) > 1) return '批内名称重复'
  if (siblingSet.value.has(name.toLowerCase())) return '同级已存在同名项'
  return ''
}

const hasErrors = computed(() => rows.value.some((_, index) => rowError(index) !== ''))

const changedCount = computed(
  () => rows.value.filter((row) => row.name.trim() !== row.originalName).length
)

const canConfirm = computed(
  () => !props.busy && !hasErrors.value && changedCount.value > 0
)

function onConfirm(): void {
  if (!canConfirm.value) return
  emit(
    'confirm',
    rows.value.map((row) => ({ path: row.path, name: row.name.trim() }))
  )
}

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}
</script>
