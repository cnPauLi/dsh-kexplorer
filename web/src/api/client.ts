import {
  ApiError,
  type AuthStatusResponse,
  type ErrorCode,
  type ExtractConflict,
  type ExtractResponse,
  type FileContentResponse,
  type InfoResponse,
  type ListResponse,
  type LoginResponse,
  type MutationResponse,
  type SaveFileResponse,
  type SortKey,
  type SortOrder,
  type TreeResponse,
  type UploadResponse
} from './types'

const REQUEST_TIMEOUT = 20_000

const enc = (path: string): string => encodeURIComponent(path)

let unauthorizedHandler: (() => void) | null = null

interface ApiRuntimeConfig {
  baseUrl: string
  sessionId: string | null
  embedded: boolean
  assetBase: string
}

const config: ApiRuntimeConfig = {
  baseUrl: '/api',
  sessionId: null,
  embedded: false,
  assetBase: ''
}

export function configureApi(next: Partial<ApiRuntimeConfig>): void {
  Object.assign(config, next)
}

export function isEmbedded(): boolean {
  return config.embedded
}

export function assetUrl(pathname: string): string {
  return config.embedded ? `${config.assetBase}${pathname}` : pathname
}

function requestUrl(pathname: string): string {
  const base = `${config.baseUrl}${pathname}`
  if (!config.sessionId) return base
  return `${base}${base.includes('?') ? '&' : '?'}session=${encodeURIComponent(config.sessionId)}`
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

function isFormData(body: BodyInit | null | undefined): boolean {
  return typeof FormData !== 'undefined' && body instanceof FormData
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorFromBody(body: unknown, status: number): ApiError {
  if (body && typeof body === 'object' && 'error' in body) {
    const error = (body as { error?: { code?: string; message?: string } }).error
    return new ApiError(
      (error?.code as ErrorCode) || 'INTERNAL',
      error?.message || `请求失败（${status}）`,
      status
    )
  }
  return new ApiError('INTERNAL', typeof body === 'string' && body ? body : `请求失败（${status}）`, status)
}

export async function request<T>(
  url: string,
  init: RequestInit = {},
  options: { timeout?: number } = {}
): Promise<T> {
  const controller = new AbortController()
  const timeout = options.timeout ?? REQUEST_TIMEOUT
  const timer = timeout > 0 ? setTimeout(() => controller.abort(), timeout) : undefined

  const headers = new Headers(init.headers)
  if (init.body && !isFormData(init.body) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (config.embedded) headers.set('x-kexplorer-api', '1')

  try {
    const response = await fetch(requestUrl(url), {
      ...init,
      headers,
      signal: controller.signal
    })
    const body = await parseBody(response)
    if (!response.ok) {
      const error = errorFromBody(body, response.status)
      if (error.status === 401 && error.code === 'UNAUTHORIZED') {
        unauthorizedHandler?.()
      }
      throw error
    }
    return body as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('TIMEOUT', '请求超时，请稍后重试', 0)
    }
    throw new ApiError('NETWORK', error instanceof Error ? error.message : '网络错误', 0)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function post<T>(url: string, data: unknown): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    body: JSON.stringify(data)
  })
}

function uploadRaw(
  files: File[],
  destPath: string,
  onProgress?: (percent: number) => void
): Promise<UploadResponse> {
  const total = files.length
  let completed = 0
  const sendOne = (file: File): Promise<void> => new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', requestUrl(`/upload?path=${enc(destPath)}&name=${enc(file.name)}`))
    xhr.timeout = 0
    xhr.setRequestHeader('x-kexplorer-api', '1')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !onProgress) return
      const fraction = event.total > 0 ? event.loaded / event.total : 0
      onProgress(Math.round(((completed + fraction) / total) * 100))
    }
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        body = xhr.responseText
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }
      reject(errorFromBody(body, xhr.status))
    }
    xhr.onerror = () => reject(new ApiError('NETWORK', '上传失败，请检查网络', 0))
    xhr.ontimeout = () => reject(new ApiError('TIMEOUT', '上传超时', 0))
    xhr.onabort = () => reject(new ApiError('NETWORK', '上传已取消', 0))
    xhr.send(file)
  })
  return (async () => {
    for (const file of files) {
      await sendOne(file)
      completed += 1
      onProgress?.(Math.round((completed / total) * 100))
    }
    return { ok: true } as UploadResponse
  })()
}

function upload(
  files: File[],
  destPath: string,
  onProgress?: (percent: number) => void
): Promise<UploadResponse> {
  if (config.embedded) return uploadRaw(files, destPath, onProgress)
  return new Promise<UploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/upload')
    xhr.timeout = 0

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    xhr.onload = () => {
      let body: unknown = null
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        body = xhr.responseText
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve((body || { ok: true }) as UploadResponse)
        return
      }
      reject(errorFromBody(body, xhr.status))
    }

    xhr.onerror = () => reject(new ApiError('NETWORK', '上传失败，请检查网络', 0))
    xhr.ontimeout = () => reject(new ApiError('TIMEOUT', '上传超时', 0))
    xhr.onabort = () => reject(new ApiError('NETWORK', '上传已取消', 0))

    const form = new FormData()
    form.append('path', destPath)
    files.forEach((file) => form.append('files', file))
    xhr.send(form)
  })
}

export const api = {
  auth(): Promise<AuthStatusResponse> {
    return request<AuthStatusResponse>('/auth')
  },

  login(password: string): Promise<LoginResponse> {
    return post<LoginResponse>('/login', { password })
  },

  list(path: string, sort: SortKey = 'name', order: SortOrder = 'asc'): Promise<ListResponse> {
    return request<ListResponse>(
      `/list?path=${enc(path)}&sort=${encodeURIComponent(sort)}&order=${encodeURIComponent(order)}`
    )
  },

  tree(path: string): Promise<TreeResponse> {
    return request<TreeResponse>(`/tree?path=${enc(path)}`)
  },

  info(path: string): Promise<InfoResponse> {
    return request<InfoResponse>(`/info?path=${enc(path)}`)
  },

  file(path: string): Promise<FileContentResponse> {
    return request<FileContentResponse>(`/file?path=${enc(path)}`)
  },

  saveFile(path: string, content: string): Promise<SaveFileResponse> {
    return request<SaveFileResponse>('/file', {
      method: 'PUT',
      body: JSON.stringify({ path, content })
    })
  },

  rawUrl(path: string, download = false): string {
    return requestUrl(`/raw?path=${enc(path)}${download ? '&download=1' : ''}`)
  },

  mkdir(path: string): Promise<MutationResponse> {
    return post<MutationResponse>('/mkdir', { path })
  },

  mkfile(path: string): Promise<MutationResponse> {
    return post<MutationResponse>('/mkfile', { path })
  },

  rename(path: string, name: string): Promise<MutationResponse> {
    return post<MutationResponse>('/rename', { path, name })
  },

  remove(paths: string[]): Promise<MutationResponse> {
    return post<MutationResponse>('/delete', { paths })
  },

  copy(paths: string[], dest: string): Promise<MutationResponse> {
    return post<MutationResponse>('/copy', { paths, dest })
  },

  move(paths: string[], dest: string): Promise<MutationResponse> {
    return post<MutationResponse>('/move', { paths, dest })
  },

  chmod(path: string, mode: string): Promise<MutationResponse> {
    return post<MutationResponse>('/chmod', { path, mode })
  },

  extract(path: string, dest: string, conflict: ExtractConflict): Promise<ExtractResponse> {
    return request<ExtractResponse>(
      '/extract',
      { method: 'POST', body: JSON.stringify({ path, dest, conflict }) },
      // 大压缩包解压可能超过默认请求超时。
      { timeout: 0 }
    )
  },

  upload
}
