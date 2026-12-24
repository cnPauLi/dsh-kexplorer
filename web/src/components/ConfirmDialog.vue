<template>
  <div v-if="visible" class="kexplorer-dialog-mask" @click.self="onCancel">
    <section
      class="kexplorer-dialog kexplorer-dialog-confirm"
      data-testid="dialog-confirm"
      role="alertdialog"
      aria-modal="true"
      :aria-label="title"
      @mousedown.stop
    >
      <header class="kexplorer-dialog-head">{{ title }}</header>
      <div class="kexplorer-dialog-body">
        <p class="kexplorer-dialog-message">{{ message }}</p>
      </div>
      <footer class="kexplorer-dialog-foot">
        <button type="button" class="kexplorer-btn" data-testid="confirm-cancel" :disabled="busy" @click="onCancel">取消</button>
        <button type="button" class="kexplorer-btn danger" data-testid="confirm-ok" :disabled="busy" @click="onConfirm">{{ confirmText }}</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{
  visible: boolean
  title: string
  message: string
  confirmText?: string
  busy?: boolean
}>(), {
  confirmText: '删除',
  busy: false
})

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

function onConfirm(): void {
  if (props.busy) return
  emit('confirm')
}

function onCancel(): void {
  if (props.busy) return
  emit('cancel')
}
</script>
