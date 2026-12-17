import { ArrowUp, Files, Loader2 } from 'lucide-react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import type { DocumentRecord } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { pluralize } from '@/lib/format'
import { cn } from '@/lib/utils'

export const MAX_QUESTION_LENGTH = 600

export function Composer({
  value,
  onChange,
  onSubmit,
  pending,
  disabled,
  scope,
  onScopeChange,
  readyDocuments,
  processingCount,
  inputRef,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  pending: boolean
  disabled: boolean
  scope: string
  onScopeChange: (value: string) => void
  readyDocuments: DocumentRecord[]
  processingCount: number
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const canSend = !disabled && !pending && value.trim().length > 0

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (canSend) onSubmit()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (canSend) onSubmit()
    }
  }

  const nearLimit = value.length > MAX_QUESTION_LENGTH * 0.9

  return (
    <form onSubmit={handleSubmit} className="@container shrink-0 border-t bg-background px-3 pt-3 pb-3 sm:px-6" data-testid="composer">
      <div className="mx-auto w-full max-w-[760px]">
        <div
          className={cn(
            'rounded-lg border border-border-strong/70 bg-background shadow-xs transition-[border-color,box-shadow] duration-150 ease-snappy focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/15',
            disabled && 'bg-subtle',
          )}
        >
          <label htmlFor="question" className="sr-only">
            Question
          </label>
          <textarea
            id="question"
            ref={inputRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            maxLength={MAX_QUESTION_LENGTH}
            rows={1}
            placeholder={disabled ? 'Questions open once a document is ready' : 'Ask about these documents'}
            className="field-sizing-content block max-h-40 min-h-[44px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[14px] leading-6 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
            data-testid="question-input"
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            <Select value={scope} onValueChange={onScopeChange} disabled={disabled || readyDocuments.length === 0}>
              <SelectTrigger
                size="sm"
                className="h-7 max-w-[min(60%,320px)] min-w-0 gap-1.5 border-transparent bg-subtle px-2 text-[12px] shadow-none hover:bg-accent"
                aria-label="Documents to search"
                data-testid="scope-select"
              >
                <Files className="size-3.5" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start" className="max-w-[min(92vw,420px)]">
                <SelectItem value="all">All ready documents ({readyDocuments.length})</SelectItem>
                {readyDocuments.length > 0 && <SelectSeparator />}
                {readyDocuments.map((doc) => (
                  <SelectItem key={doc.id} value={doc.id}>
                    <span className="truncate">{doc.filename}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="ml-auto hidden items-center gap-1 text-[11px] whitespace-nowrap text-muted-foreground @lg:inline-flex">
              {nearLimit ? (
                <span className={cn('tabular', value.length >= MAX_QUESTION_LENGTH && 'text-destructive')}>
                  {value.length}/{MAX_QUESTION_LENGTH}
                </span>
              ) : (
                <>
                  <Kbd>Enter</Kbd> to ask
                  <span className="mx-1 text-border-strong" aria-hidden="true">
                    /
                  </span>
                  <Kbd>Shift Enter</Kbd> new line
                </>
              )}
            </span>
            <Button
              type="submit"
              size="icon-sm"
              disabled={!canSend}
              aria-label="Ask"
              className="ml-auto shrink-0 @lg:ml-0"
              data-testid="ask-submit"
            >
              {pending ? (
                <Loader2 className="animate-[spin_0.7s_linear_infinite]" aria-hidden="true" />
              ) : (
                <ArrowUp aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
        {processingCount > 0 && (
          <p className="mt-1.5 px-0.5 text-[12px] text-muted-foreground" data-testid="processing-note">
            {pluralize(processingCount, 'document')} still processing. {processingCount === 1 ? 'It becomes' : 'They become'}{' '}
            searchable once ready.
          </p>
        )}
      </div>
    </form>
  )
}
