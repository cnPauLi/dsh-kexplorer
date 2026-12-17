import { getCurrentScope, onScopeDispose, ref } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'auto'
export type ResolvedThemeMode = Exclude<ThemeMode, 'auto'>

export const THEME_STORAGE_KEY = 'kexplorer:theme'

const THEME_MODES: ThemeMode[] = ['light', 'dark', 'auto']

function readStoredMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'auto') return stored
  } catch {
    // localStorage 不可用时回落到默认值
  }
  return 'light'
}

function systemPrefersDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
}

const mode = ref<ThemeMode>(readStoredMode())
const resolvedMode = ref<ResolvedThemeMode>(
  mode.value === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : mode.value
)

let systemThemeQuery: MediaQueryList | undefined
let themeScopeCount = 0
let themeTarget: HTMLElement | null = null
let embeddedTheme = false

function syncResolvedMode(): void {
  const dark = systemThemeQuery?.matches ?? systemPrefersDark()
  resolvedMode.value = mode.value === 'auto' ? (dark ? 'dark' : 'light') : mode.value
}

function applyMode(next: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = themeTarget ?? document.documentElement
  root.dataset.theme = next
  if (embeddedTheme) {
    document.querySelectorAll<HTMLElement>('.kexplorer-dsh-host').forEach((host) => {
      host.dataset.theme = next
    })
    return
  }
  root.style.setProperty(
    'color-scheme',
    next === 'dark' ? 'dark' : next === 'auto' ? 'light dark' : 'light'
  )
}

function setMode(next: ThemeMode): void {
  mode.value = next
  syncResolvedMode()
  applyMode(next)
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // 忽略持久化失败，主题仍在当前会话生效
  }
}

function cycle(): void {
  const index = THEME_MODES.indexOf(mode.value)
  setMode(THEME_MODES[(index + 1) % THEME_MODES.length])
}

/** Scope theme changes to one mounted host (used by the DSH shadow-root mount). */
export function setThemeTarget(target: HTMLElement | null, embedded = false): void {
  themeTarget = target
  embeddedTheme = embedded
  applyMode(mode.value)
}

/** Follow the DSH theme without persisting a KExplorer-local preference. */
export function applyExternalTheme(next: ThemeMode): void {
  mode.value = next
  syncResolvedMode()
  applyMode(next)
}

function startSystemThemeListener(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    syncResolvedMode()
    return
  }
  if (!systemThemeQuery) {
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemThemeQuery.addEventListener('change', syncResolvedMode)
  }
  syncResolvedMode()
}

function stopSystemThemeListener(): void {
  systemThemeQuery?.removeEventListener('change', syncResolvedMode)
  systemThemeQuery = undefined
}

export function useTheme() {
  if (!themeTarget && typeof document !== 'undefined') {
    themeTarget = document.documentElement
    applyMode(mode.value)
  }
  if (getCurrentScope()) {
    themeScopeCount += 1
    startSystemThemeListener()
    let disposed = false
    onScopeDispose(() => {
      if (disposed) return
      disposed = true
      themeScopeCount = Math.max(0, themeScopeCount - 1)
      if (themeScopeCount === 0) stopSystemThemeListener()
    })
  }
  return { mode, resolvedMode, setMode, cycle }
}
