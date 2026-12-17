/**
 * DEVELOPMENT-ONLY in-memory database for the mock API, persisted to
 * localStorage (metadata only) so mock sessions survive reloads.
 * Status transitions are derived from timestamps, not timers, so they keep
 * progressing correctly after a reload.
 */
import { buildCatalogue, type DocSpec } from './documents'

export const MOCK_PASSWORD = 'practice-desk-demo'
const STORAGE_KEY = 'practice-desk.mock-db.v3'

export type MockRole = 'owner' | 'admin' | 'accountant' | 'client'
export type Stage = 'extracting' | 'indexing'

export interface MockUser {
  id: string
  email: string
  full_name: string
  password: string
}

export interface MockDocument {
  id: string
  firm_id: string
  client_id: string
  filename: string
  content_type: string
  size_bytes: number
  sha256: string
  created_at: string
  /** When the current pipeline attempt started (ms epoch). */
  started_at: number
  attempts: number
  durations: { queued: number; extracting: number; indexing: number }
  fail: { stage: Stage; error: string; transient: boolean } | null
  /** Seeded documents point at a synthetic spec; uploads keep their bytes in memory. */
  spec_key: string | null
  page_count: number | null
  analysis: 'pending' | 'done'
}

export interface MockChatTurn {
  id: string
  firm_id: string
  client_id: string
  user_id: string
  question: string
  document_id: string | null
  created_at: string
  response: unknown
}

export interface MockDb {
  users: MockUser[]
  firms: Array<{ id: string; name: string; created_at: string }>
  firm_members: Array<{ firm_id: string; user_id: string; role: MockRole }>
  clients: Array<{ id: string; firm_id: string; name: string; created_at: string }>
  client_members: Array<{ client_id: string; user_id: string }>
  documents: MockDocument[]
  chat: MockChatTurn[]
  sessions: Record<string, string>
}

export const catalogue: Record<string, DocSpec> = buildCatalogue()

/** Uploaded file bytes live only in memory (lost on reload). */
export const blobs = new Map<string, Blob>()

let seq = 0
export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  seq += 1
  return `00000000-0000-4000-8000-${String(Date.now() + seq).padStart(12, '0').slice(-12)}`
}

const ids = {
  asha: '6f1c2a10-0000-4000-8000-000000000001',
  dev: '6f1c2a10-0000-4000-8000-000000000002',
  priya: '6f1c2a10-0000-4000-8000-000000000003',
  juniperOps: '6f1c2a10-0000-4000-8000-000000000004',
  owen: '6f1c2a10-0000-4000-8000-000000000005',
  ledgerline: '7a2b3c40-0000-4000-8000-000000000001',
  northbank: '7a2b3c40-0000-4000-8000-000000000002',
  juniper: '8c3d4e50-0000-4000-8000-000000000001',
  meridian: '8c3d4e50-0000-4000-8000-000000000002',
  cedar: '8c3d4e50-0000-4000-8000-000000000003',
  harbor: '8c3d4e50-0000-4000-8000-000000000004',
}

export const MOCK_IDS = ids

const DAY = 86_400_000
const FAST = { queued: 1200, extracting: 2600, indexing: 1600 }

function seededDocument(
  spec: DocSpec,
  firmId: string,
  clientId: string,
  index: number,
  daysAgo: number,
  overrides: Partial<MockDocument> = {},
): MockDocument {
  const created = Date.now() - daysAgo * DAY - index * 3_600_000
  return {
    id: `9d4e5f60-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    firm_id: firmId,
    client_id: clientId,
    filename: spec.filename,
    content_type: 'application/pdf',
    size_bytes: 40_000 + spec.pages.length * 18_500,
    sha256: `seed-${spec.key}`,
    created_at: new Date(created).toISOString(),
    started_at: created,
    attempts: 1,
    durations: FAST,
    fail: null,
    spec_key: spec.key,
    page_count: spec.pages.length,
    analysis: 'done',
    ...overrides,
  }
}

function seed(): MockDb {
  const now = new Date().toISOString()
  const c = catalogue
  const docs: MockDocument[] = [
    seededDocument(c['juniper-steel'], ids.ledgerline, ids.juniper, 0, 9),
    seededDocument(c['juniper-timber'], ids.ledgerline, ids.juniper, 1, 8),
    seededDocument(c['juniper-footwear'], ids.ledgerline, ids.juniper, 2, 6),
    seededDocument(c['meridian-steel'], ids.ledgerline, ids.meridian, 3, 7),
    seededDocument(c['meridian-credit'], ids.ledgerline, ids.meridian, 4, 5),
    seededDocument(c['meridian-registration'], ids.ledgerline, ids.meridian, 5, 5),
    seededDocument(c['meridian-register'], ids.ledgerline, ids.meridian, 6, 2, {
      // Transient errors are retried automatically with backoff before the document is marked failed.
      attempts: 3,
      fail: {
        stage: 'indexing',
        error: 'Embedding service timed out after 30s. Extraction output was kept; a retry re-runs indexing only.',
        transient: true,
      },
    }),
    seededDocument(c['cedar-notice'], ids.ledgerline, ids.cedar, 7, 4),
    seededDocument(c['cedar-agreement'], ids.ledgerline, ids.cedar, 8, 4),
    seededDocument(c['cedar-receiving'], ids.ledgerline, ids.cedar, 9, 3),
    seededDocument(c['harbor-packaging'], ids.northbank, ids.harbor, 10, 3),
  ]
  // Another firm's long-running upload: proves one firm can query while another's job is processing.
  const longJob = seededDocument(c['harbor-packaging'], ids.northbank, ids.harbor, 11, 0, {
    filename: 'bulk_supplier_scans_batch_07.pdf',
    sha256: 'seed-harbor-bulk',
    started_at: Date.now(),
    created_at: new Date().toISOString(),
    durations: { queued: 4000, extracting: 20 * 60_000, indexing: 60_000 },
    page_count: null,
  })

  return {
    users: [
      { id: ids.asha, email: 'asha@ledgerline.test', full_name: 'Asha Raman', password: MOCK_PASSWORD },
      { id: ids.dev, email: 'dev@ledgerline.test', full_name: 'Dev Malhotra', password: MOCK_PASSWORD },
      { id: ids.priya, email: 'priya@ledgerline.test', full_name: 'Priya Nair', password: MOCK_PASSWORD },
      { id: ids.juniperOps, email: 'ops@junipertransit.test', full_name: 'Juniper Accounts Desk', password: MOCK_PASSWORD },
      { id: ids.owen, email: 'owen@northbank.test', full_name: 'Owen Clarke', password: MOCK_PASSWORD },
    ],
    firms: [
      { id: ids.ledgerline, name: 'Ledgerline Associates', created_at: now },
      { id: ids.northbank, name: 'Northbank Tax Partners', created_at: now },
    ],
    firm_members: [
      { firm_id: ids.ledgerline, user_id: ids.asha, role: 'owner' },
      { firm_id: ids.ledgerline, user_id: ids.dev, role: 'accountant' },
      { firm_id: ids.ledgerline, user_id: ids.priya, role: 'accountant' },
      { firm_id: ids.ledgerline, user_id: ids.juniperOps, role: 'client' },
      { firm_id: ids.northbank, user_id: ids.owen, role: 'owner' },
    ],
    clients: [
      { id: ids.juniper, firm_id: ids.ledgerline, name: 'Juniper Transit', created_at: now },
      { id: ids.meridian, firm_id: ids.ledgerline, name: 'Meridian Venue Works', created_at: now },
      { id: ids.cedar, firm_id: ids.ledgerline, name: 'Cedar Fulfilment', created_at: now },
      { id: ids.harbor, firm_id: ids.northbank, name: 'Harbor Lane Foods', created_at: now },
    ],
    client_members: [
      { client_id: ids.juniper, user_id: ids.dev },
      { client_id: ids.meridian, user_id: ids.dev },
      { client_id: ids.juniper, user_id: ids.juniperOps },
    ],
    documents: [...docs, longJob],
    chat: [],
    sessions: {},
  }
}

function load(): MockDb {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as MockDb
  } catch {
    /* fall through to seed */
  }
  return seed()
}

export const db: MockDb = load()

export function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
  } catch {
    /* quota or private mode: keep in memory */
  }
}

export function resetMockDb() {
  window.localStorage.removeItem(STORAGE_KEY)
}

export interface DerivedStatus {
  status: 'queued' | 'extracting' | 'indexing' | 'ready' | 'failed'
  failure_stage: Stage | null
  error: string | null
}

export function deriveStatus(doc: MockDocument, now = Date.now()): DerivedStatus {
  const elapsed = now - doc.started_at
  const { queued, extracting, indexing } = doc.durations
  if (elapsed < queued) return { status: 'queued', failure_stage: null, error: null }
  if (elapsed < queued + extracting || doc.analysis === 'pending') {
    return { status: 'extracting', failure_stage: null, error: null }
  }
  if (doc.fail?.stage === 'extracting') return { status: 'failed', failure_stage: 'extracting', error: doc.fail.error }
  if (elapsed < queued + extracting + indexing) return { status: 'indexing', failure_stage: null, error: null }
  if (doc.fail?.stage === 'indexing') return { status: 'failed', failure_stage: 'indexing', error: doc.fail.error }
  return { status: 'ready', failure_stage: null, error: null }
}

/** The backend's Document schema: no size or media type is reported. */
export function toWireDocument(doc: MockDocument) {
  const derived = deriveStatus(doc)
  return {
    id: doc.id,
    filename: doc.filename,
    status: derived.status,
    page_count: derived.status === 'queued' ? null : doc.page_count,
    failure_stage: derived.failure_stage,
    error: derived.error,
    created_at: doc.created_at,
  }
}

/** Index version grows with every document that finished indexing, as in the backend. */
export function indexVersion(firmId: string, clientId: string) {
  return 1 + db.documents.filter((d) => d.firm_id === firmId && d.client_id === clientId && deriveStatus(d).status === 'ready').length
}

export function fastDurations(pageCount: number | null) {
  return { queued: 1200, extracting: 1800 + Math.min(24, pageCount ?? 1) * 120, indexing: 1500 }
}
