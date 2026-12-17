<template>
  <div ref="hostRef" class="file-editor" :data-theme="theme" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basicSetup, EditorView } from 'codemirror'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { keymap } from '@codemirror/view'

type EditorTheme = 'light' | 'dark'

const props = withDefaults(
  defineProps<{
    modelValue: string
    language?: string
    filename?: string
    disabled?: boolean
    theme?: EditorTheme
  }>(),
  {
    language: '',
    filename: '',
    disabled: false,
    theme: 'light'
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'save'): void
}>()

const hostRef = ref<HTMLElement | null>(null)
const languageCompartment = new Compartment()
const disabledCompartment = new Compartment()
const themeCompartment = new Compartment()

let view: EditorView | undefined
let syncingFromProps = false
let languageVersion = 0

const variableTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--file-editor-foreground)',
    backgroundColor: 'var(--file-editor-background)',
    fontSize: '13px'
  },
  '&.cm-focused': {
    outline: 'none'
  },
  '.cm-content': {
    caretColor: 'var(--file-editor-cursor)'
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--file-editor-cursor)'
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--file-editor-selection)'
  },
  '.cm-gutters': {
    color: 'var(--file-editor-gutter-foreground)',
    backgroundColor: 'var(--file-editor-gutter-background)',
    borderRight: 'var(--ks-layout-border-width, 1px) solid var(--file-editor-border)'
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--file-editor-active-line)'
  },
  '.cm-activeLineGutter': {
    color: 'var(--file-editor-active-gutter)',
    backgroundColor: 'var(--file-editor-active-line)'
  },
  '.cm-panels, .cm-tooltip': {
    color: 'var(--file-editor-foreground)',
    backgroundColor: 'var(--file-editor-panel-background)',
    borderColor: 'var(--file-editor-border)'
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    color: 'var(--file-editor-foreground)',
    backgroundColor: 'var(--file-editor-selection)'
  }
})

const saveKeymap = keymap.of([
  {
    key: 'Mod-s',
    preventDefault: true,
    run: () => {
      emit('save')
      return true
    }
  }
])

function themeExtension(theme: EditorTheme): Extension {
  return theme === 'dark' ? [oneDark, variableTheme] : [variableTheme]
}

function disabledExtension(disabled: boolean): Extension {
  return [EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]
}

function resolveLanguage(): LanguageDescription | null {
  const requested = props.language.trim().replace(/^\./, '')
  if (requested) {
    const match = LanguageDescription.matchLanguageName(languages, requested)
    if (match) return match
  }
  return props.filename ? LanguageDescription.matchFilename(languages, props.filename) : null
}

async function syncLanguage(): Promise<void> {
  const version = ++languageVersion
  const description = resolveLanguage()

  if (!description) {
    if (view && version === languageVersion) {
      view.dispatch({ effects: languageCompartment.reconfigure([]) })
    }
    return
  }

  try {
    const language = await description.load()
    if (!view || version !== languageVersion) return
    view.dispatch({ effects: languageCompartment.reconfigure(language) })
  } catch {
    // 语言模块加载失败时保留可编辑的纯文本视图。
    if (!view || version !== languageVersion) return
    view.dispatch({ effects: languageCompartment.reconfigure([]) })
  }
}

watch(
  () => props.modelValue,
  value => {
    if (!view || value === view.state.doc.toString()) return
    syncingFromProps = true
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value }
      })
    } finally {
      syncingFromProps = false
    }
  }
)

watch(
  () => [props.language, props.filename],
  () => void syncLanguage()
)

watch(
  () => props.disabled,
  disabled => {
    view?.dispatch({ effects: disabledCompartment.reconfigure(disabledExtension(disabled)) })
  }
)

watch(
  () => props.theme,
  theme => {
    view?.dispatch({ effects: themeCompartment.reconfigure(themeExtension(theme)) })
  }
)

onMounted(() => {
  if (!hostRef.value) return
  view = new EditorView({
    parent: hostRef.value,
    doc: props.modelValue,
    extensions: [
      saveKeymap,
      basicSetup,
      languageCompartment.of([]),
      disabledCompartment.of(disabledExtension(props.disabled)),
      themeCompartment.of(themeExtension(props.theme)),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !syncingFromProps) {
          emit('update:modelValue', update.state.doc.toString())
        }
      })
    ]
  })
  void syncLanguage()
})

onBeforeUnmount(() => {
  languageVersion += 1
  view?.destroy()
  view = undefined
})
</script>

<style scoped>
.file-editor {
  --file-editor-background: var(--ks-code-background, #ffffff);
  --file-editor-foreground: var(--ks-code-foreground, #24292f);
  --file-editor-gutter-background: var(--ks-code-gutter-background, #f6f8fa);
  --file-editor-gutter-foreground: var(--ks-code-gutter-foreground, #8c959f);
  --file-editor-active-gutter: var(--ks-code-active-gutter, #57606a);
  --file-editor-active-line: var(--ks-code-active-line, rgba(16, 142, 233, 0.06));
  --file-editor-cursor: var(--ks-code-cursor, #0969da);
  --file-editor-selection: var(--ks-code-selection, rgba(9, 105, 218, 0.2));
  --file-editor-panel-background: var(--ks-code-panel-background, #f6f8fa);
  --file-editor-border: var(--ks-border, #c8ced6);
  --file-editor-scrollbar: var(--ks-code-scrollbar, #cdd3db);
  --file-editor-scrollbar-hover: var(--ks-code-scrollbar-hover, #aeb7c2);

  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--file-editor-foreground);
  background: var(--file-editor-background);
  color-scheme: light;
}

.file-editor[data-theme='dark'] {
  --file-editor-background: var(--ks-code-background, #282c34);
  --file-editor-foreground: var(--ks-code-foreground, #abb2bf);
  --file-editor-gutter-background: var(--ks-code-gutter-background, #282c34);
  --file-editor-gutter-foreground: var(--ks-code-gutter-foreground, #7f8794);
  --file-editor-active-gutter: var(--ks-code-active-gutter, #c8ccd4);
  --file-editor-active-line: var(--ks-code-active-line, rgba(255, 255, 255, 0.04));
  --file-editor-cursor: var(--ks-code-cursor, #528bff);
  --file-editor-selection: var(--ks-code-selection, rgba(62, 68, 81, 0.99));
  --file-editor-panel-background: var(--ks-code-panel-background, #21252b);
  --file-editor-border: var(--ks-border, #3a3d41);
  --file-editor-scrollbar: var(--ks-code-scrollbar, #4b5263);
  --file-editor-scrollbar-hover: var(--ks-code-scrollbar-hover, #6b7280);

  color-scheme: dark;
}

.file-editor :deep(.cm-editor) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.file-editor :deep(.cm-scroller) {
  overflow: auto;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  line-height: 1.6;
  scrollbar-color: var(--file-editor-scrollbar) transparent;
  scrollbar-width: thin;
}

.file-editor :deep(.cm-scroller::-webkit-scrollbar) {
  width: 8px;
  height: 8px;
}

.file-editor :deep(.cm-scroller::-webkit-scrollbar-thumb) {
  background: var(--file-editor-scrollbar);
  border-radius: 4px;
}

.file-editor :deep(.cm-scroller::-webkit-scrollbar-thumb:hover) {
  background: var(--file-editor-scrollbar-hover);
}

.file-editor :deep(.cm-scroller::-webkit-scrollbar-track),
.file-editor :deep(.cm-scroller::-webkit-scrollbar-corner) {
  background: transparent;
}
</style>
