<template>
  <div ref="shellRef" class="frame-main-explorer">
    <ActivityBar :active-module="activeModule" @select="onSelect" />
    <aside
      v-if="sidebarVisible"
      class="kexplorer-sidebar"
      :style="{ width: `${sidebarWidth}px` }"
    >
      <slot name="sidebar" />
    </aside>
    <div
      v-if="sidebarVisible"
      class="kexplorer-sidebar-resizer"
      data-testid="sidebar-resizer"
      role="separator"
      tabindex="0"
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      :aria-valuemin="MIN_SIDEBAR_WIDTH"
      :aria-valuemax="maxSidebarWidth"
      :aria-valuenow="Math.round(sidebarWidth)"
      @pointerdown="startResize"
      @keydown="onResizerKeydown"
    ></div>
    <div class="kexplorer-main">
      <slot />
    </div>
    <slot name="overlay" />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ActivityBar from './ActivityBar.vue'

const MIN_SIDEBAR_WIDTH = 160
const MAX_SIDEBAR_WIDTH = 480
const MIN_MAIN_WIDTH = 320
const ACTIVITY_BAR_WIDTH = 48
const KEYBOARD_RESIZE_STEP = 10

const props = withDefaults(
  defineProps<{
    activeModule?: string
    sidebarVisible?: boolean
    sidebarWidth?: number
  }>(),
  {
    activeModule: 'files',
    sidebarVisible: true,
    // 默认宽度取可拖动范围的最小值，即向左拖到底的位置
    sidebarWidth: MIN_SIDEBAR_WIDTH
  }
)

const emit = defineEmits<{
  (e: 'update:activeModule', value: string): void
  (e: 'update:sidebarVisible', value: boolean): void
  (e: 'update:sidebarWidth', value: number): void
}>()

const shellRef = ref<HTMLElement | null>(null)
const maxSidebarWidth = ref(MAX_SIDEBAR_WIDTH)

let resizeState: {
  pointerId: number
  startX: number
  startWidth: number
  resizer: HTMLElement
  bodyCursor: string
  bodyUserSelect: string
} | null = null

function onSelect(id: string): void {
  if (id === props.activeModule) {
    emit('update:sidebarVisible', !props.sidebarVisible)
    return
  }
  emit('update:activeModule', id)
  if (!props.sidebarVisible) emit('update:sidebarVisible', true)
}

function availableSidebarWidth(): number {
  const shellWidth = shellRef.value?.clientWidth ?? window.innerWidth
  return Math.max(
    MIN_SIDEBAR_WIDTH,
    Math.min(MAX_SIDEBAR_WIDTH, shellWidth - ACTIVITY_BAR_WIDTH - MIN_MAIN_WIDTH)
  )
}

function updateWidth(value: number): void {
  const width = Math.round(
    Math.min(maxSidebarWidth.value, Math.max(MIN_SIDEBAR_WIDTH, value))
  )
  if (width !== props.sidebarWidth) emit('update:sidebarWidth', width)
}

function syncWidthLimit(): void {
  maxSidebarWidth.value = availableSidebarWidth()
  if (props.sidebarWidth > maxSidebarWidth.value) updateWidth(props.sidebarWidth)
}

function onResizeMove(event: PointerEvent): void {
  if (!resizeState || event.pointerId !== resizeState.pointerId) return
  maxSidebarWidth.value = availableSidebarWidth()
  updateWidth(resizeState.startWidth + event.clientX - resizeState.startX)
}

function endResize(): void {
  const state = resizeState
  if (!state) return
  resizeState = null
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', endResize)
  window.removeEventListener('pointercancel', endResize)
  window.removeEventListener('blur', endResize)
  if (state.resizer.hasPointerCapture(state.pointerId)) {
    state.resizer.releasePointerCapture(state.pointerId)
  }
  document.body.style.cursor = state.bodyCursor
  document.body.style.userSelect = state.bodyUserSelect
}

function startResize(event: PointerEvent): void {
  if (event.button !== 0 || resizeState) return
  const resizer = event.currentTarget as HTMLElement
  event.preventDefault()
  resizer.focus({ preventScroll: true })
  syncWidthLimit()
  resizeState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startWidth: props.sidebarWidth,
    resizer,
    bodyCursor: document.body.style.cursor,
    bodyUserSelect: document.body.style.userSelect
  }
  resizer.setPointerCapture(event.pointerId)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', endResize)
  window.addEventListener('pointercancel', endResize)
  window.addEventListener('blur', endResize)
}

function onResizerKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  syncWidthLimit()
  const direction = event.key === 'ArrowRight' ? 1 : -1
  updateWidth(props.sidebarWidth + direction * KEYBOARD_RESIZE_STEP)
}

watch(
  () => props.sidebarVisible,
  visible => {
    if (!visible) endResize()
  }
)

onMounted(() => {
  syncWidthLimit()
  window.addEventListener('resize', syncWidthLimit)
})

onBeforeUnmount(() => {
  endResize()
  window.removeEventListener('resize', syncWidthLimit)
})
</script>
