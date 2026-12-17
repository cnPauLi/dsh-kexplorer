<template>
  <div class="code-workspace" data-testid="code-workspace">
    <div v-if="tabs.length" class="editor-tabs" role="tablist" aria-label="打开的文件">
      <div
        v-for="tab in tabs"
        :key="tab.path"
        class="editor-tab-wrap"
        :class="{ active: tab.path === activePath }"
      >
        <button
          type="button"
          class="editor-tab"
          :class="{ active: tab.path === activePath }"
          :data-path="tab.path"
          :title="tab.path"
          :aria-selected="tab.path === activePath"
          data-testid="editor-tab"
          role="tab"
          @click="activePath = tab.path"
        >
          <span class="editor-tab-name">{{ tab.name }}</span>
          <span
            v-if="isDirty(tab)"
            class="editor-tab-dirty"
            role="img"
            aria-label="未保存"
            title="未保存"
            data-testid="editor-tab-dirty"
          ></span>
        </button>
        <button
          type="button"
          class="editor-tab-close"
          :data-path="tab.path"
          :aria-label="`关闭 ${tab.name}`"
          title="关闭"
          data-testid="editor-tab-close"
          @click="requestClose(tab)"
        >
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </div>
    </div>

    <div v-if="activeTab" class="code-workspace-toolbar">
      <i class="ri-file-code-line" aria-hidden="true"></i>
      <span class="code-workspace-path" :title="activeTab.path">{{ activeTab.path }}</span>
      <span v-if="isDirty(activeTab)" class="code-workspace-dirty-label">未保存</span>
      <button
        type="button"
        class="editor-save-button"
        :data-path="activeTab.path"
        :disabled="activeTab.loading || activeTab.saving || Boolean(activeTab.loadError)"
        :aria-busy="activeTab.saving"
        data-testid="editor-save"
        @click="saveTab(activeTab)"
      >
        <i :class="activeTab.saving ? 'ri-loader-line-4 editor-tree-spin' : 'ri-save-line'" aria-hidden="true"></i>
        <span>{{ activeTab.saving ? '保存中…' : '保存' }}</span>
      </button>
    </div>

    <div
      v-if="activeTab?.saveError"
      class="editor-save-error"
      role="alert"
      data-testid="editor-save-error"
    >
      保存失败：{{ activeTab.saveError }}
    </div>

    <div class="code-workspace-content">
      <div v-if="tabs.length === 0" class="code-workspace-empty" data-testid="editor-empty">
        <i class="ri-file-code-line" aria-hidden="true"></i>
        <p>从左侧文件树选择文件开始编辑</p>
      </div>

      <template v-else>
        <section
          v-for="tab in tabs"
          :key="tab.path"
          v-show="tab.path === activePath"
          class="editor-panel"
          :data-path="tab.path"
          data-testid="editor-panel"
        >
          <div v-if="tab.loading" class="editor-panel-state" data-testid="editor-loading">
            <i class="ri-loader-line-4 editor-tree-spin" aria-hidden="true"></i>
            <p>正在加载 {{ tab.name }}…</p>
          </div>
          <div
            v-else-if="tab.loadError"
            class="editor-panel-state editor-panel-error"
            role="alert"
            data-testid="editor-load-error"
          >
            <i class="ri-error-warning-line" aria-hidden="true"></i>
            <p>{{ tab.loadError }}</p>
            <button type="button" class="editor-retry-button" data-testid="editor-retry" @click="loadTab(tab)">
              重试
            </button>
          </div>
          <FileEditor
            v-else
            :model-value="tab.content"
            :language="tab.language"
            :filename="tab.name"
            :disabled="tab.loading || Boolean(tab.loadError)"
            :theme="resolvedMode"
            @update:model-value="updateContent(tab, $event)"
            @save="saveTab(tab)"
          />
        </section>
      </template>
    </div>

    <footer v-if="activeTab" class="code-workspace-status">
      <span
        class="code-workspace-meta"
        :data-size="activeTab.size"
        :data-mtime="activeTab.mtime"
        data-testid="editor-file-meta"
      >
        {{ formatSize(activeTab.size) }} · {{ formatDateTime(activeTab.mtime) }}
      </span>
      <span v-if="activeTab.saving">正在保存到磁盘…</span>
      <span v-else-if="isDirty(activeTab)">有未保存的修改</span>
      <span v-else>已保存</span>
    </footer>

    <ConfirmDialog
      :visible="closeTarget !== null"
      title="关闭未保存文件"
      :message="closeTarget ? `${closeTarget.name} 有未保存的修改，确认关闭并放弃这些修改吗？` : ''"
      confirm-text="放弃修改"
      @confirm="confirmClose"
      @cancel="closeTarget = null"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { api } from '@/api/client'
import { formatDateTime, formatSize } from '@/utils/format'
import { useTheme } from '@/composables/useTheme'
import ConfirmDialog from '../ConfirmDialog.vue'
import FileEditor from './FileEditor.vue'

interface EditorTab {
  path: string
  name: string
  content: string
  baseline: string
  language: string
  size: number
  mtime: number
  loading: boolean
  loadError: string
  saving: boolean
  saveError: string
  loadVersion: number
  saveVersion: number
}

const tabs = reactive<EditorTab[]>([])
const activePath = ref('')
const closeTarget = ref<EditorTab | null>(null)
const { resolvedMode } = useTheme()
let disposed = false

const activeTab = computed(() => tabs.find(tab => tab.path === activePath.value))

function isDirty(tab: EditorTab): boolean {
  return tab.content !== tab.baseline
}

function nameFromPath(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || path
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

async function loadTab(tab: EditorTab): Promise<void> {
  const version = ++tab.loadVersion
  tab.loading = true
  tab.loadError = ''
  try {
    const response = await api.file(tab.path)
    if (disposed || version !== tab.loadVersion || !tabs.includes(tab)) return
    tab.content = response.content
    tab.baseline = response.content
    tab.language = response.language
    tab.size = response.size
    tab.mtime = response.mtime
  } catch (error) {
    if (disposed || version !== tab.loadVersion || !tabs.includes(tab)) return
    tab.loadError = messageFrom(error, '文件加载失败')
  } finally {
    if (!disposed && version === tab.loadVersion && tabs.includes(tab)) tab.loading = false
  }
}

async function openFile(path: string): Promise<void> {
  if (!path) return
  const existing = tabs.find(tab => tab.path === path)
  if (existing) {
    activePath.value = existing.path
    return
  }

  const tab = reactive<EditorTab>({
    path,
    name: nameFromPath(path),
    content: '',
    baseline: '',
    language: '',
    size: 0,
    mtime: 0,
    loading: true,
    loadError: '',
    saving: false,
    saveError: '',
    loadVersion: 0,
    saveVersion: 0
  })
  tabs.push(tab)
  activePath.value = path
  await loadTab(tab)
}

function updateContent(tab: EditorTab, content: string): void {
  if (!tabs.includes(tab)) return
  tab.content = content
}

async function saveTab(tab: EditorTab): Promise<void> {
  if (!tabs.includes(tab) || tab.loading || tab.loadError || tab.saving) return
  const version = ++tab.saveVersion
  const content = tab.content
  tab.saving = true
  tab.saveError = ''
  try {
    const response = await api.saveFile(tab.path, content)
    if (disposed || version !== tab.saveVersion || !tabs.includes(tab)) return
    tab.baseline = content
    tab.size = response.size
    tab.mtime = response.mtime
  } catch (error) {
    if (disposed || version !== tab.saveVersion || !tabs.includes(tab)) return
    tab.saveError = messageFrom(error, '请稍后重试')
  } finally {
    if (!disposed && version === tab.saveVersion && tabs.includes(tab)) tab.saving = false
  }
}

function closeTab(tab: EditorTab): void {
  const index = tabs.indexOf(tab)
  if (index < 0) return
  const wasActive = activePath.value === tab.path
  tab.loadVersion += 1
  tab.saveVersion += 1
  tabs.splice(index, 1)
  if (wasActive) activePath.value = tabs[index]?.path || tabs[index - 1]?.path || ''
  if (closeTarget.value === tab) closeTarget.value = null
}

function requestClose(tab: EditorTab): void {
  if (isDirty(tab)) {
    closeTarget.value = tab
    return
  }
  closeTab(tab)
}

function confirmClose(): void {
  const target = closeTarget.value
  closeTarget.value = null
  if (target) closeTab(target)
}

onBeforeUnmount(() => {
  disposed = true
  tabs.forEach(tab => {
    tab.loadVersion += 1
    tab.saveVersion += 1
  })
})

defineExpose({ openFile })
</script>
