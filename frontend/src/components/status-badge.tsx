import { AlertCircle, Clock3, Loader2 } from 'lucide-react'
import type { DocumentRecord } from '@/api/types'
import { cn } from '@/lib/utils'

const STAGE_LABEL: Record<string, string> = {
  extraction: 'extraction',
  extracting: 'extraction',
  indexing: 'indexing',
  upload: 'upload',
}

function statusLabel(doc: Pick<DocumentRecord, 'status' | 'failure_stage'>): string {
  switch (doc.status) {
    case 'queued':
      return 'Queued'
    case 'extracting':
      return 'Extracting'
    case 'indexing':
      return 'Indexing'
    case 'ready':
      return 'Ready'
    case 'failed':
      return doc.failure_stage ? `Failed in ${STAGE_LABEL[doc.failure_stage] ?? doc.failure_stage}` : 'Failed'
  }
}

export function StatusBadge({
  doc,
  className,
}: {
  doc: Pick<DocumentRecord, 'status' | 'failure_stage'>
  className?: string
}) {
  const label = statusLabel(doc)
  const tone = {
    queued: 'text-muted-foreground bg-muted border-border',
    extracting: 'text-primary bg-info-soft border-primary/15',
    indexing: 'text-primary bg-info-soft border-primary/15',
    ready: 'text-muted-foreground border-transparent px-0',
    failed: 'text-destructive bg-danger-soft border-destructive/20',
  }[doc.status]

  return (
    <span
      data-status={doc.status}
      className={cn(
        'inline-flex h-[22px] items-center gap-1.5 rounded-full border px-2 text-[12px] leading-none font-medium whitespace-nowrap',
        tone,
        className,
      )}
    >
      {doc.status === 'queued' && <Clock3 className="size-3" aria-hidden="true" />}
      {(doc.status === 'extracting' || doc.status === 'indexing') && (
        <Loader2 className="size-3 animate-[spin_0.8s_linear_infinite]" aria-hidden="true" />
      )}
      {doc.status === 'ready' && <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />}
      {doc.status === 'failed' && <AlertCircle className="size-3" aria-hidden="true" />}
      {label}
    </span>
  )
}
