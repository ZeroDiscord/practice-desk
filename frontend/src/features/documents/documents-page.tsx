import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  MessagesSquare,
  MoreHorizontal,
  RotateCw,
  Search,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api } from '@/api/adapter'
import { ApiError } from '@/api/http'
import { isProcessing, useDocuments, useRetryDocument } from '@/api/queries'
import type { DocumentRecord, DocumentStatus } from '@/api/types'
import { WorkspaceHeader } from '@/app/shell/workspace-header'
import { useWorkspace, workspacePaths } from '@/app/workspace-context'
import { ErrorState, NoAccess } from '@/components/states'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { downloadBlob, exportFilename } from '@/lib/download'
import { ACCEPT_ATTRIBUTE, env } from '@/lib/env'
import { fileExtension, formatBytes, formatDateTime, formatRelative, pluralize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { UploadTray } from './upload-tray'
import { useUploadQueue } from './use-upload-queue'

type Filter = 'all' | 'processing' | 'ready' | 'failed'
type SortKey = 'name' | 'status' | 'pages' | 'created'

const STATUS_ORDER: Record<DocumentStatus, number> = { failed: 0, queued: 1, extracting: 2, indexing: 3, ready: 4 }

function matchesFilter(doc: DocumentRecord, filter: Filter) {
  if (filter === 'all') return true
  if (filter === 'processing') return isProcessing(doc.status)
  return doc.status === filter
}

function FileIcon({ filename, className }: { filename: string; className?: string }) {
  const ext = fileExtension(filename)
  const Icon = ext === 'png' || ext === 'jpg' || ext === 'jpeg' ? FileImage : FileText
  return <Icon className={cn('size-4 shrink-0 text-muted-foreground', className)} aria-hidden="true" />
}

export function DocumentsPage() {
  const { ws, client } = useWorkspace()
  const navigate = useNavigate()
  const documents = useDocuments(ws)
  const retry = useRetryDocument(ws)
  const upload = useUploadQueue(ws, documents.data)
  const fileInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [params, setParams] = useSearchParams()
  const [dragDepth, setDragDepth] = useState(0)

  const query = params.get('q') ?? ''
  const filter = (params.get('status') as Filter | null) ?? 'all'
  const sortKey = (params.get('sort') as SortKey | null) ?? 'created'
  const sortDir = params.get('dir') === 'asc' ? 'asc' : 'desc'

  const setParam = (key: string, value: string | null) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value === null || value === '') next.delete(key)
        else next.set(key, value)
        return next
      },
      { replace: true },
    )
  }

  // "/" focuses search, as in most data tools.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== '/' || event.metaKey || event.ctrlKey) return
      if (target && (target.isContentEditable || /input|textarea|select/i.test(target.tagName))) return
      event.preventDefault()
      searchInput.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const counts = useMemo(() => {
    const list = documents.data ?? []
    return {
      all: list.length,
      processing: list.filter((d) => isProcessing(d.status)).length,
      ready: list.filter((d) => d.status === 'ready').length,
      failed: list.filter((d) => d.status === 'failed').length,
    }
  }, [documents.data])

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const list = (documents.data ?? []).filter(
      (doc) => matchesFilter(doc, filter) && (!needle || doc.filename.toLowerCase().includes(needle)),
    )
    const factor = sortDir === 'asc' ? 1 : -1
    return list.sort((a, b) => {
      let diff: number
      if (sortKey === 'name') diff = a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' })
      else if (sortKey === 'status') diff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
      else if (sortKey === 'pages') diff = (a.page_count ?? -1) - (b.page_count ?? -1)
      else diff = a.created_at.localeCompare(b.created_at)
      return diff * factor || b.created_at.localeCompare(a.created_at)
    })
  }, [documents.data, filter, query, sortDir, sortKey])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setParam('dir', sortDir === 'asc' ? 'desc' : 'asc')
    else {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('sort', key)
          next.set('dir', key === 'name' ? 'asc' : 'desc')
          return next
        },
        { replace: true },
      )
    }
  }

  const openPicker = () => fileInput.current?.click()

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragDepth(0)
    if (event.dataTransfer.files.length) void upload.addFiles(event.dataTransfer.files)
  }

  const exportJson = async (doc: DocumentRecord) => {
    try {
      const file = await api.documents.exportJson(ws, doc.id)
      downloadBlob(file.blob, exportFilename(doc.filename))
    } catch (error) {
      toast.error('Export failed', { description: error instanceof Error ? error.message : undefined })
    }
  }

  const retryDocument = (doc: DocumentRecord) =>
    retry.mutate(doc.id, {
      onSuccess: () => toast.success(`Retrying ${doc.filename}`, { description: 'It is back in the processing queue.' }),
      onError: (error) => toast.error('Retry was not accepted', { description: error.message }),
    })

  const accessDenied = documents.error instanceof ApiError && documents.error.isAccessDenied
  const empty = documents.isSuccess && documents.data.length === 0

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragDepth((d) => d + 1)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDragLeave={() => setDragDepth((d) => Math.max(0, d - 1))}
      onDrop={onDrop}
    >
      <WorkspaceHeader
        crumbs={[{ label: 'Documents' }]}
        actions={
          !accessDenied && (
            <Button size="sm" onClick={openPicker} data-testid="upload-button">
              <Upload aria-hidden="true" />
              Upload
            </Button>
          )
        }
      />
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT_ATTRIBUTE}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="file-input"
        onChange={(event) => {
          if (event.target.files?.length) void upload.addFiles(event.target.files)
          event.target.value = ''
        }}
      />

      <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="page-scroll">
      {accessDenied ? (
        <NoAccess />
      ) : (
        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[17px] font-semibold tracking-tight">Documents</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {documents.isSuccess ? (
                  <>
                    {pluralize(counts.all, 'document')} in {client.name}
                    {counts.processing > 0 && <> · {counts.processing} processing</>}
                    {counts.failed > 0 && <> · {counts.failed} failed</>}
                  </>
                ) : (
                  <>Files uploaded to {client.name}</>
                )}
              </p>
            </div>
          </div>

          <UploadTray
            ws={ws}
            items={upload.items}
            documents={documents.data}
            onRetry={upload.retryItem}
            onRetryFailed={upload.retryFailed}
            onDismiss={upload.dismiss}
            onClear={upload.clearFinished}
            onCancel={upload.cancelBatch}
          />

          {empty ? (
            <button
              type="button"
              onClick={openPicker}
              className="group flex flex-1 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border-strong bg-subtle px-6 py-16 text-center transition-colors duration-150 hover:border-primary/40 hover:bg-info-soft/40 focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
              data-testid="empty-dropzone"
            >
              <span className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-background shadow-xs">
                <UploadCloud className="size-[18px] text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="text-sm font-medium">Upload the first documents for {client.name}</span>
              <span className="mt-1 max-w-sm text-[13px] text-muted-foreground">
                Drop invoices, statements, agreements or scans here, or browse. PDF, PNG and JPEG up to{' '}
                {formatBytes(env.maxUploadBytes)} each. A workspace holds {env.maxPdfsPerWorkspace} PDFs and{' '}
                {env.maxImagesPerWorkspace} images.
              </span>
              <span className="mt-4 inline-flex h-8 items-center rounded-md border bg-background px-3 text-[13px] font-medium shadow-xs">
                Browse files
              </span>
            </button>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    ref={searchInput}
                    value={query}
                    onChange={(event) => setParam('q', event.target.value)}
                    placeholder="Search by filename"
                    aria-label="Search documents by filename"
                    className="pr-8 pl-8 text-[13px]"
                    data-testid="document-search"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setParam('q', null)}
                      className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent"
                      aria-label="Clear search"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    <Kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex">/</Kbd>
                  )}
                </div>
                <div role="group" aria-label="Filter by status" className="flex items-center rounded-md border bg-subtle p-0.5">
                  {(
                    [
                      ['all', 'All'],
                      ['processing', 'Processing'],
                      ['ready', 'Ready'],
                      ['failed', 'Failed'],
                    ] as Array<[Filter, string]>
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filter === value}
                      onClick={() => setParam('status', value === 'all' ? null : value)}
                      className={cn(
                        'pressable inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 text-[12px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none',
                        filter === value && 'bg-background text-foreground shadow-xs ring-1 ring-border',
                      )}
                    >
                      {label}
                      <span className="tabular text-[11px] text-muted-foreground">{counts[value]}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border">
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full min-w-[560px] border-collapse text-[13px]" data-testid="documents-table">
                    <caption className="sr-only">Documents in {client.name}</caption>
                    <thead>
                      <tr className="border-b bg-subtle text-left text-[12px] text-muted-foreground">
                        <SortableHeader label="Name" sortKey="name" active={sortKey} dir={sortDir} onSort={toggleSort} className="pl-3" />
                        <SortableHeader label="Status" sortKey="status" active={sortKey} dir={sortDir} onSort={toggleSort} className="w-[170px]" />
                        <SortableHeader label="Pages" sortKey="pages" active={sortKey} dir={sortDir} onSort={toggleSort} className="hidden w-[80px] sm:table-cell" align="right" />
                        <SortableHeader label="Added" sortKey="created" active={sortKey} dir={sortDir} onSort={toggleSort} className="hidden w-[130px] md:table-cell" />
                        <th className="w-[92px] pr-2" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {documents.isPending &&
                        Array.from({ length: 6 }).map((_, i) => (
                          <tr key={i} className="border-b last:border-0">
                            <td className="py-2.5 pl-3">
                              <Skeleton className="h-4 w-56" />
                            </td>
                            <td>
                              <Skeleton className="h-5 w-20 rounded-full" />
                            </td>
                            <td className="hidden sm:table-cell">
                              <Skeleton className="ml-auto h-4 w-6" />
                            </td>
                            <td className="hidden md:table-cell">
                              <Skeleton className="h-4 w-20" />
                            </td>
                            <td />
                          </tr>
                        ))}
                      {documents.isError && (
                        <tr>
                          <td colSpan={5}>
                            <ErrorState error={documents.error} title="Could not load documents" onRetry={() => void documents.refetch()} />
                          </td>
                        </tr>
                      )}
                      {documents.isSuccess && rows.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-6 py-12 text-center text-[13px] text-muted-foreground">
                            No documents match{query ? ` "${query}"` : ''}
                            {filter !== 'all' ? ` in ${filter}` : ''}.{' '}
                            <button
                              type="button"
                              className="cursor-pointer font-medium text-foreground underline-offset-4 hover:underline"
                              onClick={() => setParams(new URLSearchParams(), { replace: true })}
                            >
                              Clear filters
                            </button>
                          </td>
                        </tr>
                      )}
                      {rows.map((doc) => (
                        <tr
                          key={doc.id}
                          data-testid="document-row"
                          data-status={doc.status}
                          className="group cursor-pointer border-b transition-colors duration-100 last:border-0 hover:bg-subtle"
                          onClick={(event) => {
                            if ((event.target as HTMLElement).closest('a,button,[role="menuitem"]')) return
                            navigate(workspacePaths.document(ws, doc.id))
                          }}
                        >
                          <td className="max-w-0 py-2 pl-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <FileIcon filename={doc.filename} />
                              <div className="min-w-0">
                                <Link
                                  to={workspacePaths.document(ws, doc.id)}
                                  className="block truncate font-medium outline-none hover:underline focus-visible:underline"
                                  title={doc.filename}
                                >
                                  {doc.filename}
                                </Link>
                                {doc.status === 'failed' && doc.error && (
                                  <p className="truncate text-[12px] text-destructive" title={doc.error}>
                                    {doc.error}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2">
                            <StatusBadge doc={doc} />
                          </td>
                          <td className="tabular hidden py-2 pr-4 text-right text-muted-foreground sm:table-cell">
                            {doc.page_count ?? '—'}
                          </td>
                          <td className="hidden py-2 text-muted-foreground md:table-cell">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span>{formatRelative(doc.created_at)}</span>
                              </TooltipTrigger>
                              <TooltipContent>{formatDateTime(doc.created_at)}</TooltipContent>
                            </Tooltip>
                          </td>
                          <td className="py-2 pr-2">
                            <div className="flex items-center justify-end gap-1">
                              {doc.status === 'failed' && (
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => retryDocument(doc)}
                                  disabled={retry.isPending && retry.variables === doc.id}
                                  data-testid="retry-document"
                                >
                                  <RotateCw aria-hidden="true" />
                                  Retry
                                </Button>
                              )}
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${doc.filename}`}>
                                    <MoreHorizontal aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-52">
                                  <DropdownMenuItem asChild className="gap-2 text-[13px]">
                                    <Link to={workspacePaths.document(ws, doc.id)}>
                                      <ExternalLink className="size-4" aria-hidden="true" />
                                      Open
                                    </Link>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={doc.status !== 'ready'}
                                    className="gap-2 text-[13px]"
                                    onSelect={() => navigate(`${workspacePaths.ask(ws)}?document=${doc.id}`)}
                                  >
                                    <MessagesSquare className="size-4" aria-hidden="true" />
                                    Ask about this document
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    disabled={doc.status === 'queued' || doc.status === 'extracting'}
                                    className="gap-2 text-[13px]"
                                    onSelect={() => void exportJson(doc)}
                                  >
                                    <Download className="size-4" aria-hidden="true" />
                                    Export JSON
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {counts.processing > 0 && (
                <p className="text-[12px] text-muted-foreground">
                  Documents become searchable in Ask as soon as they are Ready. Ready documents stay searchable while others process.
                </p>
              )}
            </>
          )}
        </div>
      )}
      </div>

      {dragDepth > 0 && !accessDenied && (
        <div
          className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/50 bg-background/90"
          aria-hidden="true"
        >
          <div className="text-center">
            <UploadCloud className="mx-auto size-6 text-primary" />
            <p className="mt-2 text-sm font-medium">Drop to upload to {client.name}</p>
            <p className="text-[13px] text-muted-foreground">PDF, PNG or JPEG</p>
          </div>
        </div>
      )}
    </div>
  )
}

function SortableHeader({
  label,
  sortKey,
  active,
  dir,
  onSort,
  className,
  align = 'left',
}: {
  label: string
  sortKey: SortKey
  active: SortKey
  dir: 'asc' | 'desc'
  onSort: (key: SortKey) => void
  className?: string
  align?: 'left' | 'right'
}) {
  const isActive = active === sortKey
  const Icon = !isActive ? ChevronsUpDown : dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th
      scope="col"
      aria-sort={isActive ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('h-9 font-medium', align === 'right' && 'pr-3 text-right', className)}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          'inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 -mx-1 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none',
          isActive && 'text-foreground',
        )}
      >
        {label}
        <Icon className={cn('size-3', !isActive && 'opacity-50')} aria-hidden="true" />
      </button>
    </th>
  )
}
