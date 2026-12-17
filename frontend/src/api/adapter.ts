/**
 * The single typed adapter between the UI and the Practice Desk API.
 *
 * Contract: http://localhost:8000/api/v1, bearer auth, snake_case JSON,
 * UUID ids, ISO-8601 dates. Where the contract does not pin a response
 * shape, the assumption is isolated in a `to*` normalizer below and
 * documented in docs/integration-notes.md. UI code never reads raw payloads.
 */
import {
  ApiError,
  postFormWithProgress,
  requestBlob,
  requestJson,
  type BlobResponse,
  type UploadProgress,
} from './http'
import type {
  AnswerKind,
  AuthSession,
  BBox,
  ChatAnswer,
  ChatTurn,
  Citation,
  Client,
  DocumentJob,
  DocumentRecord,
  DocumentStatus,
  ExtractedField,
  Extraction,
  ExtractionWarning,
  Firm,
  FirmMember,
  InvoiceData,
  LineItem,
  OcrDetail,
  PageTranscription,
  Role,
  SourceRef,
  TextRegion,
  UploadOutcome,
  UploadResult,
  User,
  WarningSeverity,
  WorkspaceRef,
} from './types'

/* ------------------------------------------------------------------ */
/* Small, defensive readers                                            */
/* ------------------------------------------------------------------ */

type Json = Record<string, unknown>

function rec(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

function isRecord(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const cleaned = value.replace(/[,\s]/g, '').replace(/^[^\d.-]+/, '')
    if (!cleaned || !/^-?\d*\.?\d+$/.test(cleaned)) return null
    const parsed = Number(cleaned)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function bool(value: unknown): boolean {
  return value === true || value === 'true'
}

function first(source: Json, ...keys: string[]): unknown {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key]
  }
  return undefined
}

/** Lists may arrive bare or wrapped as {items|results|data|<name>}. */
function list(value: unknown, ...wrapperKeys: string[]): unknown[] {
  if (Array.isArray(value)) return value
  const record = rec(value)
  for (const key of [...wrapperKeys, 'items', 'results', 'data']) {
    if (Array.isArray(record[key])) return record[key] as unknown[]
  }
  return []
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

/** Confidence may be reported as 0..1 or as a percentage (OCR engines use 0..100). */
function toConfidence(value: unknown): number | null {
  const n = num(value)
  if (n === null || n < 0) return null
  return clamp01(n > 1 ? n / 100 : n)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => str(v)).filter((v): v is string => !!v) : []
}

/** Accepts [x0,y0,x1,y1] or {x0,y0,x1,y1}; rejects non-normalized boxes. */
export function toBBox(value: unknown): BBox | null {
  let values: unknown[] | null = null
  if (Array.isArray(value) && value.length === 4) values = value
  else if (isRecord(value)) values = [value.x0, value.y0, value.x1, value.y1]
  if (!values) return null
  const numbers = values.map((v) => num(v))
  if (numbers.some((n) => n === null)) return null
  const [x0, y0, x1, y1] = numbers as number[]
  if ([x0, y0, x1, y1].some((n) => n < -0.01 || n > 1.01)) return null
  const box: BBox = [clamp01(Math.min(x0, x1)), clamp01(Math.min(y0, y1)), clamp01(Math.max(x0, x1)), clamp01(Math.max(y0, y1))]
  if (box[2] - box[0] <= 0 || box[3] - box[1] <= 0) return null
  return box
}

function toPage(value: unknown): number | null {
  const page = num(value)
  return page !== null && page >= 1 ? Math.round(page) : null
}

function toSource(source: Json): SourceRef {
  const nested = rec(first(source, 'source', 'provenance', 'location'))
  return {
    page: toPage(first(source, 'page', 'page_number') ?? first(nested, 'page', 'page_number')),
    bbox: toBBox(first(source, 'bbox', 'bounding_box') ?? first(nested, 'bbox', 'bounding_box')),
    anchor: str(first(source, 'anchor', 'text_anchor', 'source_text') ?? first(nested, 'anchor', 'text_anchor', 'text')),
  }
}

const ROLES: Role[] = ['owner', 'admin', 'accountant', 'client']

function toRole(value: unknown): Role {
  const role = str(value)?.toLowerCase()
  if (role === 'member' || role === 'staff') return 'accountant'
  if (role === 'client_user' || role === 'viewer') return 'client'
  return ROLES.includes(role as Role) ? (role as Role) : 'accountant'
}

/* ------------------------------------------------------------------ */
/* Normalizers (assumptions documented in docs/integration-notes.md)   */
/* ------------------------------------------------------------------ */

export function toUser(value: unknown): User {
  const r = rec(value)
  return {
    id: str(first(r, 'id', 'user_id')) ?? '',
    email: str(r.email) ?? '',
    full_name: str(first(r, 'full_name', 'name', 'display_name')),
  }
}

export function toAuthSession(value: unknown): AuthSession {
  const r = rec(value)
  const token = str(first(r, 'access_token', 'token'))
  if (!token) throw new ApiError(500, 'The sign-in response did not include an access token.', value)
  return { access_token: token, user: isRecord(r.user) ? toUser(r.user) : null }
}

export function toFirm(value: unknown): Firm {
  const r = rec(value)
  const membership = rec(r.membership)
  return {
    id: str(first(r, 'id', 'firm_id')) ?? '',
    name: str(r.name) ?? 'Untitled practice',
    role: toRole(first(r, 'role', 'my_role', 'member_role') ?? membership.role),
    created_at: str(r.created_at),
  }
}

export function toMember(value: unknown): FirmMember {
  const r = rec(value)
  const user = rec(r.user)
  return {
    user_id: str(first(r, 'user_id', 'id') ?? user.id) ?? '',
    email: str(r.email ?? user.email) ?? '',
    full_name: str(first(r, 'full_name', 'name') ?? first(user, 'full_name', 'name')),
    role: toRole(r.role),
    client_ids: Array.isArray(r.client_ids) ? strings(r.client_ids) : null,
  }
}

export function toClient(value: unknown): Client {
  const r = rec(value)
  const members = first(r, 'member_ids', 'members', 'assigned_user_ids')
  let memberIds: string[] | null = null
  if (Array.isArray(members)) {
    memberIds = members
      .map((m) => (typeof m === 'string' ? m : str(first(rec(m), 'user_id', 'id'))))
      .filter((id): id is string => !!id)
  }
  return {
    id: str(first(r, 'id', 'client_id')) ?? '',
    name: str(r.name) ?? 'Untitled client',
    created_at: str(r.created_at),
    member_ids: memberIds,
    document_count: num(r.document_count),
  }
}

const STATUS_ALIASES: Record<string, DocumentStatus> = {
  queued: 'queued',
  pending: 'queued',
  uploaded: 'queued',
  extracting: 'extracting',
  processing: 'extracting',
  ocr: 'extracting',
  indexing: 'indexing',
  embedding: 'indexing',
  ready: 'ready',
  completed: 'ready',
  done: 'ready',
  indexed: 'ready',
  failed: 'failed',
  error: 'failed',
}

export function toDocument(value: unknown): DocumentRecord {
  const r = rec(value)
  const rawStatus = str(r.status)?.toLowerCase() ?? 'queued'
  return {
    id: str(first(r, 'id', 'document_id')) ?? '',
    filename: str(first(r, 'filename', 'name', 'original_filename')) ?? 'Untitled document',
    status: STATUS_ALIASES[rawStatus] ?? 'queued',
    page_count: num(r.page_count),
    failure_stage: str(r.failure_stage),
    error: str(first(r, 'error', 'error_message')),
    created_at: str(first(r, 'created_at', 'uploaded_at')) ?? new Date(0).toISOString(),
    content_type: str(first(r, 'content_type', 'mime_type')),
    size_bytes: num(first(r, 'size_bytes', 'size')),
  }
}

/** Upload response: {documents:[...]} | [...] | {accepted, rejected}. */
export function toUploadResult(value: unknown): UploadResult {
  const r = rec(value)
  const items = list(value, 'documents', 'accepted', 'uploaded')
  const accepted: UploadOutcome[] = items.map((item) => {
    const ir = rec(item)
    const doc = isRecord(ir.document) ? ir.document : ir
    const duplicateOf = str(first(ir, 'duplicate_of', 'existing_document_id'))
    return {
      document: toDocument(doc),
      duplicate: bool(first(ir, 'duplicate', 'is_duplicate', 'deduplicated')) || !!duplicateOf,
      duplicate_of: duplicateOf,
    }
  })
  const rejectedRaw = first(r, 'rejected', 'errors', 'failed')
  const rejected = Array.isArray(rejectedRaw)
    ? rejectedRaw.map((item) => {
        const ir = rec(item)
        return {
          filename: str(first(ir, 'filename', 'name')) ?? 'File',
          reason: str(first(ir, 'reason', 'error', 'detail', 'message')) ?? 'Rejected by the server.',
        }
      })
    : []
  return { accepted, rejected }
}

function toField<T extends string | number>(value: unknown, kind: 'string' | 'number'): ExtractedField<T> {
  const empty: ExtractedField<T> = { value: null, raw: null, confidence: null, page: null, bbox: null, anchor: null }
  if (value === undefined || value === null) return empty
  if (!isRecord(value)) {
    const parsed = kind === 'number' ? num(value) : str(value)
    return { ...empty, value: (parsed as T | null) ?? null, raw: str(value) }
  }
  const rawValue = first(value, 'value', 'normalized', 'text')
  const parsed = kind === 'number' ? num(rawValue) : str(rawValue)
  return {
    value: (parsed as T | null) ?? null,
    raw: str(first(value, 'raw', 'raw_text', 'text')) ?? str(rawValue),
    confidence: toConfidence(value.confidence),
    ...toSource(value),
  }
}

/**
 * Attaches the location from a separate `sources` map ({field: {page, bbox,
 * anchor}}) when the field value itself carries none.
 */
function withSource<T extends string | number>(field: ExtractedField<T>, source: unknown): ExtractedField<T> {
  if (!isRecord(source) || field.page !== null) return field
  const located = toSource(source)
  return { ...field, page: located.page, bbox: field.bbox ?? located.bbox, anchor: field.anchor ?? located.anchor }
}

const EXTRA_FIELD_LABELS: Record<string, string> = {
  buyer: 'Buyer',
  supplier_gstin: 'Supplier GSTIN',
  manufacturer: 'Manufacturer',
  registrant: 'Registrant',
  registrant_gstin: 'Registrant GSTIN',
  original_invoice: 'Original invoice',
  po_number: 'PO number',
  due_date: 'Due date',
}

/** Keys consumed by the standard invoice rows or by structure, never shown as extra fields. */
const STANDARD_INVOICE_KEYS = new Set([
  'vendor', 'vendor_name', 'seller', 'supplier',
  'invoice_number', 'number', 'invoice_no',
  'invoice_date', 'date', 'issue_date',
  'currency',
  'subtotal', 'sub_total', 'taxable_value',
  'tax_total', 'tax', 'total_tax',
  'handling', 'freight', 'shipping',
  'total', 'grand_total', 'total_amount', 'reported_total',
  'line_items', 'items', 'rows', 'sources', 'fields', 'row_sum', 'difference', 'document_type',
])

function labelFor(key: string) {
  return EXTRA_FIELD_LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

function cell(row: Json, ...keys: string[]): unknown {
  const v = first(row, ...keys)
  return isRecord(v) ? first(v, 'value', 'text') : v
}

function toLineItem(value: unknown, index: number): LineItem {
  const r = rec(value)
  const descriptionCell = first(r, 'description', 'item', 'name')
  const source = toSource(r)
  const fallbackSource = isRecord(descriptionCell) ? toSource(descriptionCell) : null
  const raw: LineItem['raw'] = {}
  const quantityCell = cell(r, 'quantity', 'qty')
  const unitPriceCell = cell(r, 'unit_price', 'rate', 'price')
  const amountCell = cell(r, 'amount', 'line_total', 'total')
  const quantity = num(quantityCell)
  const unitPrice = num(unitPriceCell)
  const amount = num(amountCell)
  if (quantity === null && str(quantityCell)) raw.quantity = str(quantityCell) ?? undefined
  if (unitPrice === null && str(unitPriceCell)) raw.unit_price = str(unitPriceCell) ?? undefined
  if (amount === null && str(amountCell)) raw.amount = str(amountCell) ?? undefined
  return {
    index,
    description: str(cell(r, 'description', 'item', 'name')),
    quantity,
    unit_price: unitPrice,
    amount,
    raw,
    page: source.page ?? fallbackSource?.page ?? null,
    bbox: source.bbox ?? fallbackSource?.bbox ?? null,
    anchor: source.anchor ?? fallbackSource?.anchor ?? null,
  }
}

function toInvoice(value: unknown, lineItemsFallback: unknown): InvoiceData | null {
  if (!isRecord(value)) return null
  // Values may sit at the top level, inside `fields` as {value, page, bbox, anchor},
  // or at the top level with locations in a parallel `sources` map.
  const fields = isRecord(value.fields) ? { ...value, ...value.fields } : value
  const sources = rec(value.sources)
  const pick = <T extends string | number>(kind: 'string' | 'number', ...keys: string[]): ExtractedField<T> => {
    const key = keys.find((k) => fields[k] !== undefined && fields[k] !== null)
    const field = toField<T>(key ? fields[key] : undefined, kind)
    return key ? withSource(field, sources[key]) : field
  }
  const items = list(first(fields, 'line_items', 'items', 'rows') ?? lineItemsFallback)
  const extraKeys = [...new Set([...Object.keys(EXTRA_FIELD_LABELS), ...Object.keys(rec(value.fields))])].filter(
    (key) => !STANDARD_INVOICE_KEYS.has(key),
  )
  const extra_fields = extraKeys
    .map((key) => ({ key, label: labelFor(key), field: pick<string>('string', key) }))
    .filter(({ field }) => field.value !== null || field.raw !== null)

  const invoice: InvoiceData = {
    vendor: pick('string', 'vendor', 'vendor_name', 'seller', 'supplier'),
    invoice_number: pick('string', 'invoice_number', 'number', 'invoice_no'),
    invoice_date: pick('string', 'invoice_date', 'date', 'issue_date'),
    currency: pick('string', 'currency'),
    subtotal: pick('number', 'subtotal', 'sub_total', 'taxable_value'),
    tax_total: pick('number', 'tax_total', 'tax', 'total_tax'),
    handling: pick('number', 'handling', 'freight', 'shipping'),
    total: pick('number', 'total', 'grand_total', 'total_amount', 'reported_total'),
    line_items: items.map(toLineItem),
    extra_fields,
    reported: { row_sum: num(value.row_sum), difference: num(value.difference) },
  }
  // Agreements, notices and registers come back with an empty invoice object.
  const standard = [invoice.vendor, invoice.invoice_number, invoice.invoice_date, invoice.subtotal, invoice.tax_total, invoice.total]
  const empty = standard.every((f) => f.value === null && f.raw === null) && !items.length && !extra_fields.length
  return empty ? null : invoice
}

function toOcrDetail(r: Json): OcrDetail | null {
  const engine = str(r.engine)
  const preprocessing = strings(r.preprocessing)
  const attempts = num(r.recovery_attempts) ?? 0
  const original = str(first(r, 'original_ocr', 'original_text'))
  if (!engine && !preprocessing.length && !attempts && !original) return null
  return { engine, preprocessing, recovery_attempts: attempts, original_text: original }
}

function toRegion(value: unknown, page: number, index: number): TextRegion {
  const r = rec(value)
  const explicitKind = str(first(r, 'kind', 'type', 'category'))?.toLowerCase()
  // Obscured lines are kept in the transcription but excluded from structured output and search.
  const kind = bool(first(r, 'obscured', 'illegible')) ? 'illegible' : (explicitKind ?? 'text')
  const cells = Array.isArray(r.cells) ? strings(r.cells) : null
  return {
    id: str(r.id) ?? `p${page}-r${index}`,
    text: str(first(r, 'text', 'content')) ?? '',
    bbox: toBBox(first(r, 'bbox', 'bounding_box')),
    kind: kind as TextRegion['kind'],
    confidence: toConfidence(r.confidence),
    anchor: str(r.anchor),
    cells: cells && cells.length > 1 ? cells : null,
    ocr: toOcrDetail(r),
  }
}

function toPageTranscription(value: unknown, index: number): PageTranscription {
  const r = rec(value)
  const page = toPage(first(r, 'page', 'page_number')) ?? index + 1
  const regions = list(first(r, 'regions', 'blocks', 'lines')).map((region, i) => toRegion(region, page, i))
  const text = str(first(r, 'text', 'transcription', 'content')) ?? regions.map((region) => region.text).join('\n')
  const method = str(r.method)?.toLowerCase()
  return {
    page,
    text,
    regions,
    method: method === 'native' || method === 'ocr' || method === 'mixed' ? method : null,
  }
}

const SEVERITIES: WarningSeverity[] = ['info', 'warning', 'error']

function toWarning(value: unknown, index: number): ExtractionWarning {
  if (typeof value === 'string') {
    return { id: `w${index}`, code: null, message: value, severity: 'warning', page: null, bbox: null, anchor: null, crop: null }
  }
  const r = rec(value)
  const severity = str(first(r, 'severity', 'level'))?.toLowerCase()
  const crop = str(first(r, 'crop', 'image'))
  return {
    id: str(r.id) ?? `w${index}`,
    code: str(first(r, 'code', 'type', 'kind')),
    message: str(first(r, 'message', 'detail', 'text')) ?? 'Review required.',
    severity: SEVERITIES.includes(severity as WarningSeverity) ? (severity as WarningSeverity) : 'warning',
    // Only inline raster images are rendered; anything else is ignored.
    crop: crop && /^data:image\/(png|jpe?g|webp);base64,/i.test(crop) ? crop : null,
    ...toSource(r),
  }
}

export function toJob(value: unknown): DocumentJob {
  const r = rec(value)
  return {
    attempts: num(r.attempts),
    stage: str(r.stage),
    last_error: str(first(r, 'last_error', 'error')),
    available_at: str(first(r, 'available', 'available_at', 'next_attempt_at')),
    until: str(r.until),
  }
}

export function toExtraction(value: unknown, documentId: string): Extraction {
  const r = rec(value)
  const pages = list(first(r, 'pages', 'transcription')).map(toPageTranscription).sort((a, b) => a.page - b.page)
  const invoiceSource = first(r, 'invoice', 'structured', 'fields', 'data')
  return {
    document_id: str(r.document_id) ?? documentId,
    document_type: str(first(r, 'document_type', 'type')),
    pages,
    invoice: toInvoice(invoiceSource, r.line_items),
    warnings: list(first(r, 'warnings', 'flags', 'review_flags')).map(toWarning),
    raw: value,
  }
}

function toCitation(value: unknown): Citation {
  const r = rec(value)
  return {
    document_id: str(r.document_id) ?? '',
    filename: str(r.filename) ?? 'Document',
    page: toPage(first(r, 'page', 'page_number')) ?? 1,
    passage: str(first(r, 'passage', 'text', 'snippet')) ?? '',
    context: str(first(r, 'context', 'surrounding_context', 'section')),
    bbox: toBBox(r.bbox),
  }
}

const NOT_FOUND_PATTERN =
  /not found in the indexed documents|insufficient evidence|no (supporting )?evidence|could not (be )?(found|determined)|cannot be determined|do(es)? not (establish|state|mention|specify)/i
/**
 * Contrast or precedence wording. The API's extractive answers mark it with
 * passages such as "This specific rule overrides ..." or "It does not change
 * ... the deadline".
 */
const CONFLICT_PATTERN =
  /conflict|differ|inconsistent|contradict|amend|supersed|overrid|prevail|whereas|however|does not (change|alter|amend|replace)/i

/** The contract has no answer-type field; the kind is derived conservatively. */
export function classifyAnswer(answer: string, citations: Citation[]): AnswerKind {
  if (citations.length === 0) return 'not_found'
  if (NOT_FOUND_PATTERN.test(answer)) return 'not_found'
  const documents = new Set(citations.map((c) => c.document_id))
  if (documents.size > 1 && CONFLICT_PATTERN.test(answer)) return 'conflict'
  return 'answered'
}

export function toChatAnswer(value: unknown): ChatAnswer {
  const r = rec(value)
  const citations = list(r.citations).map(toCitation)
  const answer = str(r.answer) ?? ''
  return {
    answer,
    citations,
    cache_hit: bool(r.cache_hit),
    index_version: num(r.index_version),
    kind: classifyAnswer(answer, citations),
  }
}

/** History items: {question, answer, citations, ...} or alternating role messages. */
export function toChatHistory(value: unknown): ChatTurn[] {
  const items = list(value, 'history', 'turns', 'messages')
  if (items.length && isRecord(items[0]) && 'role' in items[0] && !('question' in items[0])) {
    const turns: ChatTurn[] = []
    let pending: Json | null = null
    for (const item of items) {
      const r = rec(item)
      if (r.role === 'user') pending = r
      else if (r.role === 'assistant' && pending) {
        turns.push({
          id: str(r.id) ?? `turn-${turns.length}`,
          question: str(first(pending, 'content', 'text')) ?? '',
          document_id: str(pending.document_id),
          created_at: str(pending.created_at),
          response: toChatAnswer({ ...r, answer: first(r, 'answer', 'content', 'text') }),
        })
        pending = null
      }
    }
    return turns
  }
  return items
    .map((item, index) => {
      const r = rec(item)
      const response = isRecord(r.response) ? r.response : r
      return {
        id: str(r.id) ?? `turn-${index}`,
        question: str(first(r, 'question', 'query')) ?? '',
        document_id: str(r.document_id),
        created_at: str(r.created_at),
        response: toChatAnswer(response),
      }
    })
    .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
}

/* ------------------------------------------------------------------ */
/* Endpoints                                                           */
/* ------------------------------------------------------------------ */

const enc = encodeURIComponent

function workspacePath(ws: WorkspaceRef, path = ''): string {
  return `/firms/${enc(ws.firmId)}/clients/${enc(ws.clientId)}${path}`
}

export interface RegisterInput {
  full_name: string
  email: string
  password: string
}

export interface LoginInput {
  email: string
  password: string
}

export const api = {
  auth: {
    async register(input: RegisterInput): Promise<AuthSession> {
      return toAuthSession(await requestJson('/auth/register', { method: 'POST', body: input, auth: false }))
    },
    async login(input: LoginInput): Promise<AuthSession> {
      return toAuthSession(await requestJson('/auth/login', { method: 'POST', body: input, auth: false }))
    },
    async me(signal?: AbortSignal): Promise<User> {
      const body = rec(await requestJson('/auth/me', { signal }))
      return toUser(isRecord(body.user) ? body.user : body)
    },
    async logout(): Promise<void> {
      await requestJson('/auth/logout', { method: 'POST' })
    },
  },

  firms: {
    async list(signal?: AbortSignal): Promise<Firm[]> {
      return list(await requestJson('/firms', { signal }), 'firms').map(toFirm)
    },
    async create(input: { name: string }): Promise<Firm> {
      const firm = toFirm(await requestJson('/firms', { method: 'POST', body: input }))
      // A newly created practice is owned by its creator, even if the response omits the role.
      return { ...firm, role: firm.role === 'accountant' ? 'owner' : firm.role }
    },
    async members(firmId: string, signal?: AbortSignal): Promise<FirmMember[]> {
      return list(await requestJson(`/firms/${enc(firmId)}/members`, { signal }), 'members').map(toMember)
    },
    async clients(firmId: string, signal?: AbortSignal): Promise<Client[]> {
      return list(await requestJson(`/firms/${enc(firmId)}/clients`, { signal }), 'clients').map(toClient)
    },
    async createClient(firmId: string, input: { name: string }): Promise<Client> {
      return toClient(await requestJson(`/firms/${enc(firmId)}/clients`, { method: 'POST', body: input }))
    },
    async assignMember(firmId: string, clientId: string, input: { user_id: string }): Promise<void> {
      await requestJson(`/firms/${enc(firmId)}/clients/${enc(clientId)}/members`, { method: 'POST', body: input })
    },
    /** Adds an existing account to the practice by email. Not in the original contract; see integration notes. */
    async addMember(firmId: string, input: { email: string; role: Role }): Promise<FirmMember> {
      return toMember(await requestJson(`/firms/${enc(firmId)}/members`, { method: 'POST', body: input }))
    },
  },

  documents: {
    async list(ws: WorkspaceRef, signal?: AbortSignal): Promise<DocumentRecord[]> {
      return list(await requestJson(workspacePath(ws, '/documents'), { signal }), 'documents').map(toDocument)
    },
    async get(ws: WorkspaceRef, documentId: string, signal?: AbortSignal): Promise<DocumentRecord> {
      return toDocument(await requestJson(workspacePath(ws, `/documents/${enc(documentId)}`), { signal }))
    },
    async upload(
      ws: WorkspaceRef,
      files: File[],
      options: { onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal } = {},
    ): Promise<UploadResult> {
      const form = new FormData()
      for (const file of files) form.append('files', file, file.name)
      return toUploadResult(await postFormWithProgress(workspacePath(ws, '/documents/upload'), form, options))
    },
    file(ws: WorkspaceRef, documentId: string, signal?: AbortSignal): Promise<BlobResponse> {
      return requestBlob(workspacePath(ws, `/documents/${enc(documentId)}/file`), { signal })
    },
    async extraction(ws: WorkspaceRef, documentId: string, signal?: AbortSignal): Promise<Extraction> {
      const body = await requestJson(workspacePath(ws, `/documents/${enc(documentId)}/extraction`), { signal })
      return toExtraction(body, documentId)
    },
    exportJson(ws: WorkspaceRef, documentId: string): Promise<BlobResponse> {
      return requestBlob(workspacePath(ws, `/documents/${enc(documentId)}/export`))
    },
    /** Pipeline job state (attempts, stage, last error). Not in the original contract; see integration notes. */
    async job(ws: WorkspaceRef, documentId: string, signal?: AbortSignal): Promise<DocumentJob> {
      return toJob(await requestJson(workspacePath(ws, `/documents/${enc(documentId)}/job`), { signal }))
    },
    async retry(ws: WorkspaceRef, documentId: string): Promise<DocumentRecord | null> {
      const body = await requestJson(workspacePath(ws, `/documents/${enc(documentId)}/retry`), { method: 'POST' })
      return isRecord(body) && (body.id || body.document_id) ? toDocument(isRecord(body.document) ? body.document : body) : null
    },
  },

  chat: {
    async ask(ws: WorkspaceRef, input: { question: string; document_id: string | null }, signal?: AbortSignal): Promise<ChatAnswer> {
      return toChatAnswer(await requestJson(workspacePath(ws, '/chat'), { method: 'POST', body: input, signal }))
    },
    async history(ws: WorkspaceRef, signal?: AbortSignal): Promise<ChatTurn[]> {
      return toChatHistory(await requestJson(workspacePath(ws, '/chat/history'), { signal }))
    },
  },
}

export type { UploadProgress }
