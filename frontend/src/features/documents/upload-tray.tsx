import { AlertCircle, Copy, FileCheck2, Loader2, RotateCw, X } from 'lucide-react'
import { Link } from 'react-router'
import type { DocumentRecord, WorkspaceRef } from '@/api/types'
import { workspacePaths } from '@/app/workspace-context'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { UploadItem } from './use-upload-queue'

export function UploadTray({
  ws,
  items,
  documents,
  onRetry,
  onRetryFailed,
  onDismiss,
  onClear,
  onCancel,
}: {
  ws: WorkspaceRef
  items: UploadItem[]
  documents: DocumentRecord[] | undefined
  onRetry: (key: string) => void
  onRetryFailed: () => void
  onDismiss: (key: string) => void
  onClear: () => void
  onCancel: (batchId: string) => void
}) {
  if (!items.length) return null
  const byId = new Map((documents ?? []).map((d) => [d.id, d]))
  const failed = items.filter((item) => item.status === 'failed').length
  const uploading = items.filter((i) => i.status === 'uploading')

  return (
    <section aria-label="Uploads" aria-live="polite" className="overflow-hidden rounded-lg border bg-background" data-testid="upload-tray">
      <div className="flex h-9 items-center justify-between border-b bg-subtle px-3">
        <p className="text-[12px] font-medium text-muted-foreground">
          {uploading.length ? `Uploading ${uploading.length} of ${items.length}` : `Uploads (${items.length})`}
        </p>
        <div className="flex items-center gap-1">
          {!uploading.length && failed > 1 && (
            <Button variant="ghost" size="xs" onClick={onRetryFailed}>{failed > 10 ? 'Retry next 10' : 'Retry ' + failed + ' failed'}</Button>
          )}
          {uploading.length > 0 && (
            <Button variant="ghost" size="xs" onClick={() => onCancel(uploading[0].batchId)}>
              Cancel
            </Button>
          )}
          {uploading.length < items.length && (
            <Button variant="ghost" size="xs" onClick={onClear}>
              Clear finished
            </Button>
          )}
        </div>
      </div>
      <ul className="max-h-60 divide-y overflow-y-auto scrollbar-thin">
        {items.map((item) => {
          const doc = item.documentId ? byId.get(item.documentId) : undefined
          return (
            <li key={item.key} className="flex items-center gap-3 px-3 py-2 text-[13px]" data-upload-status={item.status}>
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-md border',
                  item.status === 'rejected' || item.status === 'failed'
                    ? 'border-destructive/20 bg-danger-soft text-destructive'
                    : 'bg-subtle text-muted-foreground',
                )}
                aria-hidden="true"
              >
                {item.status === 'uploading' ? (
                  <Loader2 className="size-3.5 animate-[spin_0.8s_linear_infinite]" />
                ) : item.status === 'duplicate' ? (
                  <Copy className="size-3.5" />
                ) : item.status === 'rejected' || item.status === 'failed' ? (
                  <AlertCircle className="size-3.5" />
                ) : (
                  <FileCheck2 className="size-3.5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {doc && item.status === 'accepted' ? (
                    <Link to={workspacePaths.document(ws, doc.id)} className="truncate font-medium hover:underline">
                      {item.file.name}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">{item.file.name}</span>
                  )}
                  <span className="tabular shrink-0 text-[12px] text-muted-foreground">{formatBytes(item.file.size)}</span>
                </div>
                {item.status === 'uploading' ? (
                  <div
                    className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`Uploading ${item.file.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(item.progress * 100)}
                  >
                    <div
                      className="h-full origin-left rounded-full bg-primary transition-transform duration-200 ease-out"
                      style={{ transform: `scaleX(${Math.max(0.03, item.progress)})` }}
                    />
                  </div>
                ) : item.message ? (
                  <p
                    className={cn(
                      'mt-0.5 truncate text-[12px]',
                      item.status === 'duplicate' ? 'text-muted-foreground' : 'text-destructive',
                    )}
                    title={item.message}
                  >
                    {item.message}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {item.status === 'uploading' && (
                  <span className="tabular w-9 text-right text-[12px] text-muted-foreground">{Math.round(item.progress * 100)}%</span>
                )}
                {item.status === 'accepted' && doc && <StatusBadge doc={doc} />}
                {item.status === 'accepted' && !doc && <span className="text-[12px] text-muted-foreground">Acknowledged</span>}
                {item.status === 'duplicate' && item.documentId && (
                  <Button asChild variant="ghost" size="xs">
                    <Link to={workspacePaths.document(ws, item.documentId)}>View existing</Link>
                  </Button>
                )}
                {item.status === 'failed' && (
                  <Button variant="ghost" size="xs" onClick={() => onRetry(item.key)}>
                    <RotateCw aria-hidden="true" />
                    Retry
                  </Button>
                )}
                {item.status !== 'uploading' && (
                  <Button variant="ghost" size="icon-xs" onClick={() => onDismiss(item.key)} aria-label={`Dismiss ${item.file.name}`}>
                    <X aria-hidden="true" />
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
