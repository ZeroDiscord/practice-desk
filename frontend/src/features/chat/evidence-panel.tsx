import { ChevronLeft, ChevronRight, ExternalLink, FileText, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { ChatTurn, DocumentRecord, WorkspaceRef } from '@/api/types'
import { workspacePaths } from '@/app/workspace-context'
import { Button } from '@/components/ui/button'
import { DocumentCanvas, type Highlight } from '@/features/viewer/document-canvas'
import { citationKey, markPassage, viewerSearch } from './citations'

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
  const [showContext, setShowContext] = useState(false)
  if (shownKey !== key) {
    setShownKey(key)
    setShowContext(false)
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
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Cited passage · page {citation.page}</span>
          {marked && (marked.before || marked.after) && (
            <button
              type="button"
              className="cursor-pointer text-primary hover:underline"
              aria-expanded={showContext}
              onClick={() => setShowContext(!showContext)}
            >
              {showContext ? 'Hide context' : 'Show context'}
            </button>
          )}
        </div>
        <blockquote key={key} className="mt-1.5 text-[13px] leading-5 break-words" data-testid="evidence-context">
          {marked ? (
            <>
              {showContext && marked.before}
              <mark className="rounded bg-evidence/15 text-foreground" data-testid="evidence-passage">{marked.match}</mark>
              {showContext && marked.after}
            </>
          ) : (
            <>
              <span data-testid="evidence-passage">{citation.passage || 'No passage available.'}</span>
              {citation.context && (
                <details className="mt-2 text-muted-foreground">
                  <summary className="cursor-pointer text-xs text-primary">Surrounding context</summary>
                  {citation.context}
                </details>
              )}
            </>
          )}
        </blockquote>
      </div>
    </div>
  )
}
