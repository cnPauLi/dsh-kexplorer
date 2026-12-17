export interface FileEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  mtime: number
  mode: string
  ext: string
  mime: string
}

export type SortKey = 'name' | 'size' | 'mtime' | 'type'
export type SortOrder = 'asc' | 'desc'

export interface ListResponse {
  path: string
  parent: string | null
  entries: FileEntry[]
}

export interface TreeResponse {
  path: string
  entries: FileEntry[]
}

export interface InfoResponse {
  entry: FileEntry
  rwx: string
  readable: boolean
  writable: boolean
  isText: boolean
}

export interface FileContentResponse {
  path: string
  content: string
  size: number
  mtime: number
  language: string
}

export interface SaveFileResponse {
  ok: true
  path: string
  size: number
  mtime: number
}

export interface MutationResponse {
  ok: true
  [key: string]: unknown
}

export interface UploadResponse {
  ok: true
  [key: string]: unknown
}

export type ExtractConflict = 'overwrite' | 'skip'

export interface ExtractResponse {
  ok: true
  dest: string
  extracted: number
  skipped: number
  overwritten: number
}

export interface AuthStatusResponse {
  required: boolean
  authenticated: boolean
}

export interface LoginResponse {
  ok: true
}

export type ErrorCode =
  | 'BAD_PATH'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'EXISTS'
  | 'FILE_TOO_LARGE'
  | 'NOT_TEXT'
  | 'INVALID_NAME'
  | 'INVALID_MODE'
  | 'BAD_ARCHIVE'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_PASSWORD'
  | 'UNAUTHORIZED'
  | 'INTERNAL'
  | 'TIMEOUT'
  | 'NETWORK'

export interface ApiErrorBody {
  error: {
    code: ErrorCode
    message: string
  }
}

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: number

  constructor(code: ErrorCode, message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}
