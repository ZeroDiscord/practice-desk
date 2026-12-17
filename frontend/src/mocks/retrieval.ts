/**
 * DEVELOPMENT-ONLY evidence retrieval for the mock chat endpoint.
 * Lexical scoring over line-level regions of Ready documents, plus a few
 * scripted answers that exercise multi-source and conflicting citations.
 * It stands in for the backend; it is not the production retrieval design.
 */
import { catalogue, deriveStatus, type MockDocument } from './db'
import { findLine, lineBBox, pageRegions, type DocSpec } from './documents'

interface WireCitation {
  document_id: string
  filename: string
  page: number
  passage: string
  context: string
  bbox: [number, number, number, number] | null
}

export interface WireAnswer {
  answer: string
  citations: WireCitation[]
  cache_hit: boolean
  index_version: number
}

const STOPWORDS = new Set(
  'a an and are as at be by did do does for from has have how i in is it its of on or our s the their there this to was what when where which who whom why will with we you your us me my any per vs does listed list state stated say says tell give'.split(
    ' ',
  ),
)

function stem(word: string) {
  return word.replace(/(ings|ing|ers|er|ied|ies|ed|es|s)$/u, '').slice(0, 9)
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem)
}

interface Passage {
  doc: MockDocument
  spec: DocSpec
  page: number
  text: string
  bbox: [number, number, number, number] | null
  context: string
}

function passages(doc: MockDocument, spec: DocSpec): Passage[] {
  const out: Passage[] = []
  spec.pages.forEach((page, index) => {
    const regions = pageRegions(page)
    regions.forEach((region, i) => {
      const context = regions
        .slice(Math.max(0, i - 2), i + 3)
        .map((r) => r.text)
        .join('\n')
      out.push({ doc, spec, page: index + 1, text: region.text, bbox: region.bbox, context })
    })
  })
  return out
}

function cite(doc: MockDocument, spec: DocSpec, lineId: string, extraLines: string[] = []): WireCitation | null {
  const found = findLine(spec, lineId)
  if (!found) return null
  const regions = pageRegions(spec.pages[found.page - 1])
  const index = regions.findIndex((r) => r.lines.some((l) => l.id === lineId))
  const passageLines = [found.line.text, ...extraLines.map((id) => findLine(spec, id)?.line.text ?? '').filter(Boolean)]
  const context = regions
    .slice(Math.max(0, index - 2), index + 3 + extraLines.length)
    .map((r) => r.text)
    .join('\n')
  const boxes = [lineId, ...extraLines]
    .map((id) => findLine(spec, id))
    .filter((x): x is NonNullable<typeof x> => !!x && x.page === found.page)
    .map((x) => lineBBox(x.line))
  const bbox: [number, number, number, number] = [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ]
  return {
    document_id: doc.id,
    filename: doc.filename,
    page: found.page,
    passage: passageLines.join(' '),
    context,
    bbox,
  }
}

type Scoped = Array<{ doc: MockDocument; spec: DocSpec }>

function bySpec(scope: Scoped, key: string) {
  return scope.find((s) => s.spec.key === key)
}

function invoiceMentioning(scope: Scoped, pattern: RegExp) {
  return scope.find(
    (s) => s.spec.invoice && s.spec.pages.some((p) => p.lines.some((l) => pattern.test(l.text))),
  )
}

function scripted(question: string, scope: Scoped): Omit<WireAnswer, 'cache_hit' | 'index_version'> | null {
  const q = question.toLowerCase()

  // Cedar: claim deadline for delayed temperature-controlled shipments.
  if (/(deadline|claim|notif|how long|within)/.test(q) && /(delay|late|temperature|cold)/.test(q)) {
    const agreement = bySpec(scope, 'cedar-agreement')
    if (!agreement) return null
    const notice = bySpec(scope, 'cedar-notice')
    const clause = cite(agreement.doc, agreement.spec, 'p14.c3.0', ['p14.c3.1', 'p14.c3.2'])
    const general = cite(agreement.doc, agreement.spec, 'p2.c3.0', ['p2.c3.1'])
    const credit = notice ? cite(notice.doc, notice.spec, 'p1.s2.0', ['p1.s2.1']) : null
    const amend = notice ? cite(notice.doc, notice.spec, 'p1.s3.0', ['p1.s3.1']) : null
    const citations = [clause, credit, amend, general].filter((c): c is WireCitation => !!c)
    const answer = notice
      ? 'The agreement supplies the deadline: claims for a delayed temperature-controlled shipment must be notified in writing within 30 days of the Scheduled Delivery Date (clause 14.3, page 14). The service notice states a different 7-day window, but it applies only to requesting a service credit, and the notice says it does not amend the agreement. The general 15-day period in clause 2.3 does not apply because Section 14 prevails for temperature-controlled shipments.'
      : 'Claims for a delayed temperature-controlled shipment must be notified in writing within 30 days of the Scheduled Delivery Date (clause 14.3, page 14). Section 14 prevails over the general 15-day period in clause 2.3.'
    return { answer, citations }
  }

  // Supplier / manufacturer / GSTIN questions over invoices and registrations.
  if (/(suppl|vendor|seller|manufactur|gstin|who sold|bought)/.test(q)) {
    const parts: string[] = []
    const citations: WireCitation[] = []
    const goods: Array<[RegExp, RegExp, string]> = [
      [/steel/, /steel|ismb|plate|coil|beam/i, 'Steel'],
      [/timber|wood|sleeper/, /timber|sal wood|teak/i, 'Timber'],
      [/shoe|footwear|boot/, /safety shoes|footwear|gumboots/i, 'Safety shoes'],
      [/packag|carton/, /carton|packaging/i, 'Packaging'],
    ]
    const asked = goods.filter(([questionPattern]) => questionPattern.test(q))
    for (const [, docPattern, label] of asked) {
      const hit = invoiceMentioning(scope, docPattern)
      if (!hit) {
        parts.push(`${label}: not found in the indexed documents.`)
        continue
      }
      const vendor = cite(hit.doc, hit.spec, 'p1.vendor')
      const vendorName = findLine(hit.spec, 'p1.vendor')?.line.text ?? 'the seller'
      const number = findLine(hit.spec, 'p1.number')?.line.text
      if (vendor) citations.push(vendor)
      let sentence = `${label}: supplied by ${vendorName}, the seller on invoice ${number ?? ''}`.trim() + '.'

      const mfrLine = hit.spec.pages[0].lines.find((l) => /Mfr:/i.test(l.text))
      if (/manufactur/.test(q)) {
        if (mfrLine) {
          const manufacturer = mfrLine.text.split(/Mfr:\s*/i)[1] ?? ''
          const mfrCitation = cite(hit.doc, hit.spec, mfrLine.id)
          if (mfrCitation) citations.push(mfrCitation)
          sentence += ` The invoice names ${manufacturer} as the manufacturer, so the seller is a distributor, not the manufacturer.`
        } else {
          sentence += ' The documents do not establish who manufactured it.'
        }
      }
      if (/gstin|gst/.test(q)) {
        if (/manufactur/.test(q) && mfrLine) {
          const registration = bySpec(scope, 'meridian-registration')
          if (registration) {
            const gstin = cite(registration.doc, registration.spec, 'p1.gstin')
            const legal = cite(registration.doc, registration.spec, 'p1.legal')
            if (gstin) citations.push(gstin)
            if (legal) citations.push(legal)
            sentence += ` The manufacturer's GSTIN is 24AABCH5521Q1ZS, from its separate GST registration certificate. The GSTIN on the invoice (27AAKFK4417M1Z2) belongs to the distributor.`
          } else {
            sentence += " The manufacturer's GSTIN is not found in the indexed documents."
          }
        } else {
          const gstinLine = hit.spec.pages[0].lines.find((l) => l.id === 'p1.gstin')
          if (gstinLine) {
            const c = cite(hit.doc, hit.spec, gstinLine.id)
            if (c) citations.push(c)
            sentence += ` Its GSTIN is listed as ${gstinLine.text.replace('GSTIN: ', '')}.`
          } else {
            sentence += ' No GSTIN is printed for this supplier.'
          }
        }
      }
      parts.push(sentence)
    }
    if (!asked.length || !citations.length) return null
    return { answer: parts.join(' '), citations }
  }
  return null
}

function lexical(question: string, scope: Scoped): Omit<WireAnswer, 'cache_hit' | 'index_version'> {
  const queryTokens = [...new Set(tokens(question))]
  const scored = scope
    .flatMap(({ doc, spec }) => passages(doc, spec))
    .map((passage) => {
      const passageTokens = new Set(tokens(passage.text))
      const hits = queryTokens.filter((t) => passageTokens.has(t)).length
      return { passage, score: hits + (hits ? 1 / Math.sqrt(passage.text.length) : 0) }
    })
    .filter((s) => s.score >= Math.min(2, Math.max(1, queryTokens.length - 1)))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  if (!scored.length || queryTokens.length === 0) {
    return { answer: 'Not found in the indexed documents.', citations: [] }
  }
  const top = scored[0].passage
  const citations = scored.map(({ passage }) => ({
    document_id: passage.doc.id,
    filename: passage.doc.filename,
    page: passage.page,
    passage: passage.text,
    context: passage.context,
    bbox: passage.bbox,
  }))
  return {
    answer: `The closest supporting passage is in ${top.doc.filename}, page ${top.page}: "${top.text}". Review the cited context before relying on it.`,
    citations,
  }
}

const cache = new Map<string, WireAnswer>()
const CACHE_LIMIT = 200

export function answerQuestion(
  workspaceDocs: MockDocument[],
  question: string,
  documentId: string | null,
  cacheScope: string,
): WireAnswer {
  const ready = workspaceDocs.filter((d) => deriveStatus(d).status === 'ready')
  const indexVersion = 1 + ready.length
  const normalized = question.trim().toLowerCase().replace(/\s+/g, ' ')
  const key = `${cacheScope}|${documentId ?? '*'}|v${indexVersion}|${normalized}`
  const cached = cache.get(key)
  if (cached) return { ...cached, cache_hit: true }

  const scope: Scoped = ready
    .filter((d) => !documentId || d.id === documentId)
    .map((doc) => ({ doc, spec: doc.spec_key ? catalogue[doc.spec_key] : undefined }))
    .filter((s): s is { doc: MockDocument; spec: DocSpec } => !!s.spec)

  const result = scripted(question, scope) ?? lexical(question, scope)
  const response: WireAnswer = { ...result, cache_hit: false, index_version: indexVersion }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  cache.set(key, response)
  return response
}
