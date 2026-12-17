import type { FileEntry } from '@/api/types'
import type { PreviewPlugin, PreviewResult } from './types'
import { imagePlugin } from './image'
import { textPlugin } from './text'
import { unsupportedPlugin } from './unsupported'

const registry: PreviewPlugin[] = []

export function registerPreviewPlugin(plugin: PreviewPlugin): void {
  if (registry.some((item) => item.id === plugin.id)) return
  registry.push(plugin)
}

registerPreviewPlugin(imagePlugin)
registerPreviewPlugin(textPlugin)

export function resolvePreviewPlugin(entry: FileEntry): PreviewPlugin {
  const ordered = [...registry].sort((left, right) => right.priority - left.priority)
  return ordered.find((plugin) => plugin.match(entry)) ?? unsupportedPlugin
}

export function resolvePreview(entry: FileEntry): Promise<PreviewResult> {
  return resolvePreviewPlugin(entry).load(entry)
}
