import {
  ChevronLeft,
  ChevronRight,
  Download,
  LocateFixed,
  Maximize2,
  Minus,
  Plus,
  SearchX,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useDocumentFile } from '@/api/queries'
import type { BBox, DocumentRecord, WorkspaceRef } from '@/api/types'
import { ErrorState } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { downloadBlob } from '@/lib/download'
import { closePdf, findAnchorBoxes, openPdf, pageTextItems, type PDFDocumentProxy, type PDFPageProxy } from '@/lib/pdf'
import { cn } from '@/lib/utils'

export interface Highlight {
  id: string
  page: number
  bbox: BBox | null
  anchor: string | null
  tone: 'evidence' | 'warning'
}

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3]
const MAX_FIT_WIDTH = 860

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/* ------------------------------------------------------------------ */
/* PDF loading and page rendering                                       */
/* ------------------------------------------------------------------ */

function usePdf(blob: Blob | undefined, enabled: boolean) {
  const [state, setState] = useState<{ blob: Blob | null; pdf: PDFDocumentProxy | null; error: string | null }>({
    blob: null,
    pdf: null,
    error: null,
  })
  useEffect(() => {
    if (!blob || !enabled) return
    let cancelled = false
    let loaded: PDFDocumentProxy | null = null
    blob
      .arrayBuffer()
      .then((buffer) => openPdf(buffer))
      .then((pdf) => {
        if (cancelled) {
          void closePdf(pdf)
          return
        }
        loaded = pdf
        setState({ blob, pdf, error: null })
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ blob, pdf: null, error: error instanceof Error ? error.message : 'Unreadable PDF' })
      })
    return () => {
      cancelled = true
      if (loaded) void closePdf(loaded)
    }
  }, [blob, enabled])
  // Ignore results that belong to a previous blob.
  return state.blob === blob ? state : { blob: null, pdf: null, error: null }
}

function usePdfPage(pdf: PDFDocumentProxy | null, pageNumber: number) {
  const [state, setState] = useState<{ key: string; page: PDFPageProxy | null }>({ key: '', page: null })
  const key = `${pageNumber}`
  useEffect(() => {
    if (!pdf) return
    let cancelled = false
    pdf
      .getPage(Math.min(Math.max(1, pageNumber), pdf.numPages))
      .then((page) => !cancelled && setState({ key: `${pageNumber}`, page }))
      .catch(() => !cancelled && setState({ key: `${pageNumber}`, page: null }))
    return () => {
      cancelled = true
    }
  }, [pdf, pageNumber])
  return state.key === key ? state.page : null
}

function PdfPageCanvas({ page, width }: { page: PDFPageProxy; width: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const base = page.getViewport({ scale: 1 })
  const scale = width / base.width
  const height = base.height * scale

  useEffect(() => {
    const visible = canvasRef.current
    if (!visible) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    const viewport = page.getViewport({ scale: scale * dpr })
    // Render off-screen, then swap: no blank flash while zooming.
    const offscreen = document.createElement('canvas')
    offscreen.width = Math.floor(viewport.width)
    offscreen.height = Math.floor(viewport.height)
    const task = page.render({ canvas: offscreen, viewport })
    task.promise
      .then(() => {
        visible.width = offscreen.width
        visible.height = offscreen.height
        visible.getContext('2d')?.drawImage(offscreen, 0, 0)
      })
      .catch(() => {
        /* cancelled or failed: keep the previous frame */
      })
    return () => task.cancel()
  }, [page, scale])

  return <canvas ref={canvasRef} className="block bg-white" style={{ width, height }} aria-hidden="true" />
}

/* ------------------------------------------------------------------ */
/* Image documents                                                      */
/* ------------------------------------------------------------------ */

function useObjectUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    if (!blob) return
    const next = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URLs must be created and revoked in one effect
    setUrl({ blob, url: next })
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url && url.blob === blob ? url.url : null
}

/* ------------------------------------------------------------------ */
/* Canvas                                                               */
/* ------------------------------------------------------------------ */

export function DocumentCanvas({
  ws,
  doc,
  page,
  onPageChange,
  highlight,
  compact = false,
  className,
}: {
  ws: WorkspaceRef
  doc: Pick<DocumentRecord, 'id' | 'filename' | 'content_type' | 'page_count'>
  page: number
  onPageChange: (page: number) => void
  highlight: Highlight | null
  compact?: boolean
  className?: string
}) {
  const file = useDocumentFile(ws, doc.id)
  const isImage = file.data
    ? file.data.contentType.startsWith('image/')
    : (doc.content_type?.startsWith('image/') ?? /\.(png|jpe?g)$/i.test(doc.filename))
  const pdfState = usePdf(file.data?.blob, !!file.data && !isImage)
  const pdf = pdfState.pdf
  const pageCount = isImage ? 1 : (pdf?.numPages ?? doc.page_count ?? 1)
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const pdfPage = usePdfPage(pdf, currentPage)
  const imageUrl = useObjectUrl(isImage ? file.data?.blob : undefined)
  const [imageSize, setImageSize] = useState<{ w: number; h: number } | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pageInput, setPageInput] = useState(String(currentPage))
  const [anchorBoxes, setAnchorBoxes] = useState<{ id: string; boxes: BBox[] } | null>(null)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Keep the page field in sync when navigation happens elsewhere.
  const [syncedPage, setSyncedPage] = useState(currentPage)
  if (syncedPage !== currentPage) {
    setSyncedPage(currentPage)
    setPageInput(String(currentPage))
  }

  const fitWidth = Math.max(240, Math.min(containerWidth - (compact ? 24 : 48), MAX_FIT_WIDTH))
  const width = Math.round(fitWidth * zoom)

  // Resolve text-anchor highlights against the PDF text layer.
  const needsAnchor = !!highlight && !highlight.bbox && !!highlight.anchor && highlight.page === currentPage && !!pdfPage
  useEffect(() => {
    if (!needsAnchor || !pdfPage || !highlight?.anchor) return
    let cancelled = false
    pageTextItems(pdfPage)
      .then((items) => {
        if (!cancelled) setAnchorBoxes({ id: highlight.id, boxes: findAnchorBoxes(items, highlight.anchor ?? '') })
      })
      .catch(() => !cancelled && setAnchorBoxes({ id: highlight.id, boxes: [] }))
    return () => {
      cancelled = true
    }
  }, [needsAnchor, pdfPage, highlight?.anchor, highlight?.id])

  const boxes: BBox[] =
    highlight && highlight.page === currentPage
      ? highlight.bbox
        ? [highlight.bbox]
        : anchorBoxes?.id === highlight.id
          ? anchorBoxes.boxes
          : []
      : []
  const anchorMissed = !!highlight && highlight.page === currentPage && !highlight.bbox && anchorBoxes?.id === highlight.id && anchorBoxes.boxes.length === 0
  const rendered = isImage ? !!imageUrl && !!imageSize : !!pdfPage

  // Bring the evidence into view once the page is drawn.
  useEffect(() => {
    if (!rendered || !boxes.length) return
    const frame = requestAnimationFrame(() =>
      highlightRef.current?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [rendered, highlight?.id, currentPage, boxes.length, width])

  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(1, next), pageCount)
      if (clamped !== currentPage) onPageChange(clamped)
      setPageInput(String(clamped))
    },
    [currentPage, onPageChange, pageCount],
  )

  const zoomBy = (direction: 1 | -1) => {
    const index = ZOOM_STEPS.findIndex((step) => step >= zoom - 0.001)
    const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (index === -1 ? 3 : index) + direction))]
    setZoom(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).tagName === 'INPUT') return
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault()
      goTo(currentPage + 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault()
      goTo(currentPage - 1)
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      zoomBy(1)
    } else if (event.key === '-') {
      event.preventDefault()
      zoomBy(-1)
    } else if (event.key === '0') {
      event.preventDefault()
      setZoom(1)
    }
  }

  const pageAspect = pdfPage ? pdfPage.getViewport({ scale: 1 }).height / pdfPage.getViewport({ scale: 1 }).width : 1.414
  const placeholderHeight = Math.round(width * (imageSize ? imageSize.h / imageSize.w : pageAspect))

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col bg-canvas', className)}>
      <div
        className={cn(
          'flex shrink-0 items-center gap-1 border-b bg-background px-2',
          compact ? 'h-10' : 'h-11',
        )}
        role="toolbar"
        aria-label="Page controls"
      >
        <Button variant="ghost" size="icon-sm" onClick={() => goTo(currentPage - 1)} disabled={currentPage <= 1} aria-label="Previous page">
          <ChevronLeft aria-hidden="true" />
        </Button>
        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <label htmlFor={`page-${doc.id}`} className="sr-only">
            Page number
          </label>
          <input
            id={`page-${doc.id}`}
            value={pageInput}
            inputMode="numeric"
            onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ''))}
            onBlur={() => goTo(Number(pageInput) || currentPage)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') goTo(Number(pageInput) || currentPage)
            }}
            className="tabular h-7 w-10 rounded-md border bg-background text-center text-[12px] text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20"
            data-testid="page-input"
          />
          <span className="tabular whitespace-nowrap" data-testid="page-count">
            of {pageCount}
          </span>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={() => goTo(currentPage + 1)} disabled={currentPage >= pageCount} aria-label="Next page">
          <ChevronRight aria-hidden="true" />
        </Button>

        <div className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

        <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(-1)} disabled={zoom <= ZOOM_STEPS[0]} aria-label="Zoom out">
          <Minus aria-hidden="true" />
        </Button>
        <span className="tabular w-11 text-center text-[12px] text-muted-foreground" aria-live="polite" data-testid="zoom-level">
          {Math.round(zoom * 100)}%
        </span>
        <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(1)} disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} aria-label="Zoom in">
          <Plus aria-hidden="true" />
        </Button>
        {!compact && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={() => setZoom(1)} aria-label="Fit to width" disabled={zoom === 1}>
                <Maximize2 aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Fit to width (0)</TooltipContent>
          </Tooltip>
        )}

        <div className="ml-auto flex items-center gap-1">
          {highlight && highlight.page !== currentPage && (
            <Button variant="ghost" size="xs" onClick={() => goTo(highlight.page)} className="text-primary">
              <LocateFixed aria-hidden="true" />
              Evidence on p. {highlight.page}
            </Button>
          )}
          {anchorMissed && (
            <span className="hidden items-center gap-1 text-[12px] text-muted-foreground sm:inline-flex">
              <SearchX className="size-3.5" aria-hidden="true" />
              Passage not located on page
            </span>
          )}
          {file.data && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Download original"
                  onClick={() => file.data && downloadBlob(file.data.blob, doc.filename)}
                >
                  <Download aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Download original</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        role="region"
        aria-label={`${doc.filename}, page ${currentPage} of ${pageCount}. Use arrow keys to change page and plus or minus to zoom.`}
        className="min-h-0 flex-1 overflow-auto outline-none scrollbar-thin focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset"
        data-testid="document-viewer"
        data-page={currentPage}
      >
        {file.isError ? (
          <ErrorState error={file.error} title="Could not load the original file" onRetry={() => void file.refetch()} />
        ) : pdfState.error ? (
          <ErrorState
            error={new Error('This PDF could not be rendered in the browser. It may be damaged. Download the original to inspect it.')}
            title="Preview unavailable"
          />
        ) : (
          <div className={cn('flex min-w-fit justify-center', compact ? 'p-3' : 'p-6')}>
            <div
              className="relative shrink-0 overflow-hidden rounded-[2px] bg-white shadow-[0_1px_3px_oklch(0_0_0/0.08),0_0_0_1px_oklch(0_0_0/0.05)]"
              style={{ width, height: rendered ? undefined : placeholderHeight }}
              data-testid="page-surface"
            >
              {!rendered && <Skeleton className="absolute inset-0 rounded-none" />}
              {isImage && imageUrl && (
                <img
                  src={imageUrl}
                  alt={`Original image of ${doc.filename}`}
                  className="block h-auto select-none"
                  style={{ width }}
                  draggable={false}
                  onLoad={(event) => setImageSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
                />
              )}
              {!isImage && pdfPage && <PdfPageCanvas page={pdfPage} width={width} />}
              {rendered &&
                boxes.map((box, index) => (
                  <div
                    key={`${highlight?.id}-${index}`}
                    ref={index === 0 ? highlightRef : undefined}
                    data-testid="evidence-highlight"
                    className={cn(
                      'evidence-box pointer-events-none absolute rounded-[3px]',
                      highlight?.tone === 'warning'
                        ? 'bg-warning/15 ring-2 ring-warning/80'
                        : 'bg-evidence/12 ring-2 ring-evidence/85',
                    )}
                    style={{
                      left: `${box[0] * 100}%`,
                      top: `${box[1] * 100}%`,
                      width: `${(box[2] - box[0]) * 100}%`,
                      height: `${(box[3] - box[1]) * 100}%`,
                    }}
                  />
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
