/**
 * Domain types used by the UI. These are the *normalized* shapes produced by
 * the adapter (src/api/adapter.ts), not raw wire payloads. Everything the
 * contract leaves unspecified is resolved inside the adapter.
 */

export type UUID = string

export type Role = 'owner' | 'admin' | 'accountant' | 'client'

export interface User {
  id: UUID
  email: string
  full_name: string | null
}

export interface AuthSession {
  access_token: string
  user: User | null
}

export interface Firm {
  id: UUID
  name: string
  /** The signed-in user's role in this firm. */
  role: Role
  created_at: string | null
}

export interface FirmMember {
  user_id: UUID
  email: string
  full_name: string | null
  role: Role
  /** Client workspaces this member is assigned to, when the API reports it. */
  client_ids: UUID[] | null
}

export interface Client {
  id: UUID
  name: string
  created_at: string | null
  /** Assigned firm members, when the backend includes them. */
  member_ids: UUID[] | null
  document_count: number | null
}

export interface WorkspaceRef {
  firmId: UUID
  clientId: UUID
}

export type DocumentStatus = 'queued' | 'extracting' | 'indexing' | 'ready' | 'failed'

export interface DocumentRecord {
  id: UUID
  filename: string
  status: DocumentStatus
  page_count: number | null
  /** Pipeline stage that failed, e.g. "extraction" or "indexing". */
  failure_stage: string | null
  error: string | null
  created_at: string
  content_type: string | null
  size_bytes: number | null
}

export interface UploadOutcome {
  document: DocumentRecord
  /** True when the same bytes already exist in this workspace. */
  duplicate: boolean
  duplicate_of: UUID | null
}

export interface UploadRejection {
  filename: string
  reason: string
}

export interface UploadResult {
  accepted: UploadOutcome[]
  rejected: UploadRejection[]
}

/** Normalized [x0, y0, x1, y1], top-left origin, 0..1 of page width/height. */
export type BBox = [number, number, number, number]

export interface SourceRef {
  /** 1-based page number. */
  page: number | null
  bbox: BBox | null
  /** Verifiable text anchor when no bounding box is available. */
  anchor: string | null
}

export interface ExtractedField<T extends string | number = string | number> extends SourceRef {
  value: T | null
  /** Text as printed on the document, when it differs from the parsed value. */
  raw: string | null
  /** 0..1 */
  confidence: number | null
}

export interface LineItem extends SourceRef {
  index: number
  description: string | null
  quantity: number | null
  unit_price: number | null
  amount: number | null
  /** Unparsed cell text for cells the backend could not parse as numbers. */
  raw: Partial<Record<'quantity' | 'unit_price' | 'amount', string>>
}

export interface InvoiceData {
  vendor: ExtractedField<string>
  invoice_number: ExtractedField<string>
  invoice_date: ExtractedField<string>
  currency: ExtractedField<string>
  subtotal: ExtractedField<number>
  tax_total: ExtractedField<number>
  /** Handling, freight or shipping charges printed on the invoice. */
  handling: ExtractedField<number>
  total: ExtractedField<number>
  line_items: LineItem[]
  /** Other identified fields, e.g. buyer, supplier GSTIN, manufacturer. */
  extra_fields: Array<{ key: string; label: string; field: ExtractedField<string> }>
  /** Reconciliation values computed by the backend, when reported. */
  reported: { row_sum: number | null; difference: number | null }
}

export type RegionKind = 'text' | 'table' | 'handwriting' | 'illegible' | 'ambiguous' | (string & {})

export interface OcrDetail {
  engine: string | null
  preprocessing: string[]
  recovery_attempts: number
  /** What OCR first read, before a recovery pass replaced it. */
  original_text: string | null
}

export interface TextRegion {
  id: string
  text: string
  bbox: BBox | null
  kind: RegionKind
  /** 0..1 */
  confidence: number | null
  anchor: string | null
  /** Table cells, when the line was split into columns. */
  cells: string[] | null
  ocr: OcrDetail | null
}

export interface PageTranscription {
  page: number
  text: string
  regions: TextRegion[]
  /** How text was obtained: native text layer, OCR, or both. */
  method: 'native' | 'ocr' | 'mixed' | null
}

export type WarningSeverity = 'info' | 'warning' | 'error'

export interface ExtractionWarning extends SourceRef {
  id: string
  code: string | null
  message: string
  severity: WarningSeverity
  /** Image crop of the flagged region (data URL), when the backend provides one. */
  crop: string | null
}

export interface DocumentJob {
  attempts: number | null
  stage: string | null
  last_error: string | null
  /** When the job becomes eligible to run again. */
  available_at: string | null
  until: string | null
}

export interface Extraction {
  document_id: UUID
  document_type: string | null
  pages: PageTranscription[]
  invoice: InvoiceData | null
  warnings: ExtractionWarning[]
  /** The untouched server payload, shown in the JSON tab. */
  raw: unknown
}

export interface Citation {
  document_id: UUID
  filename: string
  page: number
  passage: string
  context: string | null
  bbox: BBox | null
}

export type AnswerKind = 'answered' | 'not_found' | 'conflict'

export interface ChatAnswer {
  answer: string
  citations: Citation[]
  cache_hit: boolean
  index_version: number | null
  /** Derived in the adapter; see docs/integration-notes.md. */
  kind: AnswerKind
}

export interface ChatTurn {
  id: string
  question: string
  document_id: UUID | null
  created_at: string | null
  response: ChatAnswer
}
