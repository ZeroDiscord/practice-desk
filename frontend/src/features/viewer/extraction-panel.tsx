import { AlertTriangle, Check, CircleAlert, Copy, Download, Info, LocateFixed, PenLine, ScanText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { ExtractedField, Extraction, ExtractionWarning, InvoiceData, LineItem, SourceRef, TextRegion } from '@/api/types'
import { EmptyState } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { downloadBlob } from '@/lib/download'
import { formatAmount, formatQuantity } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface Selection {
  key: string
  source: SourceRef
  tone: 'evidence' | 'warning'
}

export type PanelTab = 'fields' | 'text' | 'warnings' | 'json'

function hasSource(source: SourceRef) {
  return source.page !== null && (source.bbox !== null || !!source.anchor)
}

function PageChip({ page }: { page: number | null }) {
  if (page === null) return null
  return (
    <span className="tabular shrink-0 rounded border bg-subtle px-1 text-[10.5px] leading-4 text-muted-foreground">p.{page}</span>
  )
}

/** A missing value is never rendered as zero. */
function Missing({ label = 'Not found' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground" data-missing="true">
      <span className="rounded border border-dashed border-border-strong px-1 text-[11px] leading-4">{label}</span>
    </span>
  )
}

function SourceRow({
  selected,
  source,
  onSelect,
  children,
  className,
  testId,
}: {
  selected: boolean
  source: SourceRef
  onSelect: () => void
  children: ReactNode
  className?: string
  testId?: string
}) {
  const locatable = hasSource(source)
  const content = (
    <button
      type="button"
      onClick={onSelect}
      disabled={!locatable}
      aria-pressed={selected}
      data-testid={testId}
      className={cn(
        'group/row relative flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors duration-100',
        locatable ? 'cursor-pointer hover:bg-accent' : 'cursor-default',
        selected && 'bg-info-soft ring-1 ring-primary/25 hover:bg-info-soft',
        'focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none',
        className,
      )}
    >
      {children}
      {locatable && (
        <LocateFixed
          className={cn(
            'mt-0.5 size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-100 group-hover/row:opacity-100',
            selected && 'text-primary opacity-100',
          )}
          aria-hidden="true"
        />
      )}
    </button>
  )
  if (locatable) return content
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div>{content}</div>
      </TooltipTrigger>
      <TooltipContent>No source location was reported for this value</TooltipContent>
    </Tooltip>
  )
}

function FieldValue({ field, kind, currency }: { field: ExtractedField; kind: 'text' | 'amount'; currency?: string | null }) {
  if (field.value === null || field.value === '') {
    return field.raw ? (
      <span className="text-muted-foreground italic" title="Printed value that could not be parsed">
        {field.raw}
      </span>
    ) : (
      <Missing />
    )
  }
  if (kind === 'amount' && typeof field.value === 'number') {
    return (
      <span className="tabular font-medium">
        {formatAmount(field.value)}
        {currency && <span className="ml-1 text-[11px] font-normal text-muted-foreground">{currency}</span>}
      </span>
    )
  }
  return <span className="font-medium break-words">{String(field.value)}</span>
}

type FieldKey = 'vendor' | 'invoice_number' | 'invoice_date' | 'currency' | 'subtotal' | 'tax_total' | 'handling' | 'total'

const FIELD_ROWS: Array<{ key: FieldKey; label: string; kind: 'text' | 'amount'; optional?: boolean }> = [
  { key: 'vendor', label: 'Vendor', kind: 'text' },
  { key: 'invoice_number', label: 'Invoice number', kind: 'text' },
  { key: 'invoice_date', label: 'Invoice date', kind: 'text' },
  { key: 'currency', label: 'Currency', kind: 'text' },
  { key: 'subtotal', label: 'Subtotal', kind: 'amount' },
  { key: 'tax_total', label: 'Tax', kind: 'amount' },
  // Only some invoices print handling or freight charges; the row appears when one was found.
  { key: 'handling', label: 'Handling', kind: 'amount', optional: true },
  { key: 'total', label: 'Total (as printed)', kind: 'amount' },
]

function isPresent(field: ExtractedField) {
  return field.value !== null || field.raw !== null || field.page !== null
}

function Cell({ value, raw, kind }: { value: number | null; raw?: string; kind: 'qty' | 'amount' }) {
  if (value === null) {
    return raw ? (
      <span className="text-muted-foreground italic" title="Printed value that could not be parsed">
        {raw}
      </span>
    ) : (
      <span className="text-muted-foreground" title="Not present on the document">
        —
      </span>
    )
  }
  return <span className="tabular">{kind === 'qty' ? formatQuantity(value) : formatAmount(value)}</span>
}

function Reconciliation({ invoice }: { invoice: InvoiceData }) {
  const amounts = invoice.line_items.map((item) => item.amount)
  const known = amounts.filter((a): a is number => a !== null)
  if (!invoice.line_items.length) return null
  const rowsSum = Math.round(known.reduce((sum, a) => sum + a, 0) * 100) / 100
  const missingAmounts = amounts.length - known.length
  const subtotal = invoice.subtotal.value
  const tax = invoice.tax_total.value
  const handling = invoice.handling.value
  const total = invoice.total.value
  const checks: Array<{ label: string; ok: boolean; detail: string }> = []
  if (subtotal !== null) {
    const diff = Math.round((subtotal - rowsSum) * 100) / 100
    checks.push({
      label: 'Rows vs subtotal',
      ok: Math.abs(diff) < 0.01,
      detail:
        Math.abs(diff) < 0.01
          ? 'Rows add up to the subtotal'
          : `Rows sum to ${formatAmount(rowsSum)}; subtotal shows ${formatAmount(subtotal)} (difference ${formatAmount(Math.abs(diff))})`,
    })
  }
  if (total !== null) {
    const expected = Math.round(((subtotal ?? rowsSum) + (tax ?? 0) + (handling ?? 0)) * 100) / 100
    const diff = Math.round((total - expected) * 100) / 100
    const parts = [subtotal !== null ? 'Subtotal' : 'Rows', 'tax', ...(handling !== null ? ['handling'] : [])]
    checks.push({
      label: `${parts.join(' + ')} vs total`,
      ok: Math.abs(diff) < 0.01,
      detail:
        Math.abs(diff) < 0.01
          ? 'The printed total reconciles'
          : `Expected ${formatAmount(expected)}; the document shows ${formatAmount(total)} (difference ${formatAmount(Math.abs(diff))})`,
    })
  }
  return (
    <div className="mt-3 grid gap-1.5 rounded-md border bg-subtle p-3 text-[12px]" data-testid="reconciliation">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">Sum of extracted rows</span>
        <span className="tabular font-medium">{formatAmount(rowsSum)}</span>
      </div>
      {missingAmounts > 0 && (
        <p className="text-muted-foreground">{missingAmounts} row(s) have no amount and are excluded, not counted as zero.</p>
      )}
      {(invoice.reported.row_sum !== null || invoice.reported.difference !== null) && (
        <p className="text-muted-foreground" data-testid="reported-reconciliation">
          Backend check: {invoice.reported.row_sum !== null && <>rows sum to {formatAmount(invoice.reported.row_sum)}</>}
          {invoice.reported.row_sum !== null && invoice.reported.difference !== null && '; '}
          {invoice.reported.difference !== null && (
            <>printed total minus rows and charges is {formatAmount(invoice.reported.difference)}</>
          )}
        </p>
      )}
      {checks.map((check) => (
        <div key={check.label} className="flex items-start gap-2" data-reconciled={check.ok}>
          {check.ok ? (
            <Check className="mt-px size-3.5 shrink-0 text-success" aria-label="Reconciles" />
          ) : (
            <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" aria-label="Mismatch" />
          )}
          <span className={cn(!check.ok && 'text-[oklch(0.45_0.11_60)]')}>
            <span className="font-medium">{check.label}:</span> {check.detail}
            {!check.ok && '. Shown as printed, not corrected.'}
          </span>
        </div>
      ))}
    </div>
  )
}

function FieldsTab({
  extraction,
  selection,
  onSelect,
}: {
  extraction: Extraction
  selection: Selection | null
  onSelect: (selection: Selection) => void
}) {
  const invoice = extraction.invoice
  if (!invoice) {
    return (
      <EmptyState
        icon={ScanText}
        title="No invoice fields for this document"
        description={
          extraction.document_type
            ? `Detected as ${extraction.document_type.replace(/_/g, ' ')}. Use the Text tab for the full page-by-page transcription.`
            : 'Use the Text tab for the page-by-page transcription.'
        }
      />
    )
  }
  const currency = typeof invoice.currency.value === 'string' ? invoice.currency.value : null
  // Certificates and registers carry identifiers but no invoice values: show only what was found.
  const hasInvoiceData = FIELD_ROWS.some(({ key }) => isPresent(invoice[key])) || invoice.line_items.length > 0
  return (
    <div className="grid gap-5 p-3">
      {hasInvoiceData && (
        <section aria-labelledby="fields-heading">
          <div className="mb-1 flex items-center justify-between px-2.5">
            <h3 id="fields-heading" className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {extraction.document_type?.replace(/_/g, ' ') ?? 'Invoice'}
            </h3>
          </div>
          <div className="grid">
            {FIELD_ROWS.filter(({ key, optional }) => !optional || isPresent(invoice[key])).map(({ key, label, kind }) => {
              const field: ExtractedField = invoice[key]
              const selectionKey = `field:${key}`
              return (
                <SourceRow
                  key={key}
                  selected={selection?.key === selectionKey}
                  source={field}
                  onSelect={() => onSelect({ key: selectionKey, source: field, tone: 'evidence' })}
                  testId={`field-${key}`}
                >
                  <span className="w-[118px] shrink-0 text-muted-foreground">{label}</span>
                  <span className="flex min-w-0 flex-1 items-start justify-between gap-2">
                    <FieldValue field={field} kind={kind} currency={kind === 'amount' ? currency : null} />
                    <PageChip page={field.page} />
                  </span>
                </SourceRow>
              )
            })}
          </div>
        </section>
      )}

      {invoice.extra_fields.length > 0 && (
        <section aria-labelledby="parties-heading">
          <h3
            id="parties-heading"
            className="mb-1 px-2.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {hasInvoiceData ? 'Parties and identifiers' : (extraction.document_type?.replace(/_/g, ' ') ?? 'Identified fields')}
          </h3>
          <div className="grid">
            {invoice.extra_fields.map(({ key, label, field }) => {
              const selectionKey = `field:${key}`
              return (
                <SourceRow
                  key={key}
                  selected={selection?.key === selectionKey}
                  source={field}
                  onSelect={() => onSelect({ key: selectionKey, source: field, tone: 'evidence' })}
                  testId={`field-${key}`}
                >
                  <span className="w-[118px] shrink-0 text-muted-foreground">{label}</span>
                  <span className="flex min-w-0 flex-1 items-start justify-between gap-2">
                    <FieldValue field={field} kind="text" />
                    <PageChip page={field.page} />
                  </span>
                </SourceRow>
              )
            })}
          </div>
        </section>
      )}

      {hasInvoiceData && (
        <section aria-labelledby="items-heading">
          <div className="mb-1.5 flex items-center justify-between px-2.5">
            <h3 id="items-heading" className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Line items ({invoice.line_items.length})
            </h3>
          </div>
          {invoice.line_items.length === 0 ? (
            <p className="px-2.5 text-[13px] text-muted-foreground">No line items were extracted.</p>
          ) : (
            <div className="overflow-hidden rounded-md border">
              <table className="w-full table-fixed text-[12px]" data-testid="line-items">
                <thead>
                  <tr className="border-b bg-subtle text-left text-[11px] text-muted-foreground">
                    <th className="w-7 py-1.5 pl-2 font-medium">#</th>
                    <th className="py-1.5 font-medium">Description</th>
                    <th className="w-12 py-1.5 text-right font-medium">Qty</th>
                    <th className="w-[76px] py-1.5 text-right font-medium">Unit</th>
                    <th className="w-[84px] py-1.5 pr-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.line_items.map((item: LineItem) => {
                    const key = `row:${item.index}`
                    const selected = selection?.key === key
                    const locatable = hasSource(item)
                    return (
                      <tr
                        key={item.index}
                        tabIndex={locatable ? 0 : undefined}
                        aria-selected={selected}
                        onClick={() => locatable && onSelect({ key, source: item, tone: 'evidence' })}
                        onKeyDown={(event) => {
                          if (locatable && (event.key === 'Enter' || event.key === ' ')) {
                            event.preventDefault()
                            onSelect({ key, source: item, tone: 'evidence' })
                          }
                        }}
                        className={cn(
                          'border-b align-top transition-colors duration-100 last:border-0 focus-visible:bg-accent focus-visible:outline-none',
                          locatable && 'cursor-pointer hover:bg-accent',
                          selected && 'bg-info-soft hover:bg-info-soft',
                        )}
                      >
                        <td className="tabular py-1.5 pl-2 text-muted-foreground">{item.index + 1}</td>
                        <td className="py-1.5 pr-2 break-words">
                          {item.description ?? <Missing />}
                          {item.page !== null && <span className="sr-only">, page {item.page}</span>}
                        </td>
                        <td className="py-1.5 text-right">
                          <Cell value={item.quantity} raw={item.raw.quantity} kind="qty" />
                        </td>
                        <td className="py-1.5 text-right">
                          <Cell value={item.unit_price} raw={item.raw.unit_price} kind="amount" />
                        </td>
                        <td className="py-1.5 pr-2 text-right">
                          <Cell value={item.amount} raw={item.raw.amount} kind="amount" />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Reconciliation invoice={invoice} />
        </section>
      )}
    </div>
  )
}

const REGION_STYLE: Record<string, { label: string; className: string; icon: typeof PenLine | null }> = {
  handwriting: { label: 'Handwritten', className: 'italic text-[oklch(0.35_0.09_263)]', icon: PenLine },
  illegible: {
    label: 'Obscured · excluded from fields and search',
    className: 'hatched rounded px-1 text-[oklch(0.42_0.1_60)]',
    icon: CircleAlert,
  },
  ambiguous: {
    label: 'Ambiguous · flagged for review',
    className: 'hatched rounded px-1 text-[oklch(0.42_0.1_60)]',
    icon: CircleAlert,
  },
}

const LOW_CONFIDENCE = 0.7

const METHOD_LABEL: Record<string, string> = { native: 'Text layer', ocr: 'OCR', mixed: 'Text layer + OCR' }

/** How an OCR line was produced: engine, preprocessing and any recovery pass. */
function OcrNote({ region }: { region: TextRegion }) {
  const ocr = region.ocr
  // Obscured lines already state their confidence in the region label.
  const low = region.kind !== 'illegible' && region.confidence !== null && region.confidence < LOW_CONFIDENCE
  if (!ocr?.recovery_attempts && !ocr?.original_text && !low) return null
  return (
    <span className="mt-1 block text-[11px] leading-4 text-muted-foreground not-italic" data-testid="ocr-note">
      {low && (
        <span className="mr-1.5 inline-flex items-center rounded bg-warning-soft px-1 text-[oklch(0.45_0.11_60)]">
          Low confidence {Math.round((region.confidence ?? 0) * 100)}%
        </span>
      )}
      {ocr && ocr.recovery_attempts > 0 && (
        <>
          Recovered after {ocr.recovery_attempts} {ocr.recovery_attempts === 1 ? 'retry' : 'retries'}
          {ocr.preprocessing.length > 0 && <> ({ocr.preprocessing.join(', ')})</>}.{' '}
        </>
      )}
      {ocr?.original_text && ocr.original_text !== region.text && (
        <>
          First read as <span className="font-mono text-foreground/80">“{ocr.original_text}”</span>.
        </>
      )}
    </span>
  )
}

function TextTab({
  extraction,
  currentPage,
  selection,
  onSelect,
}: {
  extraction: Extraction
  currentPage: number
  selection: Selection | null
  onSelect: (selection: Selection) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)

  // Follow the viewer: scroll the transcription to the page being shown.
  useEffect(() => {
    const target = containerRef.current?.querySelector<HTMLElement>(`[data-page-section="${currentPage}"]`)
    target?.scrollIntoView({ block: 'start', behavior: 'auto' })
  }, [currentPage])

  if (!extraction.pages.length) {
    return (
      <EmptyState
        icon={ScanText}
        title="No transcription"
        description="The extraction returned no page text for this document."
      />
    )
  }
  return (
    <div ref={containerRef} className="grid gap-4 p-3" data-testid="transcription">
      {extraction.pages.map((page) => (
        <section
          key={page.page}
          data-page-section={page.page}
          aria-label={`Page ${page.page} transcription`}
          className="scroll-mt-2"
        >
          <h3
            className={cn(
              'sticky top-0 z-10 mb-1 flex items-center gap-2 bg-background/95 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur-sm',
              page.page === currentPage && 'text-foreground',
            )}
          >
            Page {page.page}
            {page.page === currentPage && <span className="size-1.5 rounded-full bg-primary" aria-label="(shown in viewer)" />}
            {page.method && (
              <span
                className="ml-auto rounded border px-1 text-[10px] font-medium tracking-normal normal-case"
                data-testid="page-method"
              >
                {METHOD_LABEL[page.method]}
              </span>
            )}
          </h3>
          {page.regions.length ? (
            <div className="grid">
              {page.regions.map((region: TextRegion) => {
                const style = REGION_STYLE[region.kind]
                const key = `region:${region.id}`
                const source: SourceRef = {
                  page: page.page,
                  bbox: region.bbox,
                  anchor: region.bbox ? null : (region.anchor ?? region.text),
                }
                const Icon = style?.icon
                return (
                  <SourceRow
                    key={region.id}
                    selected={selection?.key === key}
                    source={source}
                    onSelect={() => onSelect({ key, source, tone: style ? 'warning' : 'evidence' })}
                    className="py-1"
                  >
                    <span className="min-w-0 flex-1">
                      {style && Icon && (
                        <span className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-muted-foreground not-italic">
                          <Icon className="size-3" aria-hidden="true" />
                          {style.label}
                          {region.confidence !== null && (
                            <span className="tabular">· {Math.round(region.confidence * 100)}%</span>
                          )}
                        </span>
                      )}
                      <span
                        className={cn(
                          'block font-mono text-[12px] leading-5 break-words whitespace-pre-wrap',
                          region.kind === 'heading' && 'font-sans text-[13px] font-semibold',
                          style?.className,
                        )}
                      >
                        {region.text || <Missing label="Empty" />}
                      </span>
                      <OcrNote region={region} />
                    </span>
                  </SourceRow>
                )
              })}
            </div>
          ) : page.text ? (
            <p className="px-2.5 font-mono text-[12px] leading-5 whitespace-pre-wrap">{page.text}</p>
          ) : (
            <p className="px-2.5 text-[13px] text-muted-foreground">No text was recognised on this page.</p>
          )}
        </section>
      ))}
    </div>
  )
}

const SEVERITY = {
  error: { icon: CircleAlert, className: 'text-destructive' },
  warning: { icon: null, className: 'text-warning' },
  info: { icon: Info, className: 'text-primary' },
}

function WarningsTab({
  warnings,
  selection,
  onSelect,
}: {
  warnings: ExtractionWarning[]
  selection: Selection | null
  onSelect: (selection: Selection) => void
}) {
  if (!warnings.length) {
    return <EmptyState icon={Check} title="No warnings" description="The extraction did not flag anything for review." />
  }
  const order = { error: 0, warning: 1, info: 2 }
  return (
    <div className="grid gap-1 p-3" data-testid="warnings">
      {[...warnings]
        .sort((a, b) => order[a.severity] - order[b.severity])
        .map((warning) => {
          const { icon: Icon, className } = SEVERITY[warning.severity]
          const key = `warning:${warning.id}`
          return (
            <SourceRow
              key={warning.id}
              selected={selection?.key === key}
              source={warning}
              onSelect={() => onSelect({ key, source: warning, tone: 'warning' })}
            >
              {Icon ? (
                <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-label={warning.severity} />
              ) : (
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" role="img" aria-label="Warning" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-5">{warning.message}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <PageChip page={warning.page} />
                  {warning.code && (
                    <code className="rounded bg-muted px-1 font-mono text-[10.5px] leading-4 text-muted-foreground">
                      {warning.code}
                    </code>
                  )}
                  {warning.anchor && !warning.crop && (
                    <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={warning.anchor}>
                      {warning.anchor}
                    </span>
                  )}
                </span>
                {warning.crop && (
                  <span className="mt-2 block">
                    <img
                      src={warning.crop}
                      alt={`Crop of the flagged region${warning.anchor ? `, read by OCR as ${warning.anchor}` : ''}`}
                      className="max-h-20 max-w-full rounded border bg-background object-contain"
                      data-testid="warning-crop"
                    />
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      Check the original before accepting the OCR text.
                    </span>
                  </span>
                )}
              </span>
            </SourceRow>
          )
        })}
    </div>
  )
}

function JsonTab({ extraction, filename }: { extraction: Extraction; filename: string }) {
  const json = useMemo(() => JSON.stringify(extraction.raw, null, 2), [extraction.raw])
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <p className="text-[12px] text-muted-foreground">Extraction response as returned by the API</p>
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="xs"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(json)
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              } catch {
                toast.error('Copy failed. Use Download instead.')
              }
            }}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              downloadBlob(new Blob([json], { type: 'application/json' }), `${filename.replace(/\.[^.]+$/, '')}.extraction.json`)
            }
          >
            <Download aria-hidden="true" />
            Download
          </Button>
        </div>
      </div>
      <pre
        className="min-h-0 flex-1 overflow-auto bg-subtle p-3 font-mono text-[11.5px] leading-[1.55] scrollbar-thin"
        data-testid="json-view"
      >
        {json}
      </pre>
    </div>
  )
}

export function ExtractionPanel({
  extraction,
  filename,
  currentPage,
  selection,
  onSelect,
  tab,
  onTabChange,
}: {
  extraction: Extraction
  filename: string
  currentPage: number
  selection: Selection | null
  onSelect: (selection: Selection) => void
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
}) {
  const reviewCount = extraction.warnings.filter((w) => w.severity !== 'info').length
  return (
    <Tabs value={tab} onValueChange={(value) => onTabChange(value as PanelTab)} className="flex min-h-0 flex-1 flex-col gap-0">
      <div className="shrink-0 border-b px-3">
        <TabsList variant="line" className="h-10 gap-3 p-0">
          <TabsTrigger value="fields" className="flex-none px-0.5 text-[13px]">
            Fields
          </TabsTrigger>
          <TabsTrigger value="text" className="flex-none px-0.5 text-[13px]">
            Text
          </TabsTrigger>
          <TabsTrigger value="warnings" className="flex-none gap-1.5 px-0.5 text-[13px]" data-testid="warnings-tab">
            Warnings
            {extraction.warnings.length > 0 && (
              <span
                className={cn(
                  'tabular rounded-full px-1.5 text-[11px] leading-4',
                  reviewCount ? 'bg-warning-soft text-[oklch(0.45_0.11_60)]' : 'bg-muted text-muted-foreground',
                )}
              >
                {extraction.warnings.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="json" className="flex-none px-0.5 text-[13px]">
            JSON
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="fields" className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <FieldsTab extraction={extraction} selection={selection} onSelect={onSelect} />
      </TabsContent>
      <TabsContent value="text" className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <TextTab extraction={extraction} currentPage={currentPage} selection={selection} onSelect={onSelect} />
      </TabsContent>
      <TabsContent value="warnings" className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <WarningsTab warnings={extraction.warnings} selection={selection} onSelect={onSelect} />
      </TabsContent>
      <TabsContent value="json" className="flex min-h-0 flex-1 flex-col">
        <JsonTab extraction={extraction} filename={filename} />
      </TabsContent>
    </Tabs>
  )
}
