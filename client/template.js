/**
 * DeepSeek Harness Client module for KExplorer.
 *
 * scripts/build-dsh.mjs fills the two placeholders below with the built Vue
 * IIFE and its stylesheet. The Vue app mounts inside a shadow root so its
 * large extracted Kodbox stylesheet cannot leak into the DSH page.
 */
window.__ModuleLoader__.load({
  id: 'dsh-kexplorer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef } = React

    const KEXPLORER_CSS = __KEXPLORER_CSS__
    const KEXPLORER_ICON_FONT = __KEXPLORER_ICON_FONT__

    /*__KEXPLORER_IIFE__*/

    const TAB_ID = 'dsh-kexplorer'
    const TAB_KIND = 'kexplorer'
    const NS = 'kexplorer'

    const zh = {
      tabTitle: 'KExplorer 文件',
      guideTitle: 'KExplorer 文件管理',
      guideDescription: '在侧栏中浏览当前工作区目录',
    }
    const en = {
      tabTitle: 'KExplorer',
      guideTitle: 'KExplorer files',
      guideDescription: 'Browse this workspace in the sidebar',
    }

    function GuideArtworkExplorer({ size = 36, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          className,
          'aria-hidden': 'true',
          viewBox: '0 0 36 36',
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
        },
        h('path', {
          d: 'M6.5 12.5C6.5 11.12 7.62 10 9 10h6l2.5 2.5H27c1.38 0 2.5 1.12 2.5 2.5v12c0 1.38-1.12 2.5-2.5 2.5H9c-1.38 0-2.5-1.12-2.5-2.5v-14Z',
          stroke: '#6C8CFF',
          strokeWidth: '2',
        }),
        h('circle', { cx: '22', cy: '21', r: '4.25', stroke: '#4D6BFE', strokeWidth: '2' }),
        h('path', { d: 'M25.2 24.2L28.5 27.5', stroke: '#4D6BFE', strokeWidth: '2', strokeLinecap: 'round' })
      )
    }

    function useDshTheme(props) {
      const useTheme = props.useTheme
      if (typeof useTheme !== 'function') return 'light'
      return useTheme(snapshot => snapshot.active.colorScheme)
    }

    function KExplorerPanel(props) {
      const sessionId = props.sessionId
      const useTabInfo = props.useTabInfo
      const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
      const visible = info ? info.tab.visible !== false : true
      const theme = useDshTheme(props) === 'dark' ? 'dark' : 'light'
      const hostRef = useRef(null)
      const instanceRef = useRef(null)
      const sessionRef = useRef(null)

      useEffect(() => {
        if (!visible || !hostRef.current) return
        if (instanceRef.current && sessionRef.current !== sessionId) {
          instanceRef.current.unmount()
          instanceRef.current = null
          sessionRef.current = null
        }
        if (!instanceRef.current) {
          instanceRef.current = KExplorerVue.mount(hostRef.current, {
            sessionId,
            theme,
            css: KEXPLORER_CSS,
          })
          sessionRef.current = sessionId
        } else {
          instanceRef.current.setSession(sessionId)
        }
      }, [visible, sessionId])

      useEffect(() => {
        if (instanceRef.current) instanceRef.current.setTheme(theme)
      }, [theme])

      useEffect(() => () => {
        if (instanceRef.current) {
          instanceRef.current.unmount()
          instanceRef.current = null
        }
      }, [])

      return h('div', {
        ref: hostRef,
        className: 'kexplorer-dsh-host',
        'data-kexplorer-tab': 'true',
        style: {
          width: '100%',
          height: '100%',
          minWidth: 0,
          minHeight: 0,
          display: 'flex',
          flex: '1 1 auto',
          alignSelf: 'stretch',
          overflow: 'hidden',
        },
      })
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          if (typeof FontFace === 'function' && document.fonts) {
            const fontFace = new FontFace(
              'remixicon',
              `url(${KEXPLORER_ICON_FONT}) format("woff2")`
            )
            document.fonts.add(fontFace)
            fontFace.load().catch(() => {})
            return () => {
              try { document.fonts.delete(fontFace) } catch {}
            }
          }
          const style = document.createElement('style')
          style.setAttribute('data-dsh-kexplorer-icon-font', '')
          style.textContent = `@font-face{font-family:remixicon;src:url(${KEXPLORER_ICON_FONT}) format("woff2");font-display:swap}`
          document.head.append(style)
          return () => style.remove()
        }, 'kexplorer: icon font')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'kexplorer: dictionaries')
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              priority: 'extension',
              title: () => t('tabTitle'),
              guide: [
                {
                  id: 'kexplorer',
                  order: 15,
                  title: () => t('guideTitle'),
                  description: () => t('guideDescription'),
                  icon: GuideArtworkExplorer,
                },
              ],
            }),
          'kexplorer: tab type'
        )
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.right.pane.tab',
                  key: TAB_ID,
                },
                KExplorerPanel
              )
            ),
          'kexplorer: tab body'
        )
      },
    }
  },
})
