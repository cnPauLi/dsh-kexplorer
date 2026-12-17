<template>
  <div class="kexplorer-dialog-mask" @click.self="emit('close')">
    <section
      class="kexplorer-dialog property-panel"
      data-testid="property-panel"
      role="dialog"
      aria-modal="true"
      aria-label="文件属性"
      @mousedown.stop
    >
      <header class="kexplorer-dialog-head">
        <span>属性</span>
        <button type="button" class="kexplorer-dialog-close" title="关闭" @click="emit('close')">
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </header>

      <div v-if="loading" class="property-state">加载中…</div>
      <div v-else-if="loadError" class="property-state property-error">{{ loadError }}</div>

      <template v-else-if="info">
        <div class="kexplorer-dialog-body property-body">
          <dl class="property-list">
            <dt>名称</dt>
            <dd>{{ info.entry.name }}</dd>
            <dt>路径</dt>
            <dd class="property-path">{{ info.entry.path }}</dd>
            <dt>类型</dt>
            <dd>{{ typeText }}</dd>
            <dt>大小</dt>
            <dd>{{ sizeText }}</dd>
            <dt>修改时间</dt>
            <dd>{{ mtimeText }}</dd>
            <dt>权限</dt>
            <dd>
              <code class="property-rwx">{{ info.rwx }}</code>
              <span class="property-octal-text">{{ octalText }}</span>
            </dd>
            <dt>访问</dt>
            <dd>{{ info.readable ? '可读' : '不可读' }} / {{ info.writable ? '可写' : '不可写' }}</dd>
          </dl>

          <div class="property-perms">
            <div class="property-perms-head">
              <span></span>
              <span>读</span>
              <span>写</span>
              <span>执行</span>
            </div>
            <div v-for="group in PERM_GROUPS" :key="group.key" class="property-perm-row">
              <span class="property-perm-label">{{ group.label }}</span>
              <label v-for="bit in group.bits" :key="bit.key" class="property-perm-cell">
                <input
                  type="checkbox"
                  :data-testid="`perm-${group.key}-${bit.key}`"
                  :aria-label="`${group.label}${bit.label}`"
                  :checked="hasBit(bit.bit)"
                  @change="toggleBit(bit.bit, $event)"
                />
              </label>
            </div>
          </div>

          <div class="property-octal-row">
            <label for="kexplorer-prop-octal">八进制</label>
            <input
              id="kexplorer-prop-octal"
              v-model="octalInput"
              class="kexplorer-input"
              data-testid="prop-octal"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
            />
            <div class="property-quick">
              <button
                type="button"
                :class="{ active: isReadOnly }"
                data-testid="prop-readonly"
                @click="applyReadOnly"
              >
                只读
              </button>
              <button
                type="button"
                :class="{ active: isWritable }"
                data-testid="prop-writable"
                @click="applyWritable"
              >
                可写
              </button>
            </div>
          </div>

          <div v-if="octalError" class="property-inline-error" data-testid="prop-error">{{ octalError }}</div>
          <div v-if="saveError" class="property-inline-error">{{ saveError }}</div>
        </div>

        <footer class="kexplorer-dialog-foot">
          <button type="button" class="kexplorer-btn" data-testid="prop-cancel" @click="emit('close')">取消</button>
          <button
            type="button"
            class="kexplorer-btn primary"
            data-testid="prop-save"
            :disabled="!canSave"
            @click="onSave"
          >
            保存
          </button>
        </footer>
      </template>

      <footer v-else class="kexplorer-dialog-foot">
        <button type="button" class="kexplorer-btn" data-testid="prop-cancel" @click="emit('close')">关闭</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api } from '@/api/client'
import type { FileEntry, InfoResponse } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import { formatDateTime, formatSize } from '@/utils/format'

interface PermBit {
  key: string
  label: string
  bit: number
}

interface PermGroup {
  key: string
  label: string
  bits: PermBit[]
}

const props = defineProps<{
  entry: FileEntry
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const PERM_GROUPS: PermGroup[] = [
  {
    key: 'owner',
    label: '所有者',
    bits: [
      { key: 'read', label: '读', bit: 0o400 },
      { key: 'write', label: '写', bit: 0o200 },
      { key: 'exec', label: '执行', bit: 0o100 }
    ]
  },
  {
    key: 'group',
    label: '用户组',
    bits: [
      { key: 'read', label: '读', bit: 0o040 },
      { key: 'write', label: '写', bit: 0o020 },
      { key: 'exec', label: '执行', bit: 0o010 }
    ]
  },
  {
    key: 'other',
    label: '其他',
    bits: [
      { key: 'read', label: '读', bit: 0o004 },
      { key: 'write', label: '写', bit: 0o002 },
      { key: 'exec', label: '执行', bit: 0o001 }
    ]
  }
]

const OCTAL_PATTERN = /^0?[0-7]{3}$/

const store = useExplorerStore()

const info = ref<InfoResponse | null>(null)
const loading = ref(true)
const loadError = ref('')
const saveError = ref('')
const saving = ref(false)
const mode = ref(0o644)
const octalInput = ref('644')

const typeText = computed(() => {
  if (!info.value) return '—'
  const entry = info.value.entry
  if (entry.isDir) return '文件夹'
  const ext = entry.ext ? entry.ext.replace(/^\./, '').toUpperCase() : '无扩展名'
  return `${ext} 文件${entry.mime ? `（${entry.mime}）` : ''}`
})

const sizeText = computed(() => {
  if (!info.value) return '—'
  return info.value.entry.isDir ? '—' : formatSize(info.value.entry.size)
})

const mtimeText = computed(() => (info.value ? formatDateTime(info.value.entry.mtime) : '—'))

const octalText = computed(() => `0${mode.value.toString(8).padStart(3, '0')}`)

const octalError = computed(() => {
  const value = octalInput.value.trim()
  if (OCTAL_PATTERN.test(value)) return ''
  return '请输入 0000–0777 之间的八进制权限，例如 0644'
})

const canSave = computed(() => Boolean(info.value) && !octalError.value && !saving.value)

const isReadOnly = computed(() => (mode.value & 0o222) === 0)
const isWritable = computed(() => (mode.value & 0o200) !== 0)

function hasBit(bit: number): boolean {
  return (mode.value & bit) !== 0
}

function syncOctal(): void {
  octalInput.value = mode.value.toString(8).padStart(3, '0')
}

function applyMode(value: number): void {
  mode.value = value & 0o777
  syncOctal()
}

function toggleBit(bit: number, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  applyMode(checked ? mode.value | bit : mode.value & ~bit)
}

function applyReadOnly(): void {
  applyMode(mode.value & ~0o222)
}

function applyWritable(): void {
  applyMode(mode.value | 0o200)
}

watch(octalInput, (value) => {
  const trimmed = value.trim()
  if (!OCTAL_PATTERN.test(trimmed)) return
  const parsed = Number.parseInt(trimmed, 8)
  if (!Number.isNaN(parsed)) mode.value = parsed & 0o777
})

async function loadInfo(): Promise<void> {
  loading.value = true
  loadError.value = ''
  saveError.value = ''
  info.value = null
  try {
    const response = await api.info(props.entry.path)
    info.value = response
    const parsed = Number.parseInt(response.entry.mode || '644', 8)
    applyMode(Number.isNaN(parsed) ? 0o644 : parsed)
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '读取文件属性失败'
  } finally {
    loading.value = false
  }
}

async function onSave(): Promise<void> {
  if (!info.value || !canSave.value) return
  saving.value = true
  saveError.value = ''
  const octal = `0${mode.value.toString(8).padStart(3, '0')}`
  const ok = await store.chmodPath(info.value.entry.path, octal)
  saving.value = false
  if (ok) {
    emit('close')
    return
  }
  saveError.value = store.error || '权限修改失败，请检查文件权限'
}

watch(() => props.entry.path, () => void loadInfo(), { immediate: true })
</script>
