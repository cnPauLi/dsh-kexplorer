<template>
  <div v-if="!authReady" class="kexplorer-auth-loading">正在加载…</div>
  <LoginPage v-else-if="!authenticated" @success="onLoginSuccess" />
  <ExplorerShell
    v-else
    v-model:active-module="activeModule"
    v-model:sidebar-visible="sidebarVisible"
    v-model:sidebar-width="sidebarWidth"
  >
    <template #sidebar>
      <TreePanel v-show="activeModule === 'files'" />
      <EditorFileTree
        v-show="activeModule === 'editor'"
        :active-path="editorActivePath"
        @open="openEditorFile"
      />
    </template>

    <FileBrowser
      v-show="activeModule === 'files'"
      :show-tree="false"
      @upload="triggerUpload"
      @new-folder="startNewFolder"
      @new-file="startNewFile"
      @props="openSelectedProperties"
      @open="openEntry"
      @contextmenu="openContextMenu"
      @drop-files="uploadFiles"
    />
    <CodeWorkspace
      ref="codeWorkspace"
      v-show="activeModule === 'editor'"
      @tab-contextmenu="openTabContextMenu"
      @active-change="editorActivePath = $event"
    />

    <template #overlay>
      <input
        ref="uploadInput"
        class="kexplorer-upload-input"
        type="file"
        multiple
        data-testid="upload-input"
        @change="onUploadChange"
      />

      <ContextMenu
        :visible="contextMenu.visible"
        :x="contextMenu.x"
        :y="contextMenu.y"
        :entry="contextMenu.entry"
        :has-clipboard="hasClipboard"
        @close="closeContextMenu"
        @open="openEntry"
        @edit="openEditorEntry"
        @extract="startExtract"
        @download="downloadEntry"
        @rename="startRenameEntry"
        @batch-rename="startBatchRename"
        @copy="copySelection"
        @cut="cutSelection"
        @copy-to="startCopyTo"
        @move-to="startMoveTo"
        @paste="pasteTo"
        @delete="askDeleteSelection"
        @properties="onProperties"
        @new-folder="startNewFolder"
        @new-file="startNewFile"
        @refresh="refreshCurrent"
      />

      <TabContextMenu
        :visible="tabMenu.visible"
        :x="tabMenu.x"
        :y="tabMenu.y"
        :can-close-left="tabMenu.canCloseLeft"
        :can-close-right="tabMenu.canCloseRight"
        @close="closeTabContextMenu"
        @action="handleTabMenuAction"
      />

      <PromptDialog
        :visible="prompt.visible"
        :title="prompt.title"
        :label="prompt.label"
        :initial-value="prompt.initialValue"
        :confirm-text="prompt.confirmText"
        @confirm="confirmPrompt"
        @cancel="closePrompt"
      />

      <ConfirmDialog
        :visible="confirm.visible"
        :title="confirm.title"
        :message="confirm.message"
        :busy="busy.delete"
        @confirm="executeDelete"
        @cancel="cancelConfirm"
      />

      <ExtractDialog
        :visible="extract.visible"
        :archive-name="extract.entry?.name ?? ''"
        :current-dir="store.currentPath"
        :busy="extract.busy"
        @confirm="confirmExtract"
        @cancel="closeExtract"
      />

      <PropertyPanel v-if="propertyEntry" :entry="propertyEntry" @close="closeProperties" />
      <BatchPropertyDialog
        v-if="batchProperty.visible"
        :entries="batchProperty.entries"
        @close="closeBatchProperties"
      />
      <BatchRenameDialog
        :visible="batchRename.visible"
        :items="batchRename.items"
        :sibling-names="batchRename.siblingNames"
        :busy="batchRename.busy"
        :failures="batchRename.failures"
        @confirm="executeBatchRename"
        @cancel="cancelBatchRename"
      />
      <DirectoryPickerDialog
        :visible="directoryPicker.visible"
        :purpose="directoryPicker.purpose"
        :sources="directoryPicker.sources"
        :initial-path="directoryPicker.startPath"
        :busy="directoryPicker.busy"
        @confirm="onPickerConfirm"
        @cancel="cancelDirectoryPicker"
      />
      <PreviewPane
        v-for="(item, index) in previews"
        :key="item.id"
        :entry="item.entry"
        :payload="item.payload"
        :loading="item.loading"
        :stack-index="index"
        @close="closePreview(item.id)"
      />
      <ImageViewer
        v-for="viewer in lightbox ? [lightbox] : []"
        :key="viewer.id"
        :items="viewer.items"
        :index="viewer.index"
        @close="closeLightbox(viewer.id)"
        @error="handleLightboxError(viewer.id, $event)"
      />

      <div v-if="upload.visible" class="kexplorer-upload-mask" data-testid="upload-progress">
        <div class="kexplorer-upload-card">
          <i class="ri-upload-cloud-2-line" aria-hidden="true"></i>
          <span>正在上传 {{ upload.total }} 个文件…</span>
          <strong>{{ upload.progress }}%</strong>
          <div class="kexplorer-upload-bar">
            <span :style="{ width: `${upload.progress}%` }"></span>
          </div>
        </div>
      </div>

      <div v-if="store.error" class="kexplorer-toast" role="alert">{{ store.error }}</div>
      <div v-if="store.notice" class="kexplorer-toast kexplorer-toast-notice" role="status">
        {{ store.notice }}
      </div>
    </template>
  </ExplorerShell>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import ExplorerShell from './components/shell/ExplorerShell.vue'
import LoginPage from './components/LoginPage.vue'
import FileBrowser from './components/FileBrowser.vue'
import TreePanel from './components/TreePanel.vue'
import ContextMenu from './components/ContextMenu.vue'
import TabContextMenu from './components/TabContextMenu.vue'
import PromptDialog from './components/PromptDialog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import ExtractDialog from './components/ExtractDialog.vue'
import PropertyPanel from './components/PropertyPanel.vue'
import BatchPropertyDialog from './components/BatchPropertyDialog.vue'
import BatchRenameDialog from './components/BatchRenameDialog.vue'
import DirectoryPickerDialog from './components/DirectoryPickerDialog.vue'
import PreviewPane from './components/PreviewPane.vue'
import ImageViewer from './components/ImageViewer.vue'
import CodeWorkspace from './components/editor/CodeWorkspace.vue'
import EditorFileTree from './components/editor/EditorFileTree.vue'
import { useExplorerStore } from './stores/explorer'
import { useFileActions } from './composables/useFileActions'
import { api, isEmbedded, setUnauthorizedHandler } from './api/client'
import type { FileEntry } from './api/types'

type TabCloseAction = 'left' | 'right' | 'current' | 'all'

const store = useExplorerStore()
const uploadInput = ref<HTMLInputElement | null>(null)
const activeModule = ref('files')
const sidebarVisible = ref(!isEmbedded())
const sidebarWidth = ref(160)
const editorActivePath = ref('')
const codeWorkspace = ref<{
  openFile(path: string): Promise<void>
  closeTabs(action: TabCloseAction, path: string): void
} | null>(null)
const tabMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  path: '',
  canCloseLeft: false,
  canCloseRight: false
})
const authReady = ref(false)
const authenticated = ref(false)

const {
  contextMenu,
  prompt,
  confirm,
  upload,
  extract,
  batchRename,
  directoryPicker,
  batchProperty,
  busy,
  hasClipboard,
  propertyEntry,
  previews,
  lightbox,
  openContextMenu,
  closeContextMenu,
  openEntry,
  startNewFolder,
  startNewFile,
  startRenameEntry,
  confirmPrompt,
  closePrompt,
  askDeleteSelection,
  cancelConfirm,
  executeDelete,
  copySelection,
  cutSelection,
  pasteTo,
  downloadEntry,
  openPropertyPanel,
  closeProperties,
  openSelectedProperties,
  startBatchRename,
  cancelBatchRename,
  executeBatchRename,
  startCopyTo,
  startMoveTo,
  cancelDirectoryPicker,
  executeCopyTo,
  executeMoveTo,
  openBatchProperties,
  closeBatchProperties,
  refreshCurrent,
  uploadFiles,
  startExtract,
  closeExtract,
  confirmExtract,
  closePreview,
  closeLightbox,
  handleLightboxError
} = useFileActions({ isActive: () => activeModule.value === 'files' })

function onProperties(entry: FileEntry | null): void {
  if (entry) openPropertyPanel(entry)
  else openBatchProperties()
}

function onPickerConfirm(dest: string): void {
  if (directoryPicker.purpose === 'copy') void executeCopyTo(dest)
  else void executeMoveTo(dest)
}

function openEditorFile(path: string): void {
  void codeWorkspace.value?.openFile(path)
}

function openEditorEntry(entry: FileEntry): void {
  activeModule.value = 'editor'
  void codeWorkspace.value?.openFile(entry.path)
}

function openTabContextMenu(payload: {
  event: MouseEvent
  path: string
  canCloseLeft: boolean
  canCloseRight: boolean
}): void {
  tabMenu.visible = true
  tabMenu.x = payload.event.clientX
  tabMenu.y = payload.event.clientY
  tabMenu.path = payload.path
  tabMenu.canCloseLeft = payload.canCloseLeft
  tabMenu.canCloseRight = payload.canCloseRight
}

function closeTabContextMenu(): void {
  tabMenu.visible = false
}

function handleTabMenuAction(action: TabCloseAction): void {
  const path = tabMenu.path
  closeTabContextMenu()
  codeWorkspace.value?.closeTabs(action, path)
}

function triggerUpload(): void {
  uploadInput.value?.click()
}

function onUploadChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length) void uploadFiles(files)
}

onMounted(async () => {
  if (isEmbedded()) {
    // The DSH Host route is already authenticated by the Web connection; a
    // failure should surface as a file-manager error, not a password prompt.
    authenticated.value = true
    authReady.value = true
    void store.init()
    return
  }
  setUnauthorizedHandler(() => {
    authenticated.value = false
  })
  try {
    const status = await api.auth()
    authenticated.value = !status.required || status.authenticated
  } catch {
    authenticated.value = false
  } finally {
    authReady.value = true
  }
  if (authenticated.value) void store.init()
})

function onLoginSuccess(): void {
  authenticated.value = true
  void store.init()
}
</script>

<style scoped>
.kexplorer-auth-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  font-size: 14px;
  color: var(--ks-text, #333);
}
</style>
