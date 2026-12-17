<template>
  <div v-if="visible" class="kexplorer-dialog-mask" @click.self="onCancel">
    <section
      class="kexplorer-dialog kexplorer-dialog-extract"
      data-testid="dialog-extract"
      role="dialog"
      aria-modal="true"
      aria-label="解压压缩包"
      @mousedown.stop
    >
      <header class="kexplorer-dialog-head">解压压缩包</header>
      <div class="kexplorer-dialog-body">
        <p class="kexplorer-extract-archive" data-testid="extract-archive">
          <i class="ri-file-zip-fill" aria-hidden="true"></i>
          <span :title="archiveName">{{ archiveName }}</span>
        </p>

        <label class="kexplorer-field-label" for="kexplorer-extract-dest">解压到</label>
        <input
          id="kexplorer-extract-dest"
          ref="inputRef"
          v-model="dest"
          class="kexplorer-input"
          data-testid="extract-dest"
          type="text"
          autocomplete="off"
          spellcheck="false"
          @keydown.enter.prevent="onConfirm"
          @keydown.esc.prevent="onCancel"
        />

        <div class="kexplorer-extract-quick" role="group" aria-label="快速选项">
          <button
            type="button"
            class="kexplorer-btn kexplorer-extract-option"
            :class="{ active: mode === 'current' }"
            :aria-pressed="mode === 'current'"
            data-testid="extract-mode-current"
            @click="chooseCurrent"
          >
            <i class="ri-folder-open-line" aria-hidden="true"></i>
            <span>解压到当前目录</span>
          </button>
          <button
            type="button"
            class="kexplorer-btn kexplorer-extract-option"
            :class="{ active: mode === 'new-folder' }"
            :aria-pressed="mode === 'new-folder'"
            data-testid="extract-mode-folder"
            @click="chooseNewFolder"
          >
            <i class="ri-folder-add-line" aria-hidden="true"></i>
            <span>解压到新文件夹（{{ folderName }}）</span>
          </button>
        </div>

        <fieldset class="kexplorer-extract-conflict">
          <legend class="kexplorer-field-label">同名文件处理</legend>
          <label class="kexplorer-extract-radio">
            <input v-model="conflict" type="radio" value="skip" data-testid="extract-conflict-skip" />
            <span>跳过同名文件</span>
          </label>
          <label class="kexplorer-extract-radio">
            <input
              v-model="conflict"
              type="radio"
              value="overwrite"
              data-testid="extract-conflict-overwrite"
            />
            <span>覆盖同名文件</span>
          </label>
        </fieldset>

        <p class="kexplorer-extract-hint">支持 zip、tar、tar.gz、tgz、gz；压缩包内的符号链接会被忽略。</p>
      </div>
      <footer class="kexplorer-dialog-foot">
        <button
          type="button"
          class="kexplorer-btn"
          data-testid="extract-cancel"
          :disabled="busy"
          @click="onCancel"
        >
          取消
        </button>
        <button
          type="button"
          class="kexplorer-btn primary"
          data-testid="extract-confirm"
          :disabled="busy || !dest.trim()"
          @click="onConfirm"
        >
          {{ busy ? '正在解压…' : '开始解压' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ExtractConflict } from '@/api/types'
import { joinPath } from '@/stores/explorer'
import { extractFolderName } from '@/utils/archive'

const props = defineProps<{
  visible: boolean
  archiveName: string
  currentDir: string
  busy: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm', payload: { dest: string; conflict: ExtractConflict }): void
  (e: 'cancel'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const dest = ref(props.currentDir)
const conflict = ref<ExtractConflict>('skip')

const folderName = computed(() => extractFolderName(props.archiveName || 'archive'))
const newFolderPath = computed(() => joinPath(props.currentDir, folderName.value))
const mode = computed<'current' | 'new-folder' | 'custom'>(() => {
  const value = dest.value.trim()
  if (value === props.currentDir) return 'current'
  if (value === newFolderPath.value) return 'new-folder'
  return 'custom'
})

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) return
    dest.value = props.currentDir
    conflict.value = 'skip'
    await nextTick()
    inputRef.value?.focus()
    inputRef.value?.select()
  },
  { immediate: true }
)

function chooseCurrent(): void {
  dest.value = props.currentDir
}

function chooseNewFolder(): void {
  dest.value = newFolderPath.value
}

function onConfirm(): void {
  if (props.busy) return
  const value = dest.value.trim()
  if (!value) {
    inputRef.value?.focus()
    return
  }
  emit('confirm', { dest: value, conflict: conflict.value })
}

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}
</script>
