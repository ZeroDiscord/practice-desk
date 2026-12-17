import { tokenStore } from '@/auth/token-store'
import { env } from '@/lib/env'

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown
  /** Seconds from a Retry-After header (429/503), when the server sent one. */
  readonly retryAfter: number | null

  constructor(status: number, message: string, detail: unknown = null, retryAfter: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.retryAfter = retryAfter
  }

  get isNetwork() {
    return this.status === 0
  }
  get isUnauthorized() {
    return this.status === 401
  }
  /** 403 or 404 on a scoped resource: treat as "no access" without leaking existence. */
  get isAccessDenied() {
    return this.status === 403 || this.status === 404
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, Math.round((date - Date.now()) / 1000))
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

const unauthorizedListeners = new Set<() => void>()

/** Called when an authenticated request is rejected with 401. */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener)
  return () => unauthorizedListeners.delete(listener)
}

function notifyUnauthorized() {
  unauthorizedListeners.forEach((listener) => listener())
}

export function apiUrl(path: string): string {
  return `${env.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`
}

const DEFAULT_MESSAGES: Record<number, string> = {
  400: 'The request was not accepted.',
  401: 'Your session has expired. Sign in again.',
  403: "You don't have access to this resource.",
  404: 'Not found.',
  409: 'This conflicts with existing data.',
  413: 'The upload is larger than the server accepts.',
  415: 'This file type is not supported.',
  422: 'Some fields are invalid.',
  429: 'Too many requests. Wait a moment and try again.',
}

function defaultMessage(status: number): string {
  if (status >= 500) return 'The server ran into a problem. Try again shortly.'
  return DEFAULT_MESSAGES[status] ?? `Request failed (${status}).`
}

/** Pulls a human message out of FastAPI-style and generic error bodies. */
export function extractErrorMessage(body: unknown): string | null {
  if (typeof body === 'string') return body.trim() || null
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  const detail = record.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as Record<string, unknown> | undefined
    if (first && typeof first.msg === 'string') {
      const loc = Array.isArray(first.loc) ? first.loc.filter((p) => p !== 'body').join('.') : ''
      return loc ? `${loc}: ${first.msg}` : first.msg
    }
  }
  if (detail && typeof detail === 'object' && typeof (detail as { message?: unknown }).message === 'string') {
    return (detail as { message: string }).message
  }
  if (typeof record.message === 'string') return record.message
  if (typeof record.error === 'string') return record.error
  return null
}

const NETWORK_MESSAGE =
  "Can't reach the Practice Desk API. Check your connection or that the backend is running."

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  /** Attach the bearer token (default true). */
  auth?: boolean
}

async function send(path: string, options: RequestOptions = {}): Promise<Response> {
  const { method = 'GET', body, signal, auth = true } = options
  const headers = new Headers({ Accept: 'application/json' })
  let payload: BodyInit | undefined
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    payload = JSON.stringify(body)
  }
  const token = tokenStore.get()
  if (auth && token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(apiUrl(path), { method, headers, body: payload, signal })
  } catch (error) {
    if (isAbortError(error)) throw error
    throw new ApiError(0, NETWORK_MESSAGE, error)
  }

  if (!response.ok) {
    let detail: unknown = null
    let message = defaultMessage(response.status)
    try {
      const contentType = response.headers.get('content-type') ?? ''
      detail = contentType.includes('json') ? await response.json() : await response.text()
      const extracted = extractErrorMessage(detail)
      if (extracted && extracted.length < 400) message = extracted
    } catch {
      /* keep default message */
    }
    if (response.status === 401 && auth && token) notifyUnauthorized()
    throw new ApiError(response.status, message, detail, parseRetryAfter(response.headers.get('retry-after')))
  }
  return response
}

export async function requestJson<T = unknown>(path: string, options?: RequestOptions): Promise<T> {
  const response = await send(path, options)
  if (response.status === 204) return undefined as T
  const text = await response.text()
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiError(response.status, 'The server returned an unreadable response.', text)
  }
}

export interface BlobResponse {
  blob: Blob
  contentType: string
  filename: string | null
}

export async function requestBlob(path: string, options?: RequestOptions): Promise<BlobResponse> {
  const response = await send(path, options)
  const blob = await response.blob()
  const disposition = response.headers.get('content-disposition') ?? ''
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)
  return {
    blob,
    contentType: response.headers.get('content-type') ?? blob.type ?? 'application/octet-stream',
    filename: match?.[1] ? decodeURIComponent(match[1]) : null,
  }
}

export interface UploadProgress {
  loaded: number
  total: number
}

/** XHR-based POST so the UI can show real upload progress. */
export function postFormWithProgress<T = unknown>(
  path: string,
  form: FormData,
  options: { onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal } = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiUrl(path))
    xhr.setRequestHeader('Accept', 'application/json')
    const token = tokenStore.get()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.({ loaded: event.loaded, total: event.total })
    }
    xhr.onload = () => {
      let body: unknown
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        body = xhr.responseText
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as T)
        return
      }
      if (xhr.status === 401 && token) notifyUnauthorized()
      const extracted = extractErrorMessage(body)
      reject(
        new ApiError(xhr.status, extracted ?? defaultMessage(xhr.status), body, parseRetryAfter(xhr.getResponseHeader('retry-after'))),
      )
    }
    xhr.onerror = () => reject(new ApiError(0, NETWORK_MESSAGE))
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))

    if (options.signal) {
      if (options.signal.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'))
        return
      }
      options.signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(form)
  })
}
