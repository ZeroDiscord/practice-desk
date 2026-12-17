import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileUp, MessagesSquare, Search } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '@/api/adapter'
import { ApiError, isAbortError } from '@/api/http'
import { appendChatTurn, isProcessing, useChatHistory, useDocuments } from '@/api/queries'
import type { ChatTurn, WorkspaceRef } from '@/api/types'
import { WorkspaceHeader } from '@/app/shell/workspace-header'
import { useWorkspace, workspacePaths } from '@/app/workspace-context'
import { EmptyState, NoAccess } from '@/components/states'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useMediaQuery } from '@/hooks/use-media-query'
import { pluralize } from '@/lib/format'
import type { ActiveCitation } from './citations'
import { Composer } from './composer'
import { EvidenceEmpty, EvidencePanel } from './evidence-panel'
import { FailedTurn, PendingTurn, TurnView } from './turn-view'

const SUGGESTIONS = [
  'Who is the supplier on each invoice, and what is their GSTIN?',
  'What is the deadline to notify a claim for a delayed temperature-controlled shipment?',
  'What payment terms apply to these invoices?',
]

interface AskInput {
  ws: WorkspaceRef
  question: string
  document_id: string | null
}

export function AskPage() {
  const { ws, client } = useWorkspace()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const documents = useDocuments(ws)
  const history = useChatHistory(ws)
  // Evidence sits beside the conversation on wide screens and in a sheet below that.
  const isWide = useMediaQuery('(min-width: 1280px)')
  const isTabletUp = useMediaQuery('(min-width: 768px)')

  const docs = documents.data ?? []
  const readyDocuments = docs.filter((d) => d.status === 'ready')
  const processingCount = docs.filter((d) => isProcessing(d.status)).length
  const filenameOf = (id: string | null) => (id ? (docs.find((d) => d.id === id)?.filename ?? 'Removed document') : null)

  // Scope lives in the URL (?document=) so "Ask about this document" links work.
  const requested = params.get('document')
  const scope = requested && readyDocuments.some((d) => d.id === requested) ? requested : 'all'
  const setScope = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value === 'all') next.delete('document')
        else next.set('document', value)
        return next
      },
      { replace: true },
    )

  const [draft, setDraft] = useState('')
  const [active, setActive] = useState<ActiveCitation | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Leaving the workspace abandons an in-flight question; its answer must not land in another workspace.
  useEffect(() => () => abortRef.current?.abort(), [])

  const ask = useMutation({
    mutationFn: async (input: AskInput): Promise<ChatTurn> => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const response = await api.chat.ask(input.ws, { question: input.question, document_id: input.document_id }, controller.signal)
      const turn: ChatTurn = {
        id: `local-${crypto.randomUUID()}`,
        question: input.question,
        document_id: input.document_id,
        created_at: new Date().toISOString(),
        response,
      }
      appendChatTurn(queryClient, input.ws, turn)
      return turn
    },
  })

  const turns = history.data ?? []
  const canAsk = readyDocuments.length > 0

  const openCitation = (turnId: string, index: number) => {
    setActive({ turnId, index })
    if (!isWide) setSheetOpen(true)
  }

  const submit = (question: string, documentId: string | null) => {
    const trimmed = question.trim()
    if (!trimmed || ask.isPending || !canAsk) return
    setDraft('')
    ask.mutate(
      { ws, question: trimmed, document_id: documentId },
      {
        onSuccess: (turn) => {
          // Open the first piece of evidence straight away. On phones it waits for a tap so the answer stays readable.
          if (turn.response.kind !== 'not_found' && turn.response.citations.length > 0) {
            setActive({ turnId: turn.id, index: 0 })
            if (!isWide && isTabletUp) setSheetOpen(true)
          }
        },
      },
    )
  }

  const pendingInput = ask.isPending ? ask.variables : null
  const failedInput = ask.isError && !isAbortError(ask.error) ? ask.variables : null

  // Keep the newest exchange in view.
  const lastKey = `${turns.length}:${ask.status}`
  const firstScroll = useRef(true)
  useLayoutEffect(() => {
    if (!endRef.current || history.isPending) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    endRef.current.scrollIntoView({ block: 'end', behavior: firstScroll.current || reduced ? 'auto' : 'smooth' })
    firstScroll.current = false
  }, [lastKey, history.isPending])

  const activeTurn = active ? turns.find((t) => t.id === active.turnId) : undefined
  const activeIndex = activeTurn && active && active.index < activeTurn.response.citations.length ? active.index : null

  const accessDenied =
    (history.error instanceof ApiError && history.error.isAccessDenied) ||
    (documents.error instanceof ApiError && documents.error.isAccessDenied)
  if (accessDenied) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkspaceHeader crumbs={[{ label: 'Ask' }]} />
        <NoAccess />
      </div>
    )
  }

  const evidence =
    activeTurn && activeIndex !== null ? (
      <EvidencePanel
        ws={ws}
        turn={activeTurn}
        index={activeIndex}
        documents={docs}
        onNavigate={(index) => setActive({ turnId: activeTurn.id, index })}
        onClose={isWide ? undefined : () => setSheetOpen(false)}
      />
    ) : null

  const loading = documents.isPending || history.isPending
  const showIntro = !loading && turns.length === 0 && !pendingInput && !failedInput

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspaceHeader
        crumbs={[{ label: 'Ask' }]}
        actions={
          documents.data && (
            <span className="hidden text-[12px] text-muted-foreground sm:inline" data-testid="searchable-count">
              {readyDocuments.length} of {pluralize(docs.length, 'document')} searchable
            </span>
          )
        }
      />
      <div className="flex min-h-0 flex-1">
        <section aria-label="Questions and answers" className="flex min-w-0 flex-1 flex-col">
          <div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto" data-testid="conversation">
            <div className="mx-auto w-full max-w-[760px] px-4 sm:px-6">
              {history.isError && (
                <Alert className="mt-4">
                  <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    Earlier questions could not be loaded. You can still ask new ones.
                    <Button variant="outline" size="xs" onClick={() => void history.refetch()}>
                      Retry
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              {loading && (
                <div className="grid gap-3 py-8" role="status" aria-label="Loading conversation">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-5/6" />
                </div>
              )}

              {showIntro &&
                (canAsk ? (
                  <div className="py-12 sm:py-16" data-testid="ask-intro">
                    <div className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-background shadow-xs">
                      <MessagesSquare className="size-[18px] text-muted-foreground" aria-hidden="true" />
                    </div>
                    <h1 className="text-[16px] font-semibold tracking-[-0.01em]">Ask about {client.name}'s documents</h1>
                    <p className="mt-1 max-w-lg text-[13px] text-muted-foreground">
                      Answers cite the page and passage they rely on. When the documents do not support an answer, you
                      are told so instead of getting a guess.
                    </p>
                    <ul className="mt-5 grid gap-1.5" aria-label="Suggested questions">
                      {SUGGESTIONS.map((suggestion) => (
                        <li key={suggestion}>
                          <button
                            type="button"
                            onClick={() => submit(suggestion, scope === 'all' ? null : scope)}
                            className="pressable flex w-full cursor-pointer items-center gap-2.5 rounded-md border bg-background px-3 py-2 text-left text-[13px] transition-[background-color,border-color] duration-150 ease-snappy hover:border-border-strong hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none"
                          >
                            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            {suggestion}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <EmptyState
                    className="py-20"
                    icon={FileUp}
                    title={
                      docs.length === 0
                        ? 'No documents in this workspace yet'
                        : processingCount > 0
                          ? 'Documents are still processing'
                          : 'No searchable documents'
                    }
                    description={
                      docs.length === 0
                        ? 'Upload invoices, agreements or notices. Once they are processed you can ask questions with cited answers.'
                        : processingCount > 0
                          ? `${pluralize(processingCount, 'document')} ${processingCount === 1 ? 'is' : 'are'} being extracted and indexed. You can ask as soon as one is ready.`
                          : 'Every document in this workspace failed processing. Retry them from Documents.'
                    }
                    action={
                      <Button asChild variant="outline" size="sm">
                        <Link to={workspacePaths.documents(ws)}>Go to documents</Link>
                      </Button>
                    }
                  />
                ))}

              {!loading && (
                <div className="divide-y" data-testid="turns">
                  {turns.map((turn) => (
                    <TurnView
                      key={turn.id}
                      turn={turn}
                      scopeFilename={filenameOf(turn.document_id)}
                      active={active}
                      onOpen={openCitation}
                      onAskAll={turn.document_id ? () => submit(turn.question, null) : undefined}
                    />
                  ))}
                  {pendingInput && (
                    <PendingTurn
                      question={pendingInput.question}
                      scopeFilename={filenameOf(pendingInput.document_id)}
                      searchedCount={readyDocuments.length}
                    />
                  )}
                  {failedInput && (
                    <FailedTurn
                      question={failedInput.question}
                      scopeFilename={filenameOf(failedInput.document_id)}
                      message={ask.error instanceof Error ? ask.error.message : 'The request failed.'}
                      onRetry={() => submit(failedInput.question, failedInput.document_id)}
                      onEdit={() => {
                        setDraft(failedInput.question)
                        ask.reset()
                        inputRef.current?.focus()
                      }}
                    />
                  )}
                </div>
              )}
              <div ref={endRef} className="h-4" />
            </div>
          </div>
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={() => submit(draft, scope === 'all' ? null : scope)}
            pending={ask.isPending}
            disabled={!canAsk}
            scope={scope}
            onScopeChange={setScope}
            readyDocuments={readyDocuments}
            processingCount={processingCount}
            inputRef={inputRef}
          />
        </section>

        {isWide && (
          <aside
            aria-label="Evidence"
            className="flex w-[44%] max-w-[720px] min-w-[440px] shrink-0 flex-col border-l bg-background"
          >
            {evidence ?? <EvidenceEmpty />}
          </aside>
        )}
      </div>

      {!isWide && (
        <Sheet open={sheetOpen && !!evidence} onOpenChange={setSheetOpen}>
          <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 sm:max-w-[560px]">
            <SheetTitle className="sr-only">Evidence</SheetTitle>
            <SheetDescription className="sr-only">
              The cited page with the supporting passage highlighted, followed by the passage and its context.
            </SheetDescription>
            {evidence}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
