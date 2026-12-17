import { Download, FileQuestion, MessagesSquare } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api, toBBox } from '@/api/adapter'
import { ApiError } from '@/api/http'
import { useDocument, useExtraction, useRetryDocument } from '@/api/queries'
import { WorkspaceHeader } from '@/app/shell/workspace-header'
import { useWorkspace, workspacePaths } from '@/app/workspace-context'
import { EmptyState, ErrorState, NoAccess } from '@/components/states'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { downloadBlob, exportFilename } from '@/lib/download'
import { formatDateTime, pluralize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DocumentCanvas, type Highlight } from './document-canvas'
import { ExtractionPanel, type PanelTab, type Selection } from './extraction-panel'
import { PipelineStatus } from './pipeline-status'

export function DocumentPage() {
  const { ws } = useWorkspace()
  const { documentId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const document = useDocument(ws, documentId)
  const retry = useRetryDocument(ws)
  const doc = document.data

  const extractionAvailable =
    !!doc && (doc.status === 'ready' || doc.status === 'indexing' || (doc.status === 'failed' && doc.failure_stage === 'indexing'))
  const extraction = useExtraction(ws, documentId, extractionAvailable)

  const page = Math.max(1, Number(params.get('page')) || 1)
  const setPage = (next: number) =>
    setParams(
      (prev) => {
        const updated = new URLSearchParams(prev)
        updated.set('page', String(next))
        return updated
      },
      { replace: true },
    )

  // Citation deep links: ?page=14&bbox=x0,y0,x1,y1 (or &anchor=…)
  const linked = useMemo<Selection | null>(() => {
    const bbox = toBBox(params.get('bbox')?.split(',').map(Number) ?? null)
    const anchor = params.get('anchor')
    if (!bbox && !anchor) return null
    return { key: 'link', source: { page, bbox, anchor }, tone: 'evidence' }
    // Only the initial link matters; later page changes keep the same evidence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [selection, setSelection] = useState<Selection | null>(linked)
  const [tab, setTab] = useState<PanelTab>('fields')
  const [mobilePane, setMobilePane] = useState<'document' | 'data'>('document')

  const onSelect = (next: Selection) => {
    setSelection(next)
    if (next.source.page) setPage(next.source.page)
    setMobilePane('document')
  }

  const highlight: Highlight | null =
    selection && selection.source.page
      ? {
          id: selection.key,
          page: selection.source.page,
          bbox: selection.source.bbox,
          anchor: selection.source.anchor,
          tone: selection.tone,
        }
      : null

  const exportJson = async () => {
    if (!doc) return
    try {
      const file = await api.documents.exportJson(ws, doc.id)
      downloadBlob(file.blob, exportFilename(doc.filename))
    } catch (error) {
      toast.error('Export failed', { description: error instanceof Error ? error.message : undefined })
    }
  }

  const crumbs = [{ label: 'Documents', to: workspacePaths.documents(ws) }, { label: doc?.filename ?? 'Document' }]

  if (document.isError) {
    const denied = document.error instanceof ApiError && document.error.status === 403
    const missing = document.error instanceof ApiError && document.error.status === 404
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkspaceHeader crumbs={crumbs} />
        {denied ? (
          <NoAccess />
        ) : missing ? (
          <EmptyState
            className="flex-1"
            icon={FileQuestion}
            title="Document not found in this workspace"
            description="It may have been removed, or the link belongs to a different client workspace."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to={workspacePaths.documents(ws)}>Back to documents</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={document.error} onRetry={() => void document.refetch()} />
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspaceHeader
        crumbs={crumbs}
        actions={
          doc && (
            <>
              <Button
                asChild={doc.status === 'ready'}
                variant="outline"
                size="sm"
                disabled={doc.status !== 'ready'}
                className="hidden sm:inline-flex"
              >
                {doc.status === 'ready' ? (
                  <Link to={`${workspacePaths.ask(ws)}?document=${doc.id}`}>
                    <MessagesSquare aria-hidden="true" />
                    Ask about this
                  </Link>
                ) : (
                  <span>
                    <MessagesSquare aria-hidden="true" />
                    Ask about this
                  </span>
                )}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void exportJson()} disabled={!extractionAvailable} data-testid="export-json">
                <Download aria-hidden="true" />
                <span className="hidden sm:inline">Export JSON</span>
              </Button>
            </>
          )
        }
      />

      {/* Small screens: one pane at a time. */}
      <div className="flex shrink-0 border-b p-1.5 lg:hidden" role="tablist" aria-label="View">
        {(
          [
            ['document', 'Original'],
            ['data', 'Extracted data'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={mobilePane === value}
            onClick={() => setMobilePane(value)}
            className={cn(
              'pressable h-7 flex-1 cursor-pointer rounded-md text-[13px] font-medium text-muted-foreground',
              mobilePane === value && 'bg-accent text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Original document"
          className={cn('min-w-0 flex-1 flex-col border-r', mobilePane === 'document' ? 'flex' : 'hidden lg:flex')}
        >
          {doc ? (
            <DocumentCanvas key={doc.id} ws={ws} doc={doc} page={page} onPageChange={setPage} highlight={highlight} />
          ) : (
            <div className="flex-1 bg-canvas p-6">
              <Skeleton className="mx-auto aspect-[1/1.414] w-full max-w-xl" />
            </div>
          )}
        </section>

        <aside
          aria-label="Extracted data"
          className={cn(
            'min-h-0 w-full shrink-0 flex-col bg-background lg:w-[380px] xl:w-[440px] 2xl:w-[500px]',
            mobilePane === 'data' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div className="shrink-0 border-b px-4 py-3">
            {doc ? (
              <>
                <h1 className="truncate text-[14px] font-semibold" title={doc.filename} data-testid="document-title">
                  {doc.filename}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
                  <StatusBadge doc={doc} />
                  {doc.page_count !== null && <span>{pluralize(doc.page_count, 'page')}</span>}
                  <span>Uploaded {formatDateTime(doc.created_at)}</span>
                </div>
              </>
            ) : (
              <>
                <Skeleton className="h-4 w-48" />
                <Skeleton className="mt-2 h-5 w-32" />
              </>
            )}
          </div>

          {doc && doc.status === 'failed' && doc.failure_stage === 'indexing' && extraction.data && (
            <div className="shrink-0 border-b bg-danger-soft px-4 py-2 text-[12px] text-destructive">
              Indexing failed, so this document is not searchable yet. Its extraction is shown below.{' '}
              <button
                type="button"
                className="cursor-pointer font-medium underline underline-offset-2"
                onClick={() => retry.mutate(doc.id, { onError: (e) => toast.error('Retry was not accepted', { description: e.message }) })}
              >
                Retry indexing
              </button>
            </div>
          )}

          {!doc ? (
            <div className="grid gap-2 p-4">
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
            </div>
          ) : !extractionAvailable ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <PipelineStatus
                ws={ws}
                doc={doc}
                retrying={retry.isPending}
                onRetry={() =>
                  retry.mutate(doc.id, {
                    onSuccess: () => toast.success('Retry queued'),
                    onError: (e) => toast.error('Retry was not accepted', { description: e.message }),
                  })
                }
              />
            </div>
          ) : extraction.isPending ? (
            <div className="grid gap-2 p-4" role="status" aria-label="Loading extraction">
              {Array.from({ length: 7 }).map((_, i) => (
                <Skeleton key={i} className="h-7" />
              ))}
            </div>
          ) : extraction.isError ? (
            extraction.error instanceof ApiError && extraction.error.status === 409 ? (
              <PipelineStatus ws={ws} doc={doc} />
            ) : (
              <ErrorState error={extraction.error} title="Could not load the extraction" onRetry={() => void extraction.refetch()} />
            )
          ) : (
            <ExtractionPanel
              extraction={extraction.data}
              filename={doc.filename}
              currentPage={page}
              selection={selection}
              onSelect={onSelect}
              tab={tab}
              onTabChange={setTab}
            />
          )}
        </aside>
      </div>
    </div>
  )
}
