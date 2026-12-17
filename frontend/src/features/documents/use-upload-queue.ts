import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/api/adapter'
import { ApiError, isAbortError } from '@/api/http'
import { queryKeys } from '@/api/queries'
import type { DocumentRecord, UploadResult, WorkspaceRef } from '@/api/types'
import { env, FILE_SIGNATURES, isPdfName, MAX_FILENAME_LENGTH } from '@/lib/env'
import { formatBytes, pluralize } from '@/lib/format'
import { uploadBatches } from './upload-batches'

export type UploadItemStatus = 'uploading' | 'accepted' | 'duplicate' | 'rejected' | 'failed'

export interface UploadItem {
  key: string
  file: File
  status: UploadItemStatus
  /** 0..1 */
  progress: number
  message: string | null
  documentId: string | null
  batchId: string
}

let counter = 0
const nextKey = () => `u${Date.now().toString(36)}${(counter++).toString(36)}`

/** The name the server will store: path and control characters removed. */
function storedName(name: string) {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? ''
  return Array.from(base)
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code > 0x1f && code !== 0x7f
    })
    .join('')
}

/** Reads the first bytes to find the real type, as the server does. */
async function sniffType(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  return FILE_SIGNATURES.find(({ bytes }) => bytes.every((byte, i) => head[i] === byte))?.mime ?? null
}

/**
 * Client-side checks that mirror the server. The server rejects a whole request
 * when any file in it fails, so catching problems here keeps good files moving.
 */
export async function inspectFile(file: File): Promise<{ problem: string | null; mime: string | null }> {
  const name = storedName(file.name)
  if (!name) return { problem: 'The file has no usable name.', mime: null }
  if (name.length > MAX_FILENAME_LENGTH) {
    return { problem: `Rename the file to ${MAX_FILENAME_LENGTH} characters or fewer.`, mime: null }
  }
  if (file.size === 0) return { problem: 'The file is empty.', mime: null }
  if (file.size > env.maxUploadBytes) return { problem: `Larger than the ${formatBytes(env.maxUploadBytes)} limit.`, mime: null }
  let mime: string | null
  try {
    mime = await sniffType(file)
  } catch {
    return { problem: 'The file could not be read.', mime: null }
  }
  if (!mime) return { problem: 'Not a PDF, PNG or JPEG.', mime: null }
  return { problem: null, mime }
}

function describeUploadError(error: unknown): string {
  if (!(error instanceof ApiError)) return error instanceof Error ? error.message : 'Upload failed.'
  switch (error.status) {
    case 413:
      return `Larger than the ${formatBytes(env.maxUploadBytes)} limit.`
    case 415:
      return /signature/i.test(error.message)
        ? 'The file contents do not match its type. Re-export it as a PDF, PNG or JPEG.'
        : error.message
    case 409:
      return `${error.message}. This file would exceed the workspace limit.`.replace('..', '.')
    case 429:
      if (error.message === 'Upload slots busy') return 'Uploads are busy. Retry in a few seconds.'
      return `The practice's processing queue is full. Try again${error.retryAfter ? ` in about ${error.retryAfter} seconds` : ' shortly'}.`
    default:
      return error.message
  }
}

/** Errors about a file's content or the workspace quota: resending files one by one isolates them. */
const ISOLATE_STATUSES = new Set([409, 413, 415, 422])

type Outcome = Pick<UploadItem, 'status' | 'message' | 'documentId'>

export function useUploadQueue(ws: WorkspaceRef, documents: DocumentRecord[] | undefined) {
  const queryClient = useQueryClient()
  const [items, setItems] = useState<UploadItem[]>([])
  const controllers = useRef(new Map<string, AbortController>())

  // Abort in-flight uploads if the workspace view unmounts (e.g. client switch).
  useEffect(() => {
    const map = controllers.current
    return () => map.forEach((controller) => controller.abort())
  }, [])

  const patch = useCallback((keys: Set<string>, update: (item: UploadItem) => UploadItem) => {
    setItems((prev) => prev.map((item) => (keys.has(item.key) ? update(item) : item)))
  }, [])

  const settle = useCallback((outcomes: Map<string, Outcome>) => {
    setItems((prev) => prev.map((item) => (outcomes.has(item.key) ? { ...item, ...outcomes.get(item.key), progress: 1 } : item)))
  }, [])

  const mergeDocuments = useCallback(
    (result: UploadResult) => {
      // Show acknowledged rows immediately, then let polling track processing.
      queryClient.setQueryData<DocumentRecord[]>(queryKeys.documents(ws), (prev) => {
        const existing = new Map((prev ?? []).map((d) => [d.id, d]))
        for (const outcome of result.accepted) existing.set(outcome.document.id, outcome.document)
        return [...existing.values()].sort((a, b) => b.created_at.localeCompare(a.created_at))
      })
    },
    [queryClient, ws],
  )

  /** Sends one request (at most 50 files) and maps the server's answers back onto items, in order. */
  const sendRequest = useCallback(
    async (batch: Array<{ item: UploadItem; upload: File }>, signal: AbortSignal): Promise<Map<string, Outcome>> => {
      const keys = new Set(batch.map(({ item }) => item.key))
      const totalBytes = batch.reduce((sum, { upload }) => sum + upload.size, 0) || 1
      const result = await api.documents.upload(
        ws,
        batch.map(({ upload }) => upload),
        {
          signal,
          onProgress: ({ loaded, total }) => {
            // One multipart request: map transferred bytes onto files in order.
            const sent = (loaded / (total || 1)) * totalBytes
            let offset = 0
            const progress = new Map<string, number>()
            for (const { item, upload } of batch) {
              progress.set(item.key, Math.max(0, Math.min(1, (sent - offset) / (upload.size || 1))))
              offset += upload.size
            }
            patch(keys, (item) => ({ ...item, progress: Math.max(item.progress, progress.get(item.key) ?? item.progress) }))
          },
        },
      )
      mergeDocuments(result)

      // Per-file rejections (if an API variant reports them) are matched by name; the rest map in order.
      const rejectedByName = new Map<string, string[]>()
      for (const rejection of result.rejected) {
        rejectedByName.set(rejection.filename, [...(rejectedByName.get(rejection.filename) ?? []), rejection.reason])
      }
      const accepted = [...result.accepted]
      const outcomes = new Map<string, Outcome>()
      for (const { item } of batch) {
        const reasons = rejectedByName.get(item.file.name)
        if (reasons?.length) {
          outcomes.set(item.key, { status: 'rejected', message: reasons.shift() ?? 'Rejected by the server.', documentId: null })
          continue
        }
        const outcome = accepted.shift()
        if (!outcome) {
          outcomes.set(item.key, { status: 'failed', message: 'The server did not acknowledge this file.', documentId: null })
        } else if (outcome.duplicate) {
          outcomes.set(item.key, {
            status: 'duplicate',
            documentId: outcome.duplicate_of ?? outcome.document.id,
            message: `File already in this workspace as ${outcome.document.filename}.`,
          })
        } else {
          outcomes.set(item.key, { status: 'accepted', documentId: outcome.document.id, message: null })
        }
      }
      return outcomes
    },
    [mergeDocuments, patch, ws],
  )

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList)
      if (!files.length) return
      const batchId = nextKey()
      const staged: UploadItem[] = files.map((file) => ({
        key: nextKey(),
        file,
        status: 'uploading',
        progress: 0,
        message: null,
        documentId: null,
        batchId,
      }))
      setItems((prev) => [...staged, ...prev])

      // Pre-checks, including the per-workspace quota (counted by type, like the server).
      const inspected = await Promise.all(staged.map(async (item) => ({ item, ...(await inspectFile(item.file)) })))
      let pdfs = documents?.filter((d) => d.content_type === 'application/pdf' || isPdfName(d.filename)).length ?? 0
      let images = (documents?.length ?? 0) - pdfs
      const outcomes = new Map<string, Outcome>()
      const sending: Array<{ item: UploadItem; upload: File }> = []
      for (const { item, problem, mime } of inspected) {
        let reason = problem
        if (!reason && mime === 'application/pdf' && pdfs >= env.maxPdfsPerWorkspace) {
          reason = `This workspace already holds ${env.maxPdfsPerWorkspace} PDFs, the limit.`
        } else if (!reason && mime !== 'application/pdf' && images >= env.maxImagesPerWorkspace) {
          reason = `This workspace already holds ${env.maxImagesPerWorkspace} images, the limit.`
        }
        if (reason || !mime) {
          outcomes.set(item.key, { status: 'rejected', message: reason, documentId: null })
          continue
        }
        if (mime === 'application/pdf') pdfs += 1
        else images += 1
        // Declare the sniffed type: browsers sometimes report none, and the server requires it to match.
        sending.push({ item, upload: new File([item.file], item.file.name, { type: mime, lastModified: item.file.lastModified }) })
      }
      if (outcomes.size) settle(outcomes)
      if (!sending.length) {
        toast.error(`${pluralize(staged.length, 'file')} not uploaded`, { description: outcomes.values().next().value?.message ?? undefined })
        return
      }

      const controller = new AbortController()
      controllers.current.set(batchId, controller)
      const results = new Map<string, Outcome>()
      try {
        for (const { start, chunk } of uploadBatches(sending)) {
          try {
            const chunkOutcomes = await sendRequest(chunk, controller.signal)
            chunkOutcomes.forEach((outcome, key) => results.set(key, outcome))
            settle(chunkOutcomes)
          } catch (error) {
            if (isAbortError(error)) throw error
            if (error instanceof ApiError && ISOLATE_STATUSES.has(error.status) && chunk.length > 1) {
              // The server rejected the whole request; resend one by one so each file gets its own answer.
              for (const entry of chunk) {
                patch(new Set([entry.item.key]), (item) => ({ ...item, progress: 0 }))
                try {
                  const single = await sendRequest([entry], controller.signal)
                  single.forEach((outcome, key) => results.set(key, outcome))
                  settle(single)
                } catch (singleError) {
                  if (isAbortError(singleError)) throw singleError
                  const outcome: Outcome = { status: 'rejected', message: describeUploadError(singleError), documentId: null }
                  results.set(entry.item.key, outcome)
                  settle(new Map([[entry.item.key, outcome]]))
                }
              }
              continue
            }
            // Backlog full, network or server errors: nothing in this request was stored. Stop here.
            const failed = new Map<string, Outcome>()
            for (const { item } of sending.slice(start)) {
              failed.set(item.key, { status: 'failed', message: describeUploadError(error), documentId: null })
            }
            failed.forEach((outcome, key) => results.set(key, outcome))
            settle(failed)
            toast.error('Upload failed', { description: describeUploadError(error) })
            break
          }
        }
      } catch (error) {
        if (!isAbortError(error)) throw error
        const cancelled = new Map<string, Outcome>()
        for (const { item } of sending) {
          if (!results.has(item.key)) cancelled.set(item.key, { status: 'failed', message: 'Upload cancelled.', documentId: null })
        }
        settle(cancelled)
        return
      } finally {
        controllers.current.delete(batchId)
        void queryClient.invalidateQueries({ queryKey: queryKeys.documents(ws) })
      }

      const all = [...results.values()]
      const accepted = all.filter((o) => o.status === 'accepted').length
      const duplicates = all.filter((o) => o.status === 'duplicate').length
      const rejected = all.filter((o) => o.status === 'rejected').length + outcomes.size
      const failed = all.filter((o) => o.status === 'failed').length
      if (failed && !accepted && !duplicates) return // the failure toast already explained it
      const parts = [
        accepted ? `${pluralize(accepted, 'file')} queued for processing` : null,
        duplicates ? `${pluralize(duplicates, 'duplicate')} skipped` : null,
        rejected ? `${rejected} rejected` : null,
        failed ? `${failed} not sent` : null,
      ].filter(Boolean)
      if (accepted) toast.success(parts.join(' · '))
      else toast.warning(parts.join(' · ') || 'Nothing was uploaded')
    },
    [documents, patch, queryClient, sendRequest, settle, ws],
  )

  const retryItem = useCallback(
    (key: string) => {
      const item = items.find((i) => i.key === key)
      if (!item) return
      setItems((prev) => prev.filter((i) => i.key !== key))
      void addFiles([item.file])
    },
    [addFiles, items],
  )

  const retryFailed = useCallback(() => {
    // A full request may never fit the remaining backlog. Retry a smaller group.
    const failed = items.filter((item) => item.status === 'failed').slice(0, 10)
    if (!failed.length) return
    setItems((prev) => prev.filter((item) => !failed.includes(item)))
    void addFiles(failed.map((item) => item.file))
  }, [addFiles, items])

  const cancelBatch = useCallback((batchId: string) => controllers.current.get(batchId)?.abort(), [])
  const dismiss = useCallback((key: string) => setItems((prev) => prev.filter((i) => i.key !== key)), [])
  const clearFinished = useCallback(() => setItems((prev) => prev.filter((i) => i.status === 'uploading')), [])

  return { items, addFiles, retryItem, retryFailed, cancelBatch, dismiss, clearFinished }
}
