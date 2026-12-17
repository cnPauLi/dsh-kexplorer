import type { FileEntry } from '@/api/types'
import type { LightboxItem } from './photoswipe'

export type PreviewDialogPayload =
  | { kind: 'text'; html: string; language: string; content: string; size: number }
  | { kind: 'too-large'; size: number }
  | { kind: 'unsupported'; reason?: string }
  | { kind: 'error'; message: string }

export type PreviewResult =
  | { type: 'dialog'; payload: PreviewDialogPayload }
  | { type: 'lightbox'; items: LightboxItem[]; index: number }

export interface PreviewPlugin {
  id: string
  name: string
  priority: number
  match(entry: FileEntry): boolean
  load(entry: FileEntry): Promise<PreviewResult>
}
