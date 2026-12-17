import { assetUrl } from '@/api/client'

export interface LightboxItem {
  src: string
  msrc?: string
  title?: string
  w?: number
  h?: number
}

export interface PhotoSwipeInstance {
  init(): void
  close?(): void
  listen?(event: string, handler: () => void): void
}

export interface PhotoSwipeConstructor {
  new (
    el: HTMLElement,
    ui: unknown,
    items: LightboxItem[],
    options: Record<string, unknown>
  ): PhotoSwipeInstance
}

export interface PhotoSwipeOptions {
  signal?: AbortSignal
  onClose?: () => void
}

declare global {
  interface Window {
    PhotoSwipe?: PhotoSwipeConstructor
    PhotoSwipeUI_Default?: unknown
  }
}

const cssUrl = (): string => assetUrl('/vendor/photoswipe/photoswipe.css')
const skinCssUrl = (): string => assetUrl('/vendor/photoswipe/default-skin/default-skin.css')
const scriptUrls = (): string[] => [
  assetUrl('/vendor/photoswipe/photoswipe.min.js'),
  assetUrl('/vendor/photoswipe/photoswipe-ui-default.min.js')
]
const templateUrl = (): string => assetUrl('/vendor/photoswipe/photoSwipe.html')
const HIDE_DURATION = 350

const OPTIONS = {
  focus: true,
  bgOpacity: 0.8,
  maxSpreadZoom: 5,
  closeOnScroll: false,
  shareEl: false,
  showAnimationDuration: HIDE_DURATION,
  hideAnimationDuration: HIDE_DURATION,
  showHideOpacity: false,
  history: false,
  captionEl: true
}

interface LightboxSession {
  node: HTMLElement
  gallery: PhotoSwipeInstance | null
  overflow: string | null
  onClose?: () => void
  timer?: ReturnType<typeof setTimeout>
}

let assetsPromise: Promise<void> | null = null
let templatePromise: Promise<string> | null = null
let activeSession: LightboxSession | null = null
let openToken = 0

function loadCss(href: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLLinkElement>(
      `link[data-kexplorer-photoswipe="${href}"]`
    )
    if (existing?.dataset.loaded === '1') {
      resolve()
      return
    }
    const link = existing ?? document.createElement('link')
    const onLoad = (): void => {
      link.dataset.loaded = '1'
      resolve()
    }
    const onError = (): void => {
      link.remove()
      reject(new Error(`加载图片预览样式失败：${href}`))
    }
    link.addEventListener('load', onLoad, { once: true })
    link.addEventListener('error', onError, { once: true })
    if (existing) return
    link.rel = 'stylesheet'
    link.href = href
    link.dataset.kexplorerPhotoswipe = href
    document.head.appendChild(link)
  })
}

function loadOptionalCss(href: string): Promise<void> {
  return loadCss(href).catch(() => undefined)
}

function loadScript(src: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-kexplorer-photoswipe="${src}"]`
    )
    if (existing?.dataset.loaded === '1') {
      resolve()
      return
    }
    const script = existing ?? document.createElement('script')
    const onLoad = (): void => {
      script.dataset.loaded = '1'
      resolve()
    }
    const onError = (): void => {
      script.remove()
      reject(new Error(`加载图片预览脚本失败：${src}`))
    }
    script.addEventListener('load', onLoad, { once: true })
    script.addEventListener('error', onError, { once: true })
    if (existing) return
    script.src = src
    script.async = false
    script.dataset.kexplorerPhotoswipe = src
    document.head.appendChild(script)
  })
}

async function loadScripts(): Promise<void> {
  const urls = scriptUrls()
  if (!window.PhotoSwipe) await loadScript(urls[0])
  if (!window.PhotoSwipeUI_Default) await loadScript(urls[1])
  if (!window.PhotoSwipe || !window.PhotoSwipeUI_Default) {
    throw new Error('图片预览脚本未正确加载')
  }
}

function ensureAssets(): Promise<void> {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      await Promise.all([loadCss(cssUrl()), loadOptionalCss(skinCssUrl())])
      await loadScripts()
    })().catch((err: unknown) => {
      assetsPromise = null
      throw err
    })
  }
  return assetsPromise
}

function loadTemplate(): Promise<string> {
  if (!templatePromise) {
    templatePromise = fetch(templateUrl())
      .then((response) => {
        if (!response.ok) {
          throw new Error(`加载图片预览模板失败（${response.status}）`)
        }
        return response.text()
      })
      .catch((err: unknown) => {
        templatePromise = null
        throw err
      })
  }
  return templatePromise
}

function restoreOverflow(session: LightboxSession): void {
  if (session.overflow === null) return
  document.body.style.overflow = session.overflow
  session.overflow = null
}

// PhotoSwipe v4 初始化时必须拿到每张图的宽高，否则会在 _equalizePoints 读取 undefined.x 报错。
function measureImage(item: LightboxItem): Promise<void> {
  if (item.w && item.h) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const image = new Image()
    const done = (w: number, h: number): void => {
      item.w = w
      item.h = h
      resolve()
    }
    image.onload = () => done(image.naturalWidth || 1600, image.naturalHeight || 1000)
    image.onerror = () => done(item.w || 1600, item.h || 1000)
    image.decoding = 'async'
    image.src = item.src
  })
}

async function measureItems(items: LightboxItem[], token: number): Promise<void> {
  if (token !== openToken) return
  await Promise.all(items.map(measureImage))
}

function cleanupSession(session: LightboxSession): void {
  if (session.timer) {
    clearTimeout(session.timer)
    session.timer = undefined
  }
  restoreOverflow(session)
  session.node.remove()
  if (activeSession === session) activeSession = null
}

function finishClose(session: LightboxSession): void {
  if (activeSession !== session) return
  const onClose = session.onClose
  session.onClose = undefined
  cleanupSession(session)
  onClose?.()
}

function closeSession(session: LightboxSession): void {
  session.onClose = undefined
  try {
    session.gallery?.close?.()
  } catch {
    // 关闭异常时仍继续清理，避免遮罩残留
  }
  cleanupSession(session)
}

function closeActiveSession(): void {
  if (activeSession) closeSession(activeSession)
}

/**
 * 打开 PhotoSwipe 图片灯箱。重复调用会先关闭并清理上一个实例。
 * 返回的函数可取消异步打开或清理已初始化的实例。
 */
export async function openPhotoSwipe(
  items: LightboxItem[],
  index = 0,
  options: PhotoSwipeOptions = {}
): Promise<(() => void) | undefined> {
  if (!items.length) return undefined
  const token = ++openToken
  closeActiveSession()

  let cancelled = false
  let session: LightboxSession | null = null
  const isActive = (): boolean =>
    !cancelled && token === openToken && !options.signal?.aborted
  const cancel = (): void => {
    if (cancelled) return
    cancelled = true
    if (token === openToken) openToken += 1
    if (session && activeSession === session) closeSession(session)
  }

  if (options.signal?.aborted) return undefined
  options.signal?.addEventListener('abort', cancel, { once: true })

  try {
    await ensureAssets()
    if (!isActive()) return undefined
    await measureItems(items, token)
    if (!isActive()) return undefined
    const html = await loadTemplate()
    if (!isActive()) return undefined

    const host = document.createElement('div')
    host.innerHTML = html.trim()
    const node = host.firstElementChild as HTMLElement | null
    if (!node) {
      throw new Error('图片预览模板解析失败')
    }
    node.classList.add('pswp_content')
    document.body.appendChild(node)

    const currentSession: LightboxSession = {
      node,
      gallery: null,
      overflow: document.body.style.overflow,
      onClose: options.onClose
    }
    session = currentSession
    activeSession = currentSession
    document.body.style.overflow = 'hidden'

    const PhotoSwipeCtor = window.PhotoSwipe
    const uiClass = window.PhotoSwipeUI_Default
    if (!PhotoSwipeCtor || !uiClass) {
      cleanupSession(currentSession)
      throw new Error('图片预览脚本未正确加载')
    }

    const safeIndex = Math.min(Math.max(0, Math.floor(index)), items.length - 1)
    try {
      const gallery = new PhotoSwipeCtor(node, uiClass, items, {
        ...OPTIONS,
        index: safeIndex
      })
      currentSession.gallery = gallery

      gallery.listen?.('close', () => {
        if (!isActive() || activeSession !== currentSession) return
        // 立即恢复滚动，等关闭动画结束后再移除节点，避免遮罩残留
        restoreOverflow(currentSession)
        if (currentSession.timer) clearTimeout(currentSession.timer)
        currentSession.timer = setTimeout(() => {
          finishClose(currentSession)
        }, HIDE_DURATION + 80)
      })
      gallery.listen?.('destroy', () => {
        finishClose(currentSession)
      })

      gallery.init()
      return cancel
    } catch (err) {
      currentSession.onClose = undefined
      cleanupSession(currentSession)
      throw err instanceof Error ? err : new Error('图片预览初始化失败')
    }
  } catch (err) {
    if (!isActive()) return undefined
    throw err instanceof Error ? err : new Error('图片预览打开失败')
  } finally {
    options.signal?.removeEventListener('abort', cancel)
  }
}
