import { Check, Loader2, RotateCw, X } from 'lucide-react'
import { useDocumentJob } from '@/api/queries'
import type { DocumentRecord, WorkspaceRef } from '@/api/types'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const STEPS = [
  { key: 'queued', label: 'Queued', detail: 'Accepted and waiting for a worker' },
  { key: 'extracting', label: 'Extracting', detail: 'Transcribing pages and structured fields' },
  { key: 'indexing', label: 'Indexing', detail: 'Making passages searchable for questions' },
  { key: 'ready', label: 'Ready', detail: 'Searchable in Ask' },
] as const

/** Shows where a document is in the pipeline and, on failure, which stage failed. */
/** Attempt history from the optional job endpoint; renders nothing when it is unavailable. */
function JobDetail({ ws, doc }: { ws: WorkspaceRef; doc: DocumentRecord }) {
  const job = useDocumentJob(ws, doc.id, doc.status !== 'ready')
  const data = job.data
  if (!data || !data.attempts) return null
  // Compared with the fetch time, not the render time, so rendering stays pure.
  const nextRetry = data.available_at && new Date(data.available_at).getTime() > job.dataUpdatedAt ? data.available_at : null
  const retrying = doc.status !== 'failed' && !!data.last_error
  if (!retrying && doc.status !== 'failed' && data.attempts <= 1) return null
  return (
    <div className="mt-4 rounded-md border px-3 py-2.5 text-[12px]" data-testid="job-detail">
      <p className="font-medium">
        {doc.status === 'failed'
          ? `Stopped after ${data.attempts} ${data.attempts === 1 ? 'attempt' : 'attempts'}`
          : `Attempt ${data.attempts}${retrying ? ' · retrying automatically' : ''}`}
      </p>
      {data.last_error && <p className="mt-0.5 break-words text-muted-foreground">Last error: {data.last_error}</p>}
      {nextRetry && <p className="mt-0.5 text-muted-foreground">Next attempt after {formatDateTime(nextRetry)}</p>}
    </div>
  )
}

export function PipelineStatus({
  ws,
  doc,
  onRetry,
  retrying,
}: {
  ws: WorkspaceRef
  doc: DocumentRecord
  onRetry?: () => void
  retrying?: boolean
}) {
  const failedStage = doc.status === 'failed' ? (doc.failure_stage === 'indexing' ? 'indexing' : 'extracting') : null
  const currentIndex = failedStage
    ? STEPS.findIndex((s) => s.key === failedStage)
    : STEPS.findIndex((s) => s.key === doc.status)

  return (
    <div className="p-4" data-testid="pipeline-status">
      <ol className="grid gap-0">
        {STEPS.map((step, index) => {
          const done = index < currentIndex || doc.status === 'ready'
          const active = index === currentIndex && doc.status !== 'ready' && !failedStage
          const failed = index === currentIndex && !!failedStage
          return (
            <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0">
              {index < STEPS.length - 1 && (
                <span
                  className={cn('absolute top-6 bottom-0 left-[11px] w-px', done ? 'bg-success/40' : 'bg-border')}
                  aria-hidden="true"
                />
              )}
              <span
                className={cn(
                  'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background',
                  done && 'border-success/30 bg-success-soft text-success',
                  active && 'border-primary/30 bg-info-soft text-primary',
                  failed && 'border-destructive/30 bg-danger-soft text-destructive',
                )}
                aria-hidden="true"
              >
                {done ? (
                  <Check className="size-3.5" />
                ) : active ? (
                  <Loader2 className="size-3.5 animate-[spin_0.8s_linear_infinite]" />
                ) : failed ? (
                  <X className="size-3.5" />
                ) : (
                  <span className="size-1.5 rounded-full bg-border-strong" />
                )}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className={cn('text-[13px] font-medium', !done && !active && !failed && 'text-muted-foreground')}>
                  {failed ? `${step.label} failed` : step.label}
                  {active && <span className="sr-only"> (in progress)</span>}
                </p>
                <p className="text-[12px] text-muted-foreground">{failed && doc.error ? doc.error : step.detail}</p>
              </div>
            </li>
          )
        })}
      </ol>
      <JobDetail ws={ws} doc={doc} />
      {doc.status === 'failed' && onRetry && (
        <div className="mt-4 rounded-md border bg-subtle p-3">
          <p className="text-[12px] text-muted-foreground">
            {failedStage === 'indexing'
              ? 'Extraction finished, so its output is kept. Retrying re-runs indexing without creating a duplicate document.'
              : 'Retrying re-runs extraction for the same stored file. It never creates a second copy of the document.'}
          </p>
          <Button size="sm" className="mt-2.5" onClick={onRetry} disabled={retrying} data-testid="retry-pipeline">
            {retrying ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
            Retry {failedStage === 'indexing' ? 'indexing' : 'processing'}
          </Button>
        </div>
      )}
    </div>
  )
}
