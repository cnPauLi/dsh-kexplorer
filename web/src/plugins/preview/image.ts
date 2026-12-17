import { api } from '@/api/client'
import type { FileEntry } from '@/api/types'
import { useExplorerStore } from '@/stores/explorer'
import type { LightboxItem } from './photoswipe'
import type { PreviewPlugin, PreviewResult } from './types'

export const IMAGE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'ico',
  'avif'
])

function extOf(entry: FileEntry): string {
  const ext = entry.ext || entry.name.split('.').pop() || ''
  return ext.replace(/^\./, '').toLowerCase()
}

function isImage(entry: FileEntry): boolean {
  return !entry.isDir && IMAGE_EXTS.has(extOf(entry))
}

function toLightboxItem(entry: FileEntry): LightboxItem {
  const url = api.rawUrl(entry.path)
  return {
    src: url,
    msrc: url,
    title: entry.name
  }
}

export const imagePlugin: PreviewPlugin = {
  id: 'image',
  name: '图片预览',
  priority: 30,

  match(entry: FileEntry): boolean {
    return isImage(entry)
  },

  async load(entry: FileEntry): Promise<PreviewResult> {
    const store = useExplorerStore()
    const siblings = store.entries.filter(isImage)
    if (!siblings.some((item) => item.path === entry.path)) {
      siblings.unshift(entry)
    }
    const index = Math.max(
      0,
      siblings.findIndex((item) => item.path === entry.path)
    )
    return { type: 'lightbox', items: siblings.map(toLightboxItem), index }
  }
}
