import type { PreviewPlugin, PreviewResult } from './types'

export const unsupportedPlugin: PreviewPlugin = {
  id: 'unsupported',
  name: '不支持预览',
  priority: -1000,

  match(): boolean {
    return true
  },

  async load(): Promise<PreviewResult> {
    return { type: 'dialog', payload: { kind: 'unsupported' } }
  }
}
