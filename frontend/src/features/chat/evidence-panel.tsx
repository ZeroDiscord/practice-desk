import { ChevronLeft, ChevronRight, ExternalLink, FileText, TextQuote, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { ChatTurn, DocumentRecord, WorkspaceRef } from '@/api/types'
import { workspacePaths } from '@/app/workspace-context'
import { Button } from '@/components/ui/button'
import { DocumentCanvas, type Highlight } from '@/features/viewer/document-canvas'
import { citationKey, markPassage, viewerSearch } from './citations'

export function EvidenceEmpty() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center" data-testid="evidence-empty">
      <div className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-background shadow-xs">
        <TextQuote className="size-[18px] text-muted-foreground" aria-hidden="true" />
      </div>
      <h2 className="text-sm font-medium">Evidence appears here</h2>
      <p className="mt-1 max-w-[280px] text-[13px] text-muted-foreground">
        Select a source under an answer to open the cited page with the supporting passage highlighted.
      </p>
    </div>
  )
}

/**
 * The cited page with its evidence highlighted, plus the passage and its
 * surrounding context. Steps through every source of the active answer.
 */
export function EvidencePanel({
  ws,
  turn,
  index,
  documents,
  onNavigate,
  onClose,
}: {
  ws: WorkspaceRef
  turn: ChatTurn
  index: number
  documents: DocumentRecord[]
  onNavigate: (index: number) => void
  onClose?: () => void
}) {
  const citations = turn.response.citations
  const citation = citations[index]
  const key = citationKey(turn.id, index)

  // The page follows the selected source, but the reader can still page around.
  const [page, setPage] = useState(citation.page)
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setPage(citation.page)
  }

  const known = documents.find((d) => d.id === citation.document_id)
  const doc = known ?? {
    id: citation.document_id,
    filename: citation.filename,
    content_type: null,
    page_count: null,
  }
  const highlight: Highlight = {
    id: key,
    page: citation.page,
    bbox: citation.bbox,
    anchor: citation.bbox ? null : citation.passage,
    tone: 'evidence',
  }
  const marked = citation.context ? markPassage(citation.context, citation.passage) : null

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="evidence-panel"
      data-document={citation.document_id}
      data-page={citation.page}
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b bg-background pr-2 pl-3">
        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium" title={citation.filename} data-testid="evidence-filename">
            {citation.filename}
          </p>
        </div>
        <span className="tabular hidden shrink-0 text-[12px] text-muted-foreground sm:inline" aria-live="polite">
          Source {index + 1} of {citations.length}
        </span>
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onNavigate(index - 1)}
            disabled={index === 0}
            aria-label="Previous source"
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onNavigate(index + 1)}
            disabled={index >= citations.length - 1}
            aria-label="Next source"
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <Link to={`${workspacePaths.document(ws, citation.document_id)}${viewerSearch(citation)}`} data-testid="open-in-viewer">
            <ExternalLink aria-hidden="true" />
            <span className="hidden sm:inline">Open</span>
            <span className="sr-only sm:hidden">Open in viewer</span>
          </Link>
        </Button>
        {onClose && (
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close evidence">
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <DocumentCanvas key={doc.id} ws={ws} doc={doc} page={page} onPageChange={setPage} highlight={highlight} compact />
      </div>

      <div className="scrollbar-thin max-h-[42%] shrink-0 overflow-y-auto border-t bg-background px-4 py-3">
        <p className="text-[12px] font-medium text-muted-foreground">Cited passage · page {citation.page}</p>
        <blockquote
          className="mt-1.5 border-l-2 border-evidence pl-3 text-[13px] leading-5 whitespace-pre-wrap"
          data-testid="evidence-passage"
        >
          {citation.passage || 'The backend returned no passage text for this source.'}
        </blockquote>
        {citation.context && (
          <>
            <p className="mt-3 text-[12px] font-medium text-muted-foreground">Surrounding context</p>
            <p
              className="mt-1.5 text-[12.5px] leading-5 whitespace-pre-wrap text-muted-foreground"
              data-testid="evidence-context"
            >
              {marked ? (
                <>
                  {marked.before}
                  <mark className="rounded-[3px] bg-evidence/15 px-0.5 text-foreground">{marked.match}</mark>
                  {marked.after}
                </>
              ) : (
                citation.context
              )}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
