import { Check, Copy, FileText, Files, Loader2, RotateCw } from 'lucide-react'
import { useState } from 'react'
import type { ChatTurn, Citation } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatRelative, pluralize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { groupByDocument, splitSourcedAnswer, type ActiveCitation, type SourcedLine } from './citations'

type OpenCitation = (turnId: string, index: number) => void

function ScopeLabel({ filename }: { filename: string | null }) {
  return filename ? (
    <span className="inline-flex min-w-0 items-center gap-1" data-testid="turn-scope">
      <FileText className="size-3 shrink-0" aria-hidden="true" />
      <span className="max-w-[260px] truncate" title={filename}>
        {filename}
      </span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1" data-testid="turn-scope">
      <Files className="size-3 shrink-0" aria-hidden="true" />
      All ready documents
    </span>
  )
}

function Question({ text }: { text: string }) {
  return (
    <h2 className="text-[17px] leading-snug font-semibold tracking-tight break-words whitespace-pre-wrap text-foreground">
      {text}
    </h2>
  )
}

function CitationNumber({ n, active }: { n: number; active?: boolean }) {
  return (
    <span
      className={cn(
        'tabular inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-muted text-[10px] font-semibold text-muted-foreground',
        active && 'bg-primary text-primary-foreground',
      )}
      aria-hidden="true"
    >
      {n}
    </span>
  )
}

function SourceChips({
  turnId,
  citations,
  active,
  onOpen,
}: {
  turnId: string
  citations: Citation[]
  active: ActiveCitation | null
  onOpen: OpenCitation
}) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Sources">
      {citations.map((citation, index) => {
        const isActive = active?.turnId === turnId && active.index === index
        return (
          <li key={`${citation.document_id}-${citation.page}-${index}`} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(turnId, index)}
              aria-pressed={isActive}
              aria-label={`Source ${index + 1}: ${citation.filename}, page ${citation.page}`}
              data-testid="citation"
              data-document={citation.document_id}
              data-page={citation.page}
              className={cn(
                'pressable inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-md border bg-background px-1.5 pr-2 text-[12px] transition-[background-color,border-color] duration-150 ease-snappy hover:border-border-strong hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none',
                isActive && 'border-primary/40 bg-info-soft hover:border-primary/50 hover:bg-info-soft',
              )}
            >
              <CitationNumber n={index + 1} active={isActive} />
              <span className="max-w-[200px] truncate">{citation.filename}</span>
              <span className="shrink-0 text-muted-foreground">p. {citation.page}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Keep page links visible when the reader collapses the side-by-side comparison. */
function ConflictSources({
  turnId,
  citations,
  active,
  onOpen,
}: {
  turnId: string
  citations: Citation[]
  active: ActiveCitation | null
  onOpen: OpenCitation
}) {
  const groups = groupByDocument(citations)
  const [compare, setCompare] = useState(false)
  return (
    <div data-testid="conflict-sources">
      <button
        type="button"
        className="mb-2 cursor-pointer text-xs font-medium text-primary hover:underline"
        aria-expanded={compare}
        onClick={() => setCompare(!compare)}
      >
        {compare ? 'Hide passages' : 'Compare passages'}
      </button>
      <div className={cn('grid gap-2', compare && '@lg:grid-cols-2')}>
        {groups.map((group) => (
          <section
            key={group.documentId}
            className={cn('min-w-0 rounded-xl border bg-background/80 p-2.5', !compare && 'flex flex-wrap items-center gap-1.5')}
          >
            <h3 className="min-w-0 flex-1 basis-40 truncate px-1 text-[12px] font-medium" title={group.filename}>
              {group.filename}
            </h3>
            {group.items.map(({ citation, index }) => {
              const isActive = active?.turnId === turnId && active.index === index
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => onOpen(turnId, index)}
                  aria-label={`Source ${index + 1}: ${citation.filename}, page ${citation.page}`}
                  aria-pressed={isActive}
                  data-testid="citation"
                  data-document={citation.document_id}
                  data-page={citation.page}
                  className={cn(
                    'cursor-pointer rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent',
                    compare && 'mt-1.5 block w-full',
                    isActive && 'bg-info-soft text-primary hover:bg-info-soft',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <CitationNumber n={index + 1} active={isActive} />
                    Page {citation.page}
                  </span>
                  {compare && <span className="mt-1 block leading-5 break-words text-foreground">{citation.passage}</span>}
                </button>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}

function AnswerText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  // Only shorten at a sentence boundary. Never cut through a numeric clause or amount.
  const lead = text.length > 260 ? text.match(/^.{65,}?[.!?](?=\s|$)/s)?.[0] : null
  const collapsible = lead && text.length - lead.length > 60
  return (
    <>
      <p className="text-[14px] leading-6 break-words whitespace-pre-wrap" data-testid="answer-text">
        {collapsible && !expanded ? lead : text}
      </p>
      {collapsible && (
        <button
          type="button"
          aria-expanded={expanded}
          className="mt-1 cursor-pointer py-1 text-[13px] font-medium text-primary hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}

/** An extractive answer with one line per source: each statement keeps its document and opens its citation. */
function SourcedAnswer({
  turnId,
  lines,
  active,
  onOpen,
}: {
  turnId: string
  lines: SourcedLine[]
  active: ActiveCitation | null
  onOpen: OpenCitation
}) {
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? lines : lines.slice(0, 2)
  return (
    <ol className="grid gap-2" data-testid="answer-text" data-layout="sourced">
      {visible.map((line, i) => {
        const index = line.index
        const isActive = index !== null && active?.turnId === turnId && active.index === index
        const label = (
          <>
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
              {index !== null && <CitationNumber n={index + 1} active={isActive} />}
              <span className="min-w-0 truncate" title={line.filename}>
                {line.filename}
              </span>
              <span className="shrink-0">p. {line.page}</span>
            </span>
            <span className="mt-0.5 block text-[14px] leading-6 break-words text-foreground">{line.text}</span>
          </>
        )
        return (
          <li key={i} className="min-w-0">
            {index === null ? (
              <div className="border-l-2 border-border py-0.5 pl-3">{label}</div>
            ) : (
              <button
                type="button"
                onClick={() => onOpen(turnId, index)}
                aria-pressed={isActive}
                aria-label={`${line.text} (source ${index + 1}: ${line.filename}, page ${line.page})`}
                className={cn(
                  'block w-full cursor-pointer rounded-r-md border-l-2 border-border py-0.5 pr-2 pl-3 text-left transition-[background-color,border-color] duration-150 ease-snappy hover:border-border-strong hover:bg-accent/40 focus-visible:bg-accent/50 focus-visible:outline-none',
                  isActive && 'border-primary bg-info-soft/60 hover:border-primary hover:bg-info-soft/60',
                )}
              >
                {label}
              </button>
            )}
          </li>
        )
      })}
      {lines.length > 2 && (
        <li>
          <button
            type="button"
            aria-expanded={expanded}
            className="cursor-pointer py-1 text-[13px] font-medium text-primary hover:underline"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show less' : 'Show more (' + (lines.length - 2) + ')'}
          </button>
        </li>
      )}
    </ol>
  )
}

function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={copied ? 'Copied' : 'Copy answer'}
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1400)
            })
          }}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? 'Copied' : 'Copy answer'}</TooltipContent>
    </Tooltip>
  )
}

export function TurnView({
  turn,
  scopeFilename,
  active,
  onOpen,
  onAskAll,
}: {
  turn: ChatTurn
  /** Filename when the question was limited to one document. */
  scopeFilename: string | null
  active: ActiveCitation | null
  onOpen: OpenCitation
  /** Re-ask across every ready document; offered when a single-document search found nothing. */
  onAskAll?: () => void
}) {
  const { response } = turn
  const documentCount = new Set(response.citations.map((c) => c.document_id)).size
  const sourced = response.kind === 'not_found' ? null : splitSourcedAnswer(response.answer, response.citations)
  // Each line already names and opens its source; repeat the list only for citations the lines do not cover.
  const coveredBySourced =
    sourced !== null &&
    response.citations.every((_, i) => sourced.some((line) => line.index === i))

  return (
    <article className="@container py-6" data-testid="chat-turn" data-kind={response.kind} aria-label={turn.question}>
      <Question text={turn.question} />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
        <ScopeLabel filename={scopeFilename} />
        {turn.created_at && (
          <>
            <span aria-hidden="true">·</span>
            <time dateTime={turn.created_at}>{formatRelative(turn.created_at)}</time>
          </>
        )}
        {response.cache_hit && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                className="inline-flex h-[18px] items-center rounded-[4px] border px-1.5 text-[11px] font-medium text-muted-foreground"
                data-testid="cache-hit"
              >
                Cached
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px]">
              Reused from an identical earlier question
              {response.index_version !== null ? ` on index version ${response.index_version}` : ''}. It is recomputed
              when new documents are indexed.
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="mt-3.5">
        {response.kind === 'not_found' ? (
          <div className="rounded-md border border-dashed bg-subtle px-3.5 py-3" data-testid="answer-not-found">
            <p className="text-[13px]">{response.answer || 'Not enough evidence to answer.'}</p>
            {scopeFilename && onAskAll && (
              <Button variant="outline" size="xs" className="mt-2.5" onClick={onAskAll}>
                <Files aria-hidden="true" />
                Search all documents
              </Button>
            )}
            {response.citations.length > 0 && (
              <div className="mt-3 border-t pt-3">
                <p className="mb-1.5 text-[12px] text-muted-foreground">Closest passages (not conclusive)</p>
                <SourceChips turnId={turn.id} citations={response.citations} active={active} onOpen={onOpen} />
              </div>
            )}
          </div>
        ) : (
          <>
            {response.kind === 'conflict' && (
              <p className="mb-2 flex items-center gap-2 text-[13px] font-medium" data-testid="answer-conflict">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                Sources differ
                <span className="font-normal text-muted-foreground">· {pluralize(documentCount, 'document')}</span>
              </p>
            )}
            {sourced ? (
              <SourcedAnswer turnId={turn.id} lines={sourced} active={active} onOpen={onOpen} />
            ) : (
              <AnswerText text={response.answer} />
            )}
            {response.citations.length > 0 && !coveredBySourced && (
              <div className="mt-4">
                {response.kind === 'conflict' ? (
                  <ConflictSources turnId={turn.id} citations={response.citations} active={active} onOpen={onOpen} />
                ) : (
                  <SourceChips turnId={turn.id} citations={response.citations} active={active} onOpen={onOpen} />
                )}
              </div>
            )}
          </>
        )}
      </div>
      {response.kind !== 'not_found' && response.answer && (
        <div className="mt-2 -ml-1 flex items-center">
          <CopyAnswer text={response.answer} />
        </div>
      )}
    </article>
  )
}

export function PendingTurn({
  question,
  scopeFilename,
  searchedCount,
}: {
  question: string
  scopeFilename: string | null
  searchedCount: number
}) {
  return (
    <article className="py-6" aria-busy="true" data-testid="chat-pending">
      <Question text={question} />
      <div className="mt-1.5 text-[12px] text-muted-foreground">
        <ScopeLabel filename={scopeFilename} />
      </div>
      <p className="mt-3.5 flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
        <Loader2 className="size-3.5 animate-[spin_0.7s_linear_infinite]" aria-hidden="true" />
        {scopeFilename ? 'Searching the document' : `Searching ${pluralize(searchedCount, 'ready document')}`}
      </p>
      <div className="mt-3 grid gap-2" aria-hidden="true">
        <Skeleton className="h-3.5 w-[94%]" />
        <Skeleton className="h-3.5 w-[86%]" />
        <Skeleton className="h-3.5 w-[58%]" />
      </div>
    </article>
  )
}

export function FailedTurn({
  question,
  scopeFilename,
  message,
  onRetry,
  onEdit,
}: {
  question: string
  scopeFilename: string | null
  message: string
  onRetry: () => void
  onEdit: () => void
}) {
  return (
    <article className="py-6" data-testid="chat-failed">
      <Question text={question} />
      <div className="mt-1.5 text-[12px] text-muted-foreground">
        <ScopeLabel filename={scopeFilename} />
      </div>
      <div role="alert" className="mt-3.5 rounded-md border border-destructive/25 bg-danger-soft px-3.5 py-3">
        <p className="text-[13px] font-medium text-destructive">The question was not answered</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{message}</p>
        <div className="mt-2.5 flex gap-1.5">
          <Button size="xs" variant="outline" onClick={onRetry}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
          <Button size="xs" variant="ghost" onClick={onEdit}>
            Edit question
          </Button>
        </div>
      </div>
    </article>
  )
}
