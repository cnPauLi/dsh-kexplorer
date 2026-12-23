<template>
  <div class="toolbar">
    <button type="button" class="toolbar-item" data-testid="toolbar-upload" title="上传文件" @click="emit('upload')">
      <i class="ri-upload-2-line" aria-hidden="true"></i>
      <span>上传</span>
    </button>
    <button type="button" class="toolbar-item" data-testid="toolbar-new-folder" title="新建文件夹" @click="emit('new-folder')">
      <i class="ri-folder-add-line" aria-hidden="true"></i>
      <span>新建文件夹</span>
    </button>
    <button type="button" class="toolbar-item" data-testid="toolbar-new-file" title="新建文件" @click="emit('new-file')">
      <i class="ri-file-add-line" aria-hidden="true"></i>
      <span>新建文件</span>
    </button>
    <button type="button" class="toolbar-item" data-testid="toolbar-refresh" title="刷新" @click="store.refresh()">
      <i class="ri-refresh-line" aria-hidden="true"></i>
      <span>刷新</span>
    </button>
    <button
      type="button"
      class="toolbar-item"
      data-testid="toolbar-props"
      title="属性"
      :disabled="store.selectedCount !== 1"
      @click="emit('props')"
    >
      <i class="ri-information-line" aria-hidden="true"></i>
      <span>属性</span>
    </button>

    <span class="toolbar-spacer"></span>

    <button
      type="button"
      class="toolbar-item view-btn"
      :class="{ active: store.viewMode === 'list' }"
      data-testid="view-list"
      title="详情视图"
      aria-label="详情视图"
      :aria-pressed="store.viewMode === 'list'"
      @click="store.setView('list')"
    >
      <i class="ri-file-list-3-line" aria-hidden="true"></i>
    </button>
    <button
      type="button"
      class="toolbar-item view-btn"
      :class="{ active: store.viewMode === 'icon' }"
      data-testid="view-icon"
      title="图标视图"
      aria-label="图标视图"
      :aria-pressed="store.viewMode === 'icon'"
      @click="store.setView('icon')"
    >
      <i class="ri-grid-line" aria-hidden="true"></i>
    </button>
    <button
      type="button"
      class="toolbar-item view-btn"
      :class="{ active: store.viewMode === 'split' }"
      data-testid="view-split"
      title="分栏视图"
      aria-label="分栏视图"
      :aria-pressed="store.viewMode === 'split'"
      @click="store.setView('split')"
    >
      <i class="ri-layout-column-line" aria-hidden="true"></i>
    </button>

    <label class="toolbar-item toolbar-select" title="排序字段">
      <i class="ri-filter-3-line" aria-hidden="true"></i>
      <select data-testid="sort-select" :value="store.sortKey" @change="onSortChange">
        <option value="name">名称</option>
        <option value="size">大小</option>
        <option value="mtime">时间</option>
      </select>
    </label>
    <button
      type="button"
      class="toolbar-item view-btn"
      data-testid="sort-order"
      :title="store.sortOrder === 'asc' ? '升序' : '降序'"
      :aria-label="store.sortOrder === 'asc' ? '升序' : '降序'"
      @click="store.setSort(store.sortKey)"
    >
      <i :class="store.sortOrder === 'asc' ? 'ri-sort-asc' : 'ri-sort-desc'" aria-hidden="true"></i>
    </button>

    <label class="toolbar-item toolbar-search">
      <i class="ri-search-line" aria-hidden="true"></i>
      <input
        v-model="store.searchKeyword"
        data-testid="search-input"
        type="search"
        placeholder="搜索当前目录"
        aria-label="搜索当前目录"
      />
    </label>
  </div>
</template>

<script setup lang="ts">
import type { SortKey } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'

const emit = defineEmits<{
  (e: 'upload'): void
  (e: 'new-folder'): void
  (e: 'new-file'): void
  (e: 'props'): void
}>()

const store = useExplorerStore()

function onSortChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as SortKey
  void store.setSort(value)
}
</script>
