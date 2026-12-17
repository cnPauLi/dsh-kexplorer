<template>
  <div
    v-if="visible"
    ref="menuRef"
    class="kexplorer-context-menu"
    data-testid="tab-context-menu"
    :style="{ left: `${left}px`, top: `${top}px` }"
    @mousedown.stop
    @contextmenu.prevent
  >
    <button
      type="button"
      class="context-menu-item"
      data-testid="tab-menu-close-left"
      :disabled="!canCloseLeft"
      @click="choose('left')"
    >
      <i class="ri-arrow-left-s-line" aria-hidden="true"></i>
      <span>关闭左侧</span>
    </button>
    <button
      type="button"
      class="context-menu-item"
      data-testid="tab-menu-close-right"
      :disabled="!canCloseRight"
      @click="choose('right')"
    >
      <i class="ri-arrow-right-s-line" aria-hidden="true"></i>
      <span>关闭右侧</span>
    </button>
    <button
      type="button"
      class="context-menu-item"
      data-testid="tab-menu-close-current"
      @click="choose('current')"
    >
      <i class="ri-close-line" aria-hidden="true"></i>
      <span>关闭当前</span>
    </button>
    <div class="context-menu-sep"></div>
    <button
      type="button"
      class="context-menu-item danger"
      data-testid="tab-menu-close-all"
      @click="choose('all')"
    >
      <i class="ri-close-circle-line" aria-hidden="true"></i>
      <span>关闭所有</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { isEmbedded } from '@/api/client'

type TabMenuAction = 'left' | 'right' | 'current' | 'all'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  canCloseLeft: boolean
  canCloseRight: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'action', action: TabMenuAction): void
}>()

const menuRef = ref<HTMLElement | null>(null)
const left = ref(props.x)
const top = ref(props.y)

function positionMenu(): void {
  const el = menuRef.value
  if (!el) return
  const margin = 8
  const rect = el.getBoundingClientRect()
  const bounds = isEmbedded()
    ? el.closest('.kexplorer-root-container')?.getBoundingClientRect() ?? null
    : null
  const viewportWidth = bounds?.width ?? window.innerWidth
  const viewportHeight = bounds?.height ?? window.innerHeight
  let x = props.x - (bounds?.left ?? 0)
  let y = props.y - (bounds?.top ?? 0)
  if (x + rect.width + margin > viewportWidth) {
    x = Math.max(margin, viewportWidth - rect.width - margin)
  }
  if (y + rect.height + margin > viewportHeight) {
    y = Math.max(margin, viewportHeight - rect.height - margin)
  }
  left.value = x
  top.value = y
}

function onScroll(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

function onDocumentMouseDown(): void {
  emit('close')
}

function addListeners(): void {
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('mousedown', onDocumentMouseDown)
  window.addEventListener('resize', positionMenu)
}

function removeListeners(): void {
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mousedown', onDocumentMouseDown)
  window.removeEventListener('resize', positionMenu)
}

watch(
  () => [props.visible, props.x, props.y],
  async () => {
    if (!props.visible) return
    left.value = props.x
    top.value = props.y
    await nextTick()
    positionMenu()
  },
  { immediate: true }
)

watch(
  () => props.visible,
  (visible) => {
    if (visible) addListeners()
    else removeListeners()
  },
  { immediate: true }
)

onBeforeUnmount(removeListeners)

function choose(action: TabMenuAction): void {
  emit('close')
  emit('action', action)
}
</script>
