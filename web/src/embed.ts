import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './styles/base.css'
import './styles/extract/kodbox.css'
import './styles/components/app.css'
import './styles/shell/shell.css'
import './styles/components/editor.css'
import { configureApi } from './api/client'
import { applyExternalTheme, setThemeTarget } from './composables/useTheme'

export interface KExplorerMountOptions {
  sessionId: string
  theme?: 'light' | 'dark'
  apiBase?: string
  assetBase?: string
  css?: string
}

export interface KExplorerInstance {
  setSession(sessionId: string): void
  setTheme(theme: 'light' | 'dark'): void
  unmount(): void
}

/**
 * Mount the KExplorer Vue app inside a shadow root so its large extracted
 * stylesheet stays isolated from the DSH page and DSH tokens keep inheriting.
 */
export function mount(host: HTMLElement, options: KExplorerMountOptions): KExplorerInstance {
  configureApi({
    baseUrl: options.apiBase ?? '/kexplorer-api',
    sessionId: options.sessionId,
    embedded: true,
    assetBase: options.assetBase ?? '/kexplorer-assets',
  })
  setThemeTarget(host, true)
  const initialTheme = options.theme === 'dark' ? 'dark' : 'light'
  applyExternalTheme(initialTheme)

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  shadow.replaceChildren()
  if (options.css) {
    const style = document.createElement('style')
    style.textContent = options.css
    shadow.append(style)
  }
  const container = document.createElement('div')
  container.className = 'kexplorer-root-container'
  shadow.append(container)

  const app = createApp(App)
  app.use(createPinia())
  app.mount(container)

  let disposed = false
  return {
    setSession(sessionId: string): void {
      if (disposed) return
      configureApi({ sessionId })
    },
    setTheme(theme: 'light' | 'dark'): void {
      if (disposed) return
      applyExternalTheme(theme === 'dark' ? 'dark' : 'light')
    },
    unmount(): void {
      if (disposed) return
      disposed = true
      app.unmount()
      shadow.replaceChildren()
    },
  }
}
