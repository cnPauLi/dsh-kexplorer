<template>
  <Teleport to="body" :disabled="embedded">
    <div
      ref="rootRef"
      class="artDialog dialog-file-panel kexplorer-preview-dialog"
      :class="{
        dragging,
        'is-maximized': maximized,
        'is-positioned': Boolean(position) && !maximized
      }"
      :style="dialogStyle"
      data-testid="preview-pane"
      role="dialog"
      aria-modal="false"
      :aria-label="entry.name"
      @mousedown="raise"
    >
      <div class="aui-outer">
        <header
          class="aui-header"
          data-testid="preview-header"
          @mousedown="onHeaderMouseDown"
          @dblclick="onHeaderDblClick"
        >
          <div class="aui-title">
            <span class="picture">
              <i
                class="kexplorer-file-icon"
                :class="[entryIcon.className, `tone-${entryIcon.tone}`]"
                aria-hidden="true"
              ></i>
            </span>
            <span class="preview-name" :title="entry.name">{{ entry.name }}</span>
            <span v-if="!entry.isDir" class="preview-size">{{ formatSize(entry.size) }}</span>
          </div>
          <div class="aui-buttons">
            <button
              type="button"
              class="aui-max"
              data-testid="preview-max"
              :title="maximized ? '还原' : '最大化'"
              @mousedown.stop
              @click.stop="toggleMaximize"
            >
              <i :class="maximized ? 'ri-fullscreen-exit-line' : 'ri-fullscreen-line'" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="aui-close"
              data-testid="preview-close"
              title="关闭预览"
              @mousedown.stop
              @click.stop="emit('close')"
            >
              <i class="ri-close-line" aria-hidden="true"></i>
            </button>
          </div>
        </header>

        <div class="aui-content">
          <div v-if="loading" class="preview-state" data-testid="preview-loading">加载中…</div>

          <div
            v-else-if="payload && payload.kind === 'text'"
            class="file-preview"
            data-testid="preview-code"
          >
            <pre><code class="hljs" v-html="payload.html"></code></pre>
          </div>

          <div
            v-else-if="payload && payload.kind === 'too-large'"
            class="preview-state"
            data-testid="preview-too-large"
          >
            <i class="ri-file-warning-line preview-state-ico" aria-hidden="true"></i>
            <p>文件过大，请下载查看</p>
            <span class="preview-state-meta">{{ formatSize(payload.size) }}</span>
            <a class="kexplorer-btn primary" :href="downloadUrl" target="_blank" rel="noopener">下载</a>
          </div>

          <div
            v-else-if="payload && payload.kind === 'unsupported'"
            class="preview-state"
            data-testid="preview-unsupported"
          >
            <i class="ri-file-unknow-line preview-state-ico" aria-hidden="true"></i>
            <p>该文件类型暂不支持预览</p>
            <p v-if="payload.reason" class="preview-state-meta">{{ payload.reason }}</p>
            <a class="kexplorer-btn primary" :href="downloadUrl" target="_blank" rel="noopener">下载</a>
          </div>

          <div
            v-else-if="payload && payload.kind === 'error'"
            class="preview-state preview-error"
            data-testid="preview-error"
          >
            <i class="ri-error-warning-line preview-state-ico" aria-hidden="true"></i>
            <p>{{ payload.message }}</p>
            <button type="button" class="kexplorer-btn" @click="emit('close')">关闭</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue'
import { api, isEmbedded } from '@/api/client'
import type { FileEntry } from '@/api/types'
import type { PreviewDialogPayload } from '@/plugins/preview/types'
import { formatSize } from '@/utils/format'
import { iconForEntry } from '@/utils/icon'

type DialogStyle = CSSProperties & { '--kexplorer-preview-offset'?: string }

const props = withDefaults(
  defineProps<{
    entry: FileEntry
    payload: PreviewDialogPayload | null
    loading?: boolean
    stackIndex?: number
  }>(),
  { loading: false, stackIndex: 0 }
)

const embedded = isEmbedded()

const emit = defineEmits<{
  (e: 'close'): void
}>()

// body overflow 锁的引用计数：首个弹窗打开时加锁，最后一个关闭时解锁。
let bodyLocks = 0
// 交互提升顺序（点击/拖动时把弹窗提到最前）
let raiseSeq = 0

const rootRef = ref<HTMLElement | null>(null)
const maximized = ref(false)
const dragging = ref(false)
const position = ref<{ left: number; top: number } | null>(null)
const raisedOrder = ref(0)

let dragState: {
  startX: number
  startY: number
  originLeft: number
  originTop: number
} | null = null

const entryIcon = computed(() => iconForEntry(props.entry))
const downloadUrl = computed(() => api.rawUrl(props.entry.path, true))

function containerRect(): DOMRect | null {
  if (!embedded) return null
  const parent = rootRef.value?.closest('.kexplorer-root-container')
  return parent ? parent.getBoundingClientRect() : null
}

// 层叠偏移：第 2 个起向右下各偏移 10px，最多叠加 5 层
const stackIndex = computed(() => Math.max(0, props.stackIndex))
const offset = computed(() => Math.min(stackIndex.value, 5) * 10)

const layerZ = computed(() =>
  raisedOrder.value > 0 ? 3420 + raisedOrder.value * 2 : 3400 + stackIndex.value * 2
)

const dialogStyle = computed<DialogStyle>(() => {
  const style: DialogStyle = { zIndex: layerZ.value + 1 }
  if (!maximized.value && position.value) {
    style.left = `${position.value.left}px`
    style.top = `${position.value.top}px`
  }
  style['--kexplorer-preview-offset'] = `${offset.value}px`
  return style
})

function raise(): void {
  // 1..30 循环，保证提升后的层级仍低于上传遮罩（3500）
  raisedOrder.value = (raiseSeq % 30) + 1
  raiseSeq += 1
}

function onHeaderMouseDown(event: MouseEvent): void {
  if (event.button !== 0 || maximized.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button')) return
  const root = rootRef.value
  if (!root) return

  event.preventDefault()
  const rect = root.getBoundingClientRect()
  const bounds = containerRect()
  position.value = { left: rect.left - (bounds?.left ?? 0), top: rect.top - (bounds?.top ?? 0) }
  dragState = {
    startX: event.clientX,
    startY: event.clientY,
    originLeft: rect.left - (bounds?.left ?? 0),
    originTop: rect.top - (bounds?.top ?? 0)
  }
  dragging.value = true
  window.addEventListener('mousemove', onHeaderMouseMove)
  window.addEventListener('mouseup', endDrag)
}

function onHeaderMouseMove(event: MouseEvent): void {
  if (!dragState) return
  const root = rootRef.value
  if (!root) return
  const width = root.offsetWidth
  const height = root.offsetHeight
  const bounds = containerRect()
  const maxLeft = Math.max(0, (bounds?.width ?? window.innerWidth) - width)
  const maxTop = Math.max(0, (bounds?.height ?? window.innerHeight) - height)
  position.value = {
    left: Math.min(Math.max(0, dragState.originLeft + event.clientX - dragState.startX), maxLeft),
    top: Math.min(Math.max(0, dragState.originTop + event.clientY - dragState.startY), maxTop)
  }
}

function endDrag(): void {
  dragState = null
  dragging.value = false
  window.removeEventListener('mousemove', onHeaderMouseMove)
  window.removeEventListener('mouseup', endDrag)
}

function onHeaderDblClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('button')) return
  toggleMaximize()
}

function toggleMaximize(): void {
  maximized.value = !maximized.value
  if (maximized.value) {
    position.value = null
    endDrag()
  }
}

// Esc 关闭由 useFileActions 统一处理：关闭最顶层（最后打开）的预览弹窗
onMounted(() => {
  if (embedded) return
  bodyLocks += 1
  document.body.classList.add('kexplorer-preview-open')
})

onBeforeUnmount(() => {
  if (embedded) {
    endDrag()
    return
  }
  bodyLocks = Math.max(0, bodyLocks - 1)
  if (bodyLocks === 0) {
    document.body.classList.remove('kexplorer-preview-open')
  }
  endDrag()
})
</script>
