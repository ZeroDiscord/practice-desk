/**
 * DEVELOPMENT-ONLY MSW handlers that mimic the backend API (see the root
 * openapi.json) against an in-memory database. Never bundled into production
 * builds (see main.tsx and vite.config.ts).
 */
import { delay, http, HttpResponse } from 'msw'
import { env } from '@/lib/env'
import { closePdf, openPdf, pageTextItems } from '@/lib/pdf'
import {
  blobs,
  catalogue,
  db,
  deriveStatus,
  fastDurations,
  indexVersion,
  persist,
  toWireDocument,
  uuid,
  type MockDocument,
  type MockRole,
} from './db'
import { buildPdf } from './pdf-writer'
import { renderSpecPdf, specToExtraction } from './documents'
import { answerQuestion } from './retrieval'

const base = env.apiBaseUrl
const WS = `${base}/firms/:firmId/clients/:clientId`
/** Server limits, as enforced by the backend's ingest step. */
const MAX_FILE_BYTES = 12 * 1024 * 1024
const MAX_PDFS = 50
const MAX_IMAGES = 50
const MAX_BATCH = 50
const SIGNATURES: Record<string, number[]> = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff],
}

type Params = Record<string, string | readonly string[] | undefined>

function param(params: Params, key: string): string {
  const value = params[key]
  return typeof value === 'string' ? value : ''
}

function fail(status: number, detail: string, headers?: Record<string, string>) {
  return HttpResponse.json({ detail }, { status, headers })
}

function latency(min = 120, max = 380) {
  return delay(min + Math.round(Math.random() * (max - min)))
}

function currentUser(request: Request) {
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const userId = db.sessions[token]
  return db.users.find((u) => u.id === userId) ?? null
}

function membership(userId: string, firmId: string) {
  return db.firm_members.find((m) => m.firm_id === firmId && m.user_id === userId) ?? null
}

const isAdmin = (role: MockRole | undefined) => role === 'owner' || role === 'admin'

function visibleClients(userId: string, firmId: string) {
  const m = membership(userId, firmId)
  if (!m) return []
  return db.clients.filter(
    (c) =>
      c.firm_id === firmId &&
      (isAdmin(m.role) || db.client_members.some((cm) => cm.client_id === c.id && cm.user_id === userId)),
  )
}

const wireUser = (user: { id: string; email: string; full_name: string }) => ({ id: user.id, email: user.email, name: user.full_name })

function wireMember(firmId: string, userId: string) {
  const fm = membership(userId, firmId)
  const user = db.users.find((u) => u.id === userId)
  const clientIds = db.client_members
    .filter((cm) => cm.user_id === userId && db.clients.some((c) => c.id === cm.client_id && c.firm_id === firmId))
    .map((cm) => cm.client_id)
  return { id: userId, user_id: userId, email: user?.email ?? '', name: user?.full_name ?? '', role: fm?.role ?? 'accountant', client_ids: clientIds }
}

const wireClient = (client: { id: string; firm_id: string; name: string }) => ({
  id: client.id,
  firm_id: client.firm_id,
  name: client.name,
  index_version: indexVersion(client.firm_id, client.id),
})

type Guard =
  | { ok: false; response: Response }
  | { ok: true; userId: string; firmId: string; clientId: string; role: MockRole }

/** Firm membership AND client assignment (or firm admin) are both required. */
function guardWorkspace(request: Request, params: Params): Guard {
  const user = currentUser(request)
  if (!user) return { ok: false, response: fail(401, 'Not authenticated') }
  const firmId = param(params, 'firmId')
  const clientId = param(params, 'clientId')
  const m = membership(user.id, firmId)
  if (!m) return { ok: false, response: fail(404, 'Workspace not found') }
  if (!visibleClients(user.id, firmId).some((c) => c.id === clientId)) {
    return { ok: false, response: fail(403, 'Workspace access denied') }
  }
  return { ok: true, userId: user.id, firmId, clientId, role: m.role }
}

/** Owner or admin of the firm. */
function guardManager(request: Request, firmId: string) {
  const user = currentUser(request)
  if (!user) return { ok: false as const, response: fail(401, 'Not authenticated') }
  const m = membership(user.id, firmId)
  if (!m) return { ok: false as const, response: fail(404, 'Firm not found') }
  if (!isAdmin(m.role)) return { ok: false as const, response: fail(403, 'Firm owner or admin required') }
  return { ok: true as const, user, role: m.role }
}

function workspaceDocs(firmId: string, clientId: string) {
  return db.documents.filter((d) => d.firm_id === firmId && d.client_id === clientId)
}

function findDoc(firmId: string, clientId: string, documentId: string) {
  return workspaceDocs(firmId, clientId).find((d) => d.id === documentId) ?? null
}

async function sha256(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function storedName(name: string) {
  const baseName = name.replace(/\\/g, '/').split('/').pop() ?? ''
  return Array.from(baseName)
    .filter((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f)
    .join('')
}

/** Background "extraction": page count and readability check with pdf.js. */
async function analyze(doc: MockDocument, bytes: ArrayBuffer) {
  try {
    if (doc.content_type === 'application/pdf') {
      const pdf = await openPdf(bytes)
      doc.page_count = pdf.numPages
      await closePdf(pdf)
    } else {
      doc.page_count = 1
    }
    if (/transient/i.test(doc.filename)) {
      doc.fail = {
        stage: 'indexing',
        error: 'Vector index write timed out (simulated transient error). Extraction output was kept.',
        transient: true,
      }
    }
  } catch {
    doc.fail = {
      stage: 'extracting',
      error: 'Invalid or damaged PDF: the file has no readable structure.',
      transient: false,
    }
  }
  doc.durations = fastDurations(doc.page_count)
  doc.analysis = 'done'
  persist()
}

function note(documentId: string, message: string, page = 1) {
  return { document_id: documentId, page, bbox: null, anchor: '', message }
}

/** Uploaded files: the PDF text layer as native lines; mock mode runs no OCR or invoice parsing. */
async function uploadedExtraction(doc: MockDocument) {
  const emptyInvoice = { sources: {}, line_items: [], fields: {} }
  const blob = blobs.get(doc.id)
  if (!blob) {
    return {
      document_id: doc.id,
      pages: [],
      invoice: emptyInvoice,
      warnings: [note(doc.id, 'Mock mode keeps uploaded bytes in memory only, and a reload cleared them.')],
    }
  }
  if (doc.content_type.startsWith('image/')) {
    return {
      document_id: doc.id,
      pages: [{ page: 1, method: 'ocr', text: '', lines: [], tables: [], quality: null }],
      invoice: emptyInvoice,
      warnings: [note(doc.id, 'Mock mode does not run OCR. The backend pipeline transcribes scanned images.')],
    }
  }
  const pdf = await openPdf(await blob.arrayBuffer())
  const pages = []
  const warnings = [note(doc.id, 'Mock mode shows the PDF text layer only. Invoice fields come from the backend pipeline.')]
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const items = await pageTextItems(page)
    const rows = new Map<number, typeof items>()
    for (const item of items) {
      const key = Math.round(item.bbox[1] * 200)
      rows.set(key, [...(rows.get(key) ?? []), item])
    }
    const lines = [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, row]) => {
        row.sort((a, b) => a.bbox[0] - b.bbox[0])
        const text = row.map((r) => r.str).join(' ')
        return {
          document_id: doc.id,
          page: n,
          bbox: [
            Math.min(...row.map((r) => r.bbox[0])),
            Math.min(...row.map((r) => r.bbox[1])),
            Math.max(...row.map((r) => r.bbox[2])),
            Math.max(...row.map((r) => r.bbox[3])),
          ],
          anchor: text,
          text,
          cells: [text],
          confidence: null,
          obscured: false,
          engine: null,
          preprocessing: null,
          recovery_attempts: 0,
          original_ocr: null,
        }
      })
    if (!lines.length) warnings.push({ ...note(doc.id, 'No readable text on page', n), anchor: 'Page' })
    pages.push({ page: n, method: 'native', text: lines.map((l) => l.text).join('\n'), lines, tables: [], quality: null })
  }
  await closePdf(pdf)
  return { document_id: doc.id, pages, invoice: emptyInvoice, warnings }
}

async function extractionFor(doc: MockDocument) {
  if (doc.spec_key) return specToExtraction(catalogue[doc.spec_key], doc.id)
  return uploadedExtraction(doc)
}

/** Extraction output exists once extracting finished (also while indexing or after an indexing failure). */
function extractionAvailable(doc: MockDocument) {
  const { status, failure_stage } = deriveStatus(doc)
  return status === 'ready' || status === 'indexing' || (status === 'failed' && failure_stage === 'indexing')
}

const pdfCache = new Map<string, Uint8Array>()

function placeholderPdf(message: string) {
  return buildPdf([[{ kind: 'text', x: 60, y: 120, size: 12, font: 'regular', text: message }]])
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  return ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>
}

function validationError(field: string, message: string) {
  return HttpResponse.json({ detail: [{ type: 'value_error', loc: ['body', field], msg: message }] }, { status: 422 })
}

/** The backend's grant(): add (or find) a firm member, optionally assigning a client workspace. */
function grant(firmId: string, body: Record<string, unknown>, actorRole: MockRole, clientId: string | null) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const userId = typeof body.user_id === 'string' ? body.user_id : ''
  const role = typeof body.role === 'string' ? (body.role as MockRole) : null
  if (!!email === !!userId) return fail(422, 'Supply either email or user_id')
  if (role === 'admin' && (actorRole !== 'owner' || clientId)) return fail(403, 'Only the owner can add a firm admin at firm level')
  const user = db.users.find((u) => (email ? u.email === email : u.id === userId))
  if (!user) return fail(404, 'Register this user first')
  if (!membership(user.id, firmId)) db.firm_members.push({ firm_id: firmId, user_id: user.id, role: role ?? 'accountant' })
  const actual = membership(user.id, firmId)!.role
  if (role && role !== actual) return fail(409, 'Existing firm role differs')
  if (clientId) {
    const elsewhere = db.client_members.some(
      (cm) => cm.user_id === user.id && cm.client_id !== clientId && db.clients.some((c) => c.id === cm.client_id && c.firm_id === firmId),
    )
    if (actual === 'client' && elsewhere) return fail(409, 'Client users may access one workspace per firm')
    if (!db.client_members.some((cm) => cm.client_id === clientId && cm.user_id === user.id)) {
      db.client_members.push({ client_id: clientId, user_id: user.id })
    }
  }
  persist()
  return HttpResponse.json(wireMember(firmId, user.id))
}

export const handlers = [
  /* ---------------------------- auth ---------------------------- */
  http.post(`${base}/auth/register`, async ({ request }) => {
    await latency()
    const body = await readJson(request)
    const email = String(body.email ?? '').trim().toLowerCase()
    const password = String(body.password ?? '')
    const fullName = String(body.full_name ?? body.name ?? '').trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return validationError('email', 'value is not a valid email address')
    if (password.length < 8) return validationError('password', 'String should have at least 8 characters')
    if (db.users.some((u) => u.email === email)) return fail(409, 'Email already registered')
    const user = { id: uuid(), email, full_name: fullName || email.split('@')[0], password }
    db.users.push(user)
    const token = `mock.${uuid()}`
    db.sessions[token] = user.id
    persist()
    return HttpResponse.json({ access_token: token, token_type: 'bearer', user: wireUser(user) }, { status: 201 })
  }),

  http.post(`${base}/auth/login`, async ({ request }) => {
    await latency()
    const body = await readJson(request)
    const email = String(body.email ?? '').trim().toLowerCase()
    const user = db.users.find((u) => u.email === email && u.password === body.password)
    if (!user) return fail(401, 'Invalid email or password')
    const token = `mock.${uuid()}`
    db.sessions[token] = user.id
    persist()
    return HttpResponse.json({ access_token: token, token_type: 'bearer', user: wireUser(user) })
  }),

  http.get(`${base}/auth/me`, async ({ request }) => {
    await latency(60, 160)
    const user = currentUser(request)
    if (!user) return fail(401, 'Not authenticated')
    return HttpResponse.json(wireUser(user))
  }),

  http.post(`${base}/auth/logout`, async ({ request }) => {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    delete db.sessions[token]
    persist()
    return new HttpResponse(null, { status: 204 })
  }),

  /* ---------------------------- firms ---------------------------- */
  http.get(`${base}/firms`, async ({ request }) => {
    await latency()
    const user = currentUser(request)
    if (!user) return fail(401, 'Not authenticated')
    const firms = db.firm_members
      .filter((m) => m.user_id === user.id)
      .map((m) => {
        const firm = db.firms.find((f) => f.id === m.firm_id)
        return firm ? { id: firm.id, name: firm.name, role: m.role } : null
      })
      .filter(Boolean)
    return HttpResponse.json(firms)
  }),

  http.post(`${base}/firms`, async ({ request }) => {
    await latency()
    const user = currentUser(request)
    if (!user) return fail(401, 'Not authenticated')
    const name = String((await readJson(request)).name ?? '').trim()
    if (name.length < 1 || name.length > 120) return validationError('name', 'String should have 1 to 120 characters')
    const firm = { id: uuid(), name, created_at: new Date().toISOString() }
    db.firms.push(firm)
    db.firm_members.push({ firm_id: firm.id, user_id: user.id, role: 'owner' })
    persist()
    return HttpResponse.json({ id: firm.id, name: firm.name, role: 'owner' }, { status: 201 })
  }),

  http.get(`${base}/firms/:firmId/members`, async ({ request, params }) => {
    await latency()
    const firmId = param(params, 'firmId')
    const g = guardManager(request, firmId)
    if (!g.ok) return g.response
    return HttpResponse.json(db.firm_members.filter((fm) => fm.firm_id === firmId).map((fm) => wireMember(firmId, fm.user_id)))
  }),

  http.post(`${base}/firms/:firmId/members`, async ({ request, params }) => {
    await latency()
    const firmId = param(params, 'firmId')
    const g = guardManager(request, firmId)
    if (!g.ok) return g.response
    return grant(firmId, await readJson(request), g.role, null)
  }),

  http.get(`${base}/firms/:firmId/clients`, async ({ request, params }) => {
    await latency()
    const user = currentUser(request)
    if (!user) return fail(401, 'Not authenticated')
    const firmId = param(params, 'firmId')
    if (!membership(user.id, firmId)) return fail(404, 'Firm not found')
    return HttpResponse.json(visibleClients(user.id, firmId).map(wireClient))
  }),

  http.post(`${base}/firms/:firmId/clients`, async ({ request, params }) => {
    await latency()
    const firmId = param(params, 'firmId')
    const g = guardManager(request, firmId)
    if (!g.ok) return g.response
    const name = String((await readJson(request)).name ?? '').trim()
    if (name.length < 1 || name.length > 120) return validationError('name', 'String should have 1 to 120 characters')
    if (db.clients.some((c) => c.firm_id === firmId && c.name === name)) return fail(409, 'Client already exists')
    const client = { id: uuid(), firm_id: firmId, name, created_at: new Date().toISOString() }
    db.clients.push(client)
    persist()
    return HttpResponse.json(wireClient(client), { status: 201 })
  }),

  http.post(`${base}/firms/:firmId/clients/:clientId/members`, async ({ request, params }) => {
    await latency()
    const firmId = param(params, 'firmId')
    const g = guardManager(request, firmId)
    if (!g.ok) return g.response
    const clientId = param(params, 'clientId')
    if (!db.clients.some((c) => c.id === clientId && c.firm_id === firmId)) return fail(404, 'Workspace not found')
    return grant(firmId, await readJson(request), g.role, clientId)
  }),

  /* -------------------------- documents -------------------------- */
  http.get(`${WS}/documents`, async ({ request, params }) => {
    await latency(80, 220)
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const docs = workspaceDocs(g.firmId, g.clientId)
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(toWireDocument)
    return HttpResponse.json(docs)
  }),

  /**
   * Mirrors the backend's enqueue(): any invalid file rejects the whole request,
   * duplicates come back as the existing document with duplicate: true.
   */
  http.post(`${WS}/documents/upload`, async ({ request, params }) => {
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const form = await request.formData()
    const files = form.getAll('files').filter((f): f is File => f instanceof File)
    if (files.length < 1 || files.length > MAX_BATCH) return fail(422, 'Send 1 to 50 files per batch')
    const batch: Array<{ name: string; mime: string; bytes: ArrayBuffer; hash: string }> = []
    for (const file of files) {
      const name = storedName(file.name)
      const mime = file.type
      if (!name || name.length > 200 || !(mime in SIGNATURES)) return fail(415, 'Use a PDF, PNG or JPEG with a valid filename')
      if (file.size > MAX_FILE_BYTES) return fail(413, 'Maximum 12 MiB per file')
      const bytes = await file.arrayBuffer()
      const head = new Uint8Array(bytes.slice(0, 8))
      if (!SIGNATURES[mime].every((byte, i) => head[i] === byte)) return fail(415, 'File signature and content type must match')
      batch.push({ name, mime, bytes, hash: await sha256(bytes) })
    }
    // Development aid: a filename containing "backlog" simulates a full firm queue.
    if (batch.some((f) => /backlog/i.test(f.name))) return fail(429, 'Firm backlog full. Retry later', { 'Retry-After': '15' })

    const existing = workspaceDocs(g.firmId, g.clientId)
    let pdfs = existing.filter((d) => d.content_type === 'application/pdf').length
    let images = existing.length - pdfs
    const created: MockDocument[] = []
    const result: unknown[] = []
    for (const file of batch) {
      const found = [...existing, ...created].find((d) => d.sha256 === file.hash)
      if (found) {
        result.push({ ...toWireDocument(found), duplicate: true })
        continue
      }
      if (file.mime === 'application/pdf') pdfs += 1
      else images += 1
      if (pdfs > MAX_PDFS || images > MAX_IMAGES) return fail(409, 'Each workspace permits 50 PDFs plus 50 images')
      const now = Date.now()
      const doc: MockDocument = {
        id: uuid(),
        firm_id: g.firmId,
        client_id: g.clientId,
        filename: file.name,
        content_type: file.mime,
        size_bytes: file.bytes.byteLength,
        sha256: file.hash,
        created_at: new Date(now).toISOString(),
        started_at: now,
        attempts: 1,
        durations: fastDurations(null),
        fail: null,
        spec_key: null,
        page_count: null,
        analysis: 'pending',
      }
      created.push(doc)
      result.push({ ...toWireDocument(doc), duplicate: false })
    }
    // Commit only when the whole request is valid.
    for (const doc of created) {
      const bytes = batch.find((f) => f.hash === doc.sha256)!.bytes
      db.documents.push(doc)
      blobs.set(doc.id, new Blob([bytes], { type: doc.content_type }))
      void analyze(doc, bytes)
    }
    persist()
    await latency(200, 450)
    return HttpResponse.json(result, { status: 202 })
  }),

  http.get(`${WS}/documents/:documentId`, async ({ request, params }) => {
    await latency(60, 180)
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    return HttpResponse.json(toWireDocument(doc))
  }),

  http.get(`${WS}/documents/:documentId/job`, async ({ request, params }) => {
    await latency(60, 160)
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    const { status, failure_stage, error } = deriveStatus(doc)
    const running = status === 'extracting' || status === 'indexing'
    const stage = failure_stage ?? (doc.durations.extracting === 0 || status === 'indexing' || status === 'ready' ? 'indexing' : 'extracting')
    return HttpResponse.json({
      document_id: doc.id,
      stage,
      attempts: status === 'queued' ? doc.attempts - 1 : doc.attempts,
      available: status === 'queued' ? new Date(doc.started_at).toISOString() : null,
      until: running ? new Date(Date.now() + 60_000).toISOString() : null,
      last_error: status === 'failed' ? error : null,
    })
  }),

  http.get(`${WS}/documents/:documentId/file`, async ({ request, params }) => {
    await latency(80, 220)
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    const headers = { 'Content-Disposition': `attachment; filename="${doc.filename}"`, 'Content-Security-Policy': 'sandbox' }
    if (doc.spec_key) {
      let bytes = pdfCache.get(doc.spec_key)
      if (!bytes) {
        bytes = renderSpecPdf(catalogue[doc.spec_key])
        pdfCache.set(doc.spec_key, bytes)
      }
      return new HttpResponse(new Blob([bytes as BlobPart], { type: 'application/pdf' }), {
        headers: { 'Content-Type': 'application/pdf', ...headers },
      })
    }
    const blob = blobs.get(doc.id)
    if (!blob) {
      return new HttpResponse(new Blob([placeholderPdf('Mock mode: uploaded bytes were cleared by a reload.') as BlobPart]), {
        headers: { 'Content-Type': 'application/pdf', ...headers },
      })
    }
    return new HttpResponse(blob, { headers: { 'Content-Type': doc.content_type, ...headers } })
  }),

  http.get(`${WS}/documents/:documentId/extraction`, async ({ request, params }) => {
    await latency(150, 400)
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    if (!extractionAvailable(doc)) return fail(409, 'Extraction unavailable')
    return HttpResponse.json(await extractionFor(doc))
  }),

  http.get(`${WS}/documents/:documentId/export`, async ({ request, params }) => {
    await latency()
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    if (!extractionAvailable(doc)) return fail(409, 'Extraction unavailable')
    return HttpResponse.json(await extractionFor(doc), {
      headers: { 'Content-Disposition': `attachment; filename="${doc.id}.json"` },
    })
  }),

  http.post(`${WS}/documents/:documentId/retry`, async ({ request, params }) => {
    await latency()
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const doc = findDoc(g.firmId, g.clientId, param(params, 'documentId'))
    if (!doc) return fail(404, 'Document not found')
    if (deriveStatus(doc).status !== 'failed') return fail(409, 'Only failed documents can be retried')
    // The job resumes at the stage that failed: an indexing failure keeps the extraction output.
    const resumeAtIndexing = doc.fail?.stage === 'indexing'
    doc.attempts = 1
    doc.started_at = Date.now()
    doc.durations = resumeAtIndexing ? { queued: 700, extracting: 0, indexing: 1800 } : fastDurations(doc.page_count)
    if (doc.fail?.transient) doc.fail = null
    persist()
    return HttpResponse.json(toWireDocument(doc), { status: 202 })
  }),

  /* ----------------------------- chat ----------------------------- */
  http.post(`${WS}/chat`, async ({ request, params }) => {
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const body = await readJson(request)
    const question = String(body.question ?? '').trim()
    const documentId = typeof body.document_id === 'string' && body.document_id ? body.document_id : null
    if (question.length < 1 || question.length > 600) return validationError('question', 'String should have 1 to 600 characters')
    const docs = workspaceDocs(g.firmId, g.clientId)
    if (documentId) {
      const target = docs.find((d) => d.id === documentId)
      if (!target) return fail(404, 'Document not found')
      if (deriveStatus(target).status !== 'ready') return fail(409, 'Document is not ready')
    }
    const response = answerQuestion(docs, question, documentId, `${g.firmId}/${g.clientId}`)
    await latency(response.cache_hit ? 60 : 650, response.cache_hit ? 140 : 1300)
    db.chat.push({
      id: uuid(),
      firm_id: g.firmId,
      client_id: g.clientId,
      user_id: g.userId,
      question,
      document_id: documentId,
      created_at: new Date().toISOString(),
      response,
    })
    persist()
    return HttpResponse.json(response)
  }),

  http.get(`${WS}/chat/history`, async ({ request, params }) => {
    await latency()
    const g = guardWorkspace(request, params)
    if (!g.ok) return g.response
    const turns = db.chat
      .filter((t) => t.firm_id === g.firmId && t.client_id === g.clientId && t.user_id === g.userId)
      .map((t) => ({ id: t.id, question: t.question, document_id: t.document_id, created_at: t.created_at, ...(t.response as object) }))
    return HttpResponse.json(turns)
  }),
]
