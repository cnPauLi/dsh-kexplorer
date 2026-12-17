<template>
  <nav class="kexplorer-activity-bar" aria-label="活动栏">
    <div class="activity-items">
      <button
        v-for="item in modules"
        :key="item.id"
        type="button"
        class="activity-item"
        :class="{ active: item.id === activeModule }"
        data-testid="activity-item"
        :data-module="item.id"
        :aria-pressed="item.id === activeModule"
        :aria-label="item.label"
        :title="item.label"
        @click="emit('select', item.id)"
      >
        <i :class="item.icon" aria-hidden="true"></i>
        <span class="activity-label">{{ item.label }}</span>
      </button>
    </div>
    <button
      v-if="!embedded"
      type="button"
      class="activity-theme"
      data-testid="theme-toggle"
      :data-theme-mode="mode"
      :aria-label="themeLabel"
      :title="themeLabel"
      @click="cycle"
    >
      <i :class="themeIcon" aria-hidden="true"></i>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useTheme, type ThemeMode } from '@/composables/useTheme'
import { isEmbedded } from '@/api/client'

interface ActivityModule {
  id: string
  label: string
  icon: string
}

defineProps<{
  activeModule: string
}>()

const emit = defineEmits<{
  (e: 'select', id: string): void
}>()

const modules: ActivityModule[] = [
  { id: 'files', label: '文件管理', icon: 'ri-folder-fill' },
  { id: 'editor', label: '代码编辑', icon: 'ri-code-s-slash-line' }
]

const { mode, cycle } = useTheme()
const embedded = isEmbedded()

const themeIcon = computed(() => {
  if (mode.value === 'dark') return 'ri-moon-line'
  if (mode.value === 'auto') return 'ri-contrast-line-2'
  return 'ri-sun-line'
})

const themeLabels: Record<ThemeMode, string> = {
  light: '亮色主题（点击切换为暗色）',
  dark: '暗色主题（点击切换为跟随浏览器）',
  auto: '跟随浏览器主题（点击切换为亮色）'
}

const themeLabel = computed(() => themeLabels[mode.value])
</script>
