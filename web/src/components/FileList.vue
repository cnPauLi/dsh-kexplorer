<template>
  <div class="file-list-wrap">
    <div
      ref="listRef"
      class="file-list"
      :class="[viewClass, { 'drag-over': dragOver, 'is-marquee': marquee.active }]"
      data-testid="file-list"
      role="listbox"
      aria-multiselectable="true"
      @click.self="onBlankClick"
      @contextmenu.prevent="onBlankContext"
      @pointerdown="onPointerDown"
      @keydown="onKeydown"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent="onDragOver"
      @dragleave="onDragLeave"
      @drop.prevent="onDrop"
    >
      <div v-if="isList" class="file-list-head">
        <span class="file-head-cell head-icon"></span>
        <button type="button" class="file-head-cell head-sort" @click="store.setSort('name')">
          <span>名称</span>
          <i v-if="store.sortKey === 'name'" :class="sortIcon" aria-hidden="true"></i>
        </button>
      </div>

      <div v-if="store.loading" class="file-list-state">加载中…</div>
      <div v-else-if="store.loadError" class="file-list-state">
        <p>{{ store.loadError }}</p>
        <button type="button" class="kexplorer-btn" @click="store.refresh()">重试</button>
      </div>
      <div v-else-if="store.entries.length === 0" class="file-list-state">此文件夹为空</div>
      <div v-else-if="store.visibleEntries.length === 0" class="file-list-state">没有匹配的文件</div>
      <template v-else>
        <FileItem
          v-for="(entry, index) in store.visibleEntries"
          :key="entry.path"
          :entry="entry"
          :selected="store.selectedPaths.includes(entry.path)"
          :list="isList"
          :tabindex="tabIndexFor(entry.path, index)"
          @select="onSelect"
          @open="onOpen"
          @contextmenu="onItemContext"
        />
      </template>

      <div
        v-if="marquee.active && marqueeBox"
        class="selection-marquee"
        data-testid="selection-marquee"
        aria-hidden="true"
        :style="marqueeBoxStyle"
      ></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref } from 'vue'
import type { FileEntry } from '@/api/types'
import FileItem from './FileItem.vue'
import { useExplorerStore } from '@/stores/explorer'
import {
  computeMarqueeSelection,
  type MarqueeMode,
  type RectItem,
  type SelectionRect
} from '@/utils/selection'

interface ContextMenuPayload {
  entry: FileEntry | null
  event: MouseEvent
}

interface MarqueeState {
  active: boolean
  startX: number
  startY: number
  currentX: number
  currentY: number
}

interface PendingMarquee {
  pointerId: number
  startX: number
  startY: number
  baseSelection: string[]
  baseAnchor: string | null
  baseFocus: string | null
}

interface MarqueeSnapshot {
  selection: string[]
  anchor: string | null
  focus: string | null
}

const MARQUEE_THRESHOLD = 4
const AUTO_SCROLL_EDGE = 24
const AUTO_SCROLL_MAX = 18

const emit = defineEmits<{
  (e: 'open', entry: FileEntry): void
  (e: 'contextmenu', payload: ContextMenuPayload): void
  (e: 'drop-files', files: File[]): void
}>()

const store = useExplorerStore()

const listRef = ref<HTMLElement | null>(null)
const dragOver = ref(false)
let dragDepth = 0

const isList = computed(() => store.viewMode === 'list')

const viewClass = computed(() => {
  if (store.viewMode === 'icon') return 'file-list-icon'
  if (store.viewMode === 'split') return 'file-list-split'
  return 'file-list-list'
})

const sortIcon = computed(() =>
  store.sortOrder === 'asc' ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'
)

/* ---------------- 选择交互 ---------------- */

function onSelect(payload: { entry: FileEntry; event: MouseEvent }): void {
  store.toggleSelect(payload.entry.path, {
    ctrl: payload.event.ctrlKey || payload.event.metaKey,
    shift: payload.event.shiftKey
  })
}

function onOpen(entry: FileEntry): void {
  emit('open', entry)
}

function onItemContext(payload: { entry: FileEntry; event: MouseEvent }): void {
  if (!store.selectedPaths.includes(payload.entry.path)) {
    store.selectOnly(payload.entry.path)
  }
  emit('contextmenu', { entry: payload.entry, event: payload.event })
}

function onBlankContext(event: MouseEvent): void {
  if (marquee.active || pending) return
  if (store.selectedCount > 0) store.clearSelection()
  emit('contextmenu', { entry: null, event })
}

function tabIndexFor(path: string, index: number): number {
  if (store.focusPath) return store.focusPath === path ? 0 : -1
  return index === 0 ? 0 : -1
}

/* ---------------- 键盘操作 ---------------- */

function focusDomItem(path: string): void {
  const list = listRef.value
  if (!list) return
  const nodes = list.querySelectorAll<HTMLElement>('[data-testid="file-item"]')
  for (const node of nodes) {
    if (node.dataset.path === path) {
      node.focus()
      return
    }
  }
}

function gridColumnCount(): number {
  const list = listRef.value
  if (!list) return 1
  const nodes = Array.from(list.querySelectorAll<HTMLElement>('[data-testid="file-item"]'))
  if (!nodes.length) return 1
  const firstTop = nodes[0].getBoundingClientRect().top
  let count = 0
  for (const node of nodes) {
    if (Math.abs(node.getBoundingClientRect().top - firstTop) < 2) count += 1
    else break
  }
  return Math.max(1, count)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return
  if (isEditableTarget(event.target)) return
  if (document.querySelector('.kexplorer-dialog-mask, [data-testid="context-menu"]')) return
  if (marquee.active || pending) return

  const view = store.visibleEntries
  if (!view.length) return

  const key = event.key
  const shift = event.shiftKey
  const mod = event.ctrlKey || event.metaKey

  if (key === ' ' || key === 'Spacebar') {
    event.preventDefault()
    if (store.focusPath) store.togglePath(store.focusPath)
    return
  }

  let delta = 0
  let absolute: 'first' | 'last' | undefined
  if (key === 'ArrowUp') delta = -1
  else if (key === 'ArrowDown') delta = 1
  else if (key === 'ArrowLeft') {
    if (isList.value) return
    delta = -1
  } else if (key === 'ArrowRight') {
    if (isList.value) return
    delta = 1
  } else if (key === 'Home') absolute = 'first'
  else if (key === 'End') absolute = 'last'
  else return

  event.preventDefault()
  if (!isList.value && (key === 'ArrowUp' || key === 'ArrowDown')) {
    const columns = gridColumnCount()
    delta = key === 'ArrowUp' ? -columns : columns
  }

  store.moveFocus(delta, { extend: shift, additive: mod, absolute })
  const target = store.focusPath
  if (target) {
    void nextTick(() => focusDomItem(target))
  }
}

/* ---------------- 框选（Marquee） ---------------- */

const marquee = reactive<MarqueeState>({
  active: false,
  startX: 0,
  startY: 0,
  currentX: 0,
  currentY: 0
})
const marqueeBox = ref<{ left: number; top: number; width: number; height: number } | null>(null)

let pending: PendingMarquee | null = null
let snapshot: MarqueeSnapshot | null = null
let marqueeAdditive = false
let itemRects: RectItem[] = []
let frameId: number | null = null
let lastPointerX = 0
let lastPointerY = 0
let lastAppliedKey = ''
let suppressClickUntil = 0
let listenersAttached = false

const marqueeBoxStyle = computed(() => {
  const box = marqueeBox.value
  if (!box) return {}
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`
  }
})

function marqueeRect(): SelectionRect {
  return {
    left: Math.min(marquee.startX, marquee.currentX),
    right: Math.max(marquee.startX, marquee.currentX),
    top: Math.min(marquee.startY, marquee.currentY),
    bottom: Math.max(marquee.startY, marquee.currentY)
  }
}

function refreshItemRects(): void {
  const list = listRef.value
  if (!list) {
    itemRects = []
    return
  }
  const nodes = list.querySelectorAll<HTMLElement>('[data-testid="file-item"]')
  const next: RectItem[] = []
  nodes.forEach((node) => {
    const path = node.dataset.path
    if (!path) return
    const rect = node.getBoundingClientRect()
    next.push({
      path,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    })
  })
  itemRects = next
}

function updateMarqueeBox(): void {
  const list = listRef.value
  if (!list || !marquee.active) {
    marqueeBox.value = null
    return
  }
  const rect = marqueeRect()
  const listRect = list.getBoundingClientRect()
  marqueeBox.value = {
    left: rect.left - listRect.left + list.scrollLeft,
    top: rect.top - listRect.top + list.scrollTop,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top
  }
}

function applyMarqueeSelection(force = false): void {
  if (!marquee.active || !snapshot) return
  const rect = marqueeRect()
  const key = `${rect.left},${rect.top},${rect.right},${rect.bottom}`
  if (!force && key === lastAppliedKey) return
  lastAppliedKey = key
  const hits = computeMarqueeSelection(itemRects, rect, [], 'replace')
  const mode: MarqueeMode = marqueeAdditive ? 'add' : 'replace'
  store.applyMarquee(hits, mode, snapshot.selection)
  updateMarqueeBox()
}

function scheduleFrame(): void {
  if (frameId !== null) return
  frameId = requestAnimationFrame(frame)
}

function frame(): void {
  frameId = null
  if (!marquee.active) return
  const list = listRef.value
  if (!list) return
  const rect = list.getBoundingClientRect()
  const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight)
  let delta = 0
  if (lastPointerY < rect.top + AUTO_SCROLL_EDGE) {
    delta = -Math.ceil((rect.top + AUTO_SCROLL_EDGE - lastPointerY) / 2)
  } else if (lastPointerY > rect.bottom - AUTO_SCROLL_EDGE) {
    delta = Math.ceil((lastPointerY - (rect.bottom - AUTO_SCROLL_EDGE)) / 2)
  }
  let scrolled = false
  if (delta !== 0) {
    const clamped = Math.max(-AUTO_SCROLL_MAX, Math.min(AUTO_SCROLL_MAX, delta))
    const next = Math.min(maxScroll, Math.max(0, list.scrollTop + clamped))
    if (next !== list.scrollTop) {
      list.scrollTop = next
      scrolled = true
    }
  }
  if (scrolled) refreshItemRects()
  applyMarqueeSelection(scrolled)
  const canScrollUp = lastPointerY < rect.top + AUTO_SCROLL_EDGE && list.scrollTop > 0
  const canScrollDown = lastPointerY > rect.bottom - AUTO_SCROLL_EDGE && list.scrollTop < maxScroll
  if (canScrollUp || canScrollDown) scheduleFrame()
}

function onListScroll(): void {
  if (!marquee.active) return
  refreshItemRects()
  applyMarqueeSelection(true)
}

function attachListeners(): void {
  if (listenersAttached) return
  listenersAttached = true
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('keydown', onWindowKeydown, true)
  window.addEventListener('contextmenu', onWindowContextMenu, true)
  listRef.value?.addEventListener('scroll', onListScroll, { passive: true })
}

function detachListeners(): void {
  if (!listenersAttached) return
  listenersAttached = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerCancel)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('keydown', onWindowKeydown, true)
  window.removeEventListener('contextmenu', onWindowContextMenu, true)
  listRef.value?.removeEventListener('scroll', onListScroll)
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || pending || marquee.active) return
  const list = listRef.value
  if (!list) return
  const target = event.target as HTMLElement | null
  if (target?.closest('[data-testid="file-item"], .file-list-head, button, a, input, select, textarea')) {
    return
  }
  const rect = list.getBoundingClientRect()
  // 忽略滚动条区域
  if (
    event.clientX - rect.left > list.clientWidth ||
    event.clientY - rect.top > list.clientHeight
  ) {
    return
  }
  if (document.querySelector('.kexplorer-dialog-mask, [data-testid="context-menu"]')) return

  pending = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    baseSelection: [...store.selectedPaths],
    baseAnchor: store.anchorPath,
    baseFocus: store.focusPath
  }
  lastPointerX = event.clientX
  lastPointerY = event.clientY
  marquee.startX = event.clientX
  marquee.startY = event.clientY
  marquee.currentX = event.clientX
  marquee.currentY = event.clientY
  attachListeners()
}

function onPointerMove(event: PointerEvent): void {
  if (!pending || event.pointerId !== pending.pointerId) return
  lastPointerX = event.clientX
  lastPointerY = event.clientY
  if (event.buttons & 2) {
    endMarquee(false)
    return
  }
  const dx = event.clientX - pending.startX
  const dy = event.clientY - pending.startY
  if (!marquee.active) {
    if (Math.hypot(dx, dy) < MARQUEE_THRESHOLD) return
    marquee.active = true
    snapshot = {
      selection: pending.baseSelection,
      anchor: pending.baseAnchor,
      focus: pending.baseFocus
    }
    refreshItemRects()
  }
  marqueeAdditive = event.ctrlKey || event.metaKey || event.shiftKey
  marquee.currentX = event.clientX
  marquee.currentY = event.clientY
  scheduleFrame()
}

function onPointerUp(event: PointerEvent): void {
  if (!pending || event.pointerId !== pending.pointerId) return
  if (marquee.active) {
    marquee.currentX = event.clientX
    marquee.currentY = event.clientY
    lastPointerX = event.clientX
    lastPointerY = event.clientY
    applyMarqueeSelection(true)
    endMarquee(false)
    return
  }
  endMarquee(false)
}

function onPointerCancel(event: PointerEvent): void {
  if (!pending || event.pointerId !== pending.pointerId) return
  endMarquee(false)
}

function onWindowBlur(): void {
  if (pending || marquee.active) endMarquee(false)
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || (!pending && !marquee.active)) return
  event.preventDefault()
  event.stopPropagation()
  suppressClickUntil = performance.now() + 500
  endMarquee(marquee.active)
}

function onWindowContextMenu(event: MouseEvent): void {
  if (!pending && !marquee.active) return
  event.preventDefault()
  event.stopPropagation()
  endMarquee(false)
}

function endMarquee(restoreSelection: boolean): void {
  if (frameId !== null) {
    cancelAnimationFrame(frameId)
    frameId = null
  }
  const wasActive = marquee.active
  detachListeners()
  if (restoreSelection && snapshot) {
    store.restoreSelection(snapshot.selection, snapshot.anchor, snapshot.focus)
  }
  if (wasActive) suppressClickUntil = performance.now() + 500
  pending = null
  snapshot = null
  itemRects = []
  lastAppliedKey = ''
  marqueeAdditive = false
  marquee.active = false
  marqueeBox.value = null
}

function onBlankClick(): void {
  if (performance.now() < suppressClickUntil) {
    suppressClickUntil = 0
    return
  }
  store.clearSelection()
}

onBeforeUnmount(() => {
  endMarquee(false)
})

/* ---------------- 拖拽上传 ---------------- */

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

function onDragEnter(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth += 1
  dragOver.value = true
}

function onDragOver(event: DragEvent): void {
  if (!hasFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(event: DragEvent): void {
  if (!hasFiles(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragOver.value = false
}

function onDrop(event: DragEvent): void {
  dragDepth = 0
  dragOver.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length) emit('drop-files', files)
}
</script>
