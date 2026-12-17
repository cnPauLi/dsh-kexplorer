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
        <button type="button" class="kexplorer-btn" data-testid="confirm-cancel" @click="onCancel">取消</button>
        <button type="button" class="kexplorer-btn danger" data-testid="confirm-ok" @click="onConfirm">{{ confirmText }}</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  visible: boolean
  title: string
  message: string
  confirmText?: string
}>(), {
  confirmText: '删除'
})

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

function onConfirm(): void {
  emit('confirm')
}

function onCancel(): void {
  emit('cancel')
}
</script>
