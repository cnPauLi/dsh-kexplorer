<template>
  <div v-if="visible" class="kexplorer-dialog-mask" @click.self="onCancel">
    <section
      class="kexplorer-dialog kexplorer-dialog-prompt"
      data-testid="dialog-prompt"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      @mousedown.stop
    >
      <header class="kexplorer-dialog-head">{{ title }}</header>
      <div class="kexplorer-dialog-body">
        <label class="kexplorer-field-label" for="kexplorer-prompt-input">{{ label }}</label>
        <input
          id="kexplorer-prompt-input"
          ref="inputRef"
          v-model="value"
          class="kexplorer-input"
          data-testid="prompt-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          @keydown.enter.prevent="onConfirm"
          @keydown.esc.prevent="onCancel"
        />
      </div>
      <footer class="kexplorer-dialog-foot">
        <button type="button" class="kexplorer-btn" data-testid="prompt-cancel" @click="onCancel">取消</button>
        <button
          type="button"
          class="kexplorer-btn primary"
          data-testid="prompt-confirm"
          :disabled="!canConfirm"
          @click="onConfirm"
        >
          {{ confirmText }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

const props = defineProps<{
  visible: boolean
  title: string
  label: string
  initialValue: string
  confirmText: string
}>()

const emit = defineEmits<{
  (e: 'confirm', value: string): void
  (e: 'cancel'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const value = ref(props.initialValue)

const canConfirm = computed(() => value.value.trim().length > 0)

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) return
    value.value = props.initialValue
    await nextTick()
    inputRef.value?.focus()
    inputRef.value?.select()
  },
  { immediate: true }
)

function onConfirm(): void {
  const trimmed = value.value.trim()
  if (!trimmed) {
    inputRef.value?.focus()
    return
  }
  emit('confirm', trimmed)
}

function onCancel(): void {
  emit('cancel')
}
</script>
