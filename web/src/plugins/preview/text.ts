import hljs from 'highlight.js/lib/common'
import { api } from '@/api/client'
import { ApiError, type FileEntry } from '@/api/types'
import type { PreviewPlugin, PreviewResult } from './types'

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024

// 扩展名 → highlight.js 语言。未覆盖的扩展名按 plaintext 高亮。
const LANGUAGE_BY_EXT: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  json: 'json',
  php: 'php',
  md: 'markdown',
  markdown: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  vue: 'xml',
  xml: 'xml',
  svg: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  zsh: 'bash',
  env: 'bash',
  go: 'go',
  py: 'python',
  python: 'python',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rs: 'rust',
  rb: 'ruby',
  pl: 'perl',
  sql: 'sql',
  ini: 'ini',
  conf: 'ini',
  toml: 'ini',
  txt: 'plaintext',
  log: 'plaintext',
  plain: 'plaintext',
  text: 'plaintext',
  swift: 'swift',
  kt: 'kotlin',
  kts: 'kotlin',
  lua: 'lua',
  r: 'r',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  diff: 'diff',
  patch: 'diff'
}

const LANGUAGE_BY_NAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  '.env': 'bash',
  '.gitignore': 'plaintext',
  '.gitattributes': 'plaintext',
  '.editorconfig': 'ini'
}

function extOf(entry: FileEntry): string {
  const ext = entry.ext || entry.name.split('.').pop() || ''
  return ext.replace(/^\./, '').toLowerCase()
}

function languageOf(entry: FileEntry): string {
  const name = entry.name.toLowerCase()
  if (LANGUAGE_BY_NAME[name]) return LANGUAGE_BY_NAME[name]
  return LANGUAGE_BY_EXT[extOf(entry)] || ''
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function highlightCode(content: string, language: string): string {
  if (language && hljs.getLanguage(language)) {
    try {
      return hljs.highlight(content, { language, ignoreIllegals: true }).value
    } catch {
      // 语言注册存在但高亮异常时退化为纯文本
    }
  }
  if (hljs.getLanguage('plaintext')) {
    return hljs.highlight(content, { language: 'plaintext', ignoreIllegals: true }).value
  }
  return escapeHtml(content)
}

export const textPlugin: PreviewPlugin = {
  id: 'text',
  name: '文本 / 代码预览',
  priority: 20,

  match(entry: FileEntry): boolean {
    if (entry.isDir) return false
    // 未知扩展名或无扩展名的文件也按文本尝试打开；
    // 真正的二进制内容由 Host API 的 UTF-8 校验返回 NOT_TEXT 后再提示不支持。
    return true
  },

  async load(entry: FileEntry): Promise<PreviewResult> {
    if (entry.size > MAX_PREVIEW_BYTES) {
      return { type: 'dialog', payload: { kind: 'too-large', size: entry.size } }
    }
    try {
      const response = await api.file(entry.path)
      const language = languageOf(entry) || response.language || 'plaintext'
      return {
        type: 'dialog',
        payload: {
          kind: 'text',
          html: highlightCode(response.content, language),
          language,
          content: response.content,
          size: entry.size
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 413 || err.code === 'FILE_TOO_LARGE') {
          return { type: 'dialog', payload: { kind: 'too-large', size: entry.size } }
        }
        if (err.status === 415 || err.code === 'NOT_TEXT') {
          return {
            type: 'dialog',
            payload: { kind: 'unsupported', reason: '该文件不是可预览的文本' }
          }
        }
        return { type: 'dialog', payload: { kind: 'error', message: err.message } }
      }
      return {
        type: 'dialog',
        payload: {
          kind: 'error',
          message: err instanceof Error ? err.message : '预览加载失败'
        }
      }
    }
  }
}
