<template></template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { openPhotoSwipe, type LightboxItem } from '@/plugins/preview/photoswipe'

const props = withDefaults(
  defineProps<{
    items: LightboxItem[]
    index?: number
  }>(),
  { index: 0 }
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'error', error: Error): void
}>()

let disposed = false
let closeSession: (() => void) | undefined
const abortController = new AbortController()

onMounted(async () => {
  try {
    const close = await openPhotoSwipe(props.items, props.index, {
      signal: abortController.signal,
      onClose: () => {
        if (!disposed) emit('close')
      }
    })
    if (disposed) {
      close?.()
      return
    }
    closeSession = close
  } catch (err) {
    if (disposed) return
    emit('error', err instanceof Error ? err : new Error('图片预览打开失败'))
  }
})

onBeforeUnmount(() => {
  disposed = true
  abortController.abort()
  closeSession?.()
})
</script>
