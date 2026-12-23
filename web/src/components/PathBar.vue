<template>
  <nav class="path-bar" aria-label="当前路径">
    <template v-for="(crumb, index) in store.breadcrumbs" :key="crumb.path">
      <i
        v-if="index === 0"
        class="path-ico ri-home-4-line"
        aria-hidden="true"
      ></i>
      <i v-else class="path-ico ri-folder-3-line" aria-hidden="true"></i>
      <button
        type="button"
        class="path-item"
        :class="{ active: index === store.breadcrumbs.length - 1 }"
        :title="crumb.path"
        @click="store.navigate(crumb.path)"
      >
        {{ crumb.name }}
      </button>
      <i
        v-if="index < store.breadcrumbs.length - 1"
        class="path-sep ri-arrow-right-s-line"
        aria-hidden="true"
      ></i>
    </template>
  </nav>
</template>

<script setup lang="ts">
import { useExplorerStore } from '@/stores/explorer'

const store = useExplorerStore()
</script>
