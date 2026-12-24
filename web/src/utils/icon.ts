import type { FileEntry } from '@/api/types'

export type FileIconTone =
  | 'folder'
  | 'code'
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'ppt'
  | 'file'

export interface FileIcon {
  className: string
  tone: FileIconTone
}

const TONE_ICONS: Record<FileIconTone, string> = {
  folder: 'ri-folder-fill',
  code: 'ri-file-code-fill',
  text: 'ri-file-text-fill',
  image: 'ri-image-fill',
  video: 'ri-video-fill',
  audio: 'ri-music-fill',
  archive: 'ri-file-zip-fill',
  pdf: 'ri-file-pdf-fill',
  word: 'ri-file-word-fill',
  excel: 'ri-file-excel-fill',
  ppt: 'ri-file-ppt-fill',
  file: 'ri-file-fill',
}

const EXTENSIONS: Record<string, FileIconTone> = {
  // code & config
  js: 'code', mjs: 'code', cjs: 'code', jsx: 'code', ts: 'code', tsx: 'code',
  vue: 'code', php: 'code', py: 'code', go: 'code', java: 'code', kt: 'code',
  c: 'code', h: 'code', cpp: 'code', cc: 'code', cs: 'code', rs: 'code',
  rb: 'code', swift: 'code', lua: 'code', sql: 'code', sh: 'code', bash: 'code',
  json: 'code', xml: 'code', yml: 'code', yaml: 'code', html: 'code', htm: 'code',
  css: 'code', scss: 'code', less: 'code', toml: 'code', ini: 'code', conf: 'code',
  // text
  txt: 'text', log: 'text', md: 'text', markdown: 'text', csv: 'text',
  // images
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
  svg: 'image', bmp: 'image', ico: 'image', avif: 'image', tif: 'image', tiff: 'image',
  // video
  mp4: 'video', webm: 'video', mov: 'video', avi: 'video', mkv: 'video',
  mpg: 'video', mpeg: 'video', wmv: 'video', flv: 'video', m4v: 'video',
  // audio
  mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
  aac: 'audio', wma: 'audio',
  // archives
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive',
  bz2: 'archive', xz: 'archive', tgz: 'archive',
  // documents
  pdf: 'pdf',
  doc: 'word', docx: 'word', dot: 'word', dotx: 'word', rtf: 'word',
  xls: 'excel', xlsx: 'excel', xlsm: 'excel', ods: 'excel',
  ppt: 'ppt', pptx: 'ppt', pptm: 'ppt', odp: 'ppt',
}

function extOf(entry: FileEntry): string {
  if (entry.isDir) return ''
  if (entry.ext) return entry.ext.replace(/^\./, '').toLowerCase()
  const name = entry.name
  // 点文件（如 .gitignore）没有后缀；README 这类无点文件名也不应把整个文件名当作后缀
  if (name.startsWith('.') && name.indexOf('.', 1) === -1) return ''
  const index = name.lastIndexOf('.')
  if (index <= 0 || index === name.length - 1) return ''
  return name.slice(index + 1).toLowerCase()
}

export function iconForEntry(entry: FileEntry): FileIcon {
  if (entry.isDir) return { className: TONE_ICONS.folder, tone: 'folder' }
  // 仅对已识别的扩展名使用类型图标；未知后缀、点文件与无后缀文件
  // 统一回退到通用文件图标，避免用后缀文字拼出“自定义图标”。
  const tone = EXTENSIONS[extOf(entry)] ?? 'file'
  return { className: TONE_ICONS[tone], tone }
}
