import type { Citation } from '@/api/types'

/** A citation is addressed by the turn it belongs to and its position in that answer. */
export interface ActiveCitation {
  turnId: string
  index: number
}

export function citationKey(turnId: string, index: number) {
  return `${turnId}:${index}`
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Locates the cited passage inside its surrounding context, ignoring
 * differences in whitespace and letter case, so it can be marked in place.
 */
export function markPassage(context: string, passage: string): { before: string; match: string; after: string } | null {
  const words = passage.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  const found = new RegExp(words.map(escapeRegExp).join('\\s+'), 'i').exec(context)
  if (!found) return null
  return {
    before: context.slice(0, found.index),
    match: found[0],
    after: context.slice(found.index + found[0].length),
  }
}

export interface CitationGroup {
  documentId: string
  filename: string
  items: Array<{ citation: Citation; index: number }>
}

/** Groups citations by document, keeping the order in which documents are first cited. */
export function groupByDocument(citations: Citation[]): CitationGroup[] {
  const groups = new Map<string, CitationGroup>()
  citations.forEach((citation, index) => {
    const group = groups.get(citation.document_id) ?? {
      documentId: citation.document_id,
      filename: citation.filename,
      items: [],
    }
    group.items.push({ citation, index })
    groups.set(citation.document_id, group)
  })
  return [...groups.values()]
}

/** Deep link into the document viewer that re-creates the citation highlight. */
export function viewerSearch(citation: Citation): string {
  const params = new URLSearchParams({ page: String(citation.page) })
  if (citation.bbox) params.set('bbox', citation.bbox.map((n) => Number(n.toFixed(4))).join(','))
  else if (citation.passage) params.set('anchor', citation.passage.slice(0, 240))
  return `?${params.toString()}`
}

export interface SourcedLine {
  text: string
  filename: string
  page: number
  /** Index of the matching citation, or null when none matches. */
  index: number | null
}

const SOURCED_LINE = /^(.+?\.(?:pdf|png|jpe?g)) \(p\. (\d+)\) [—–-] (.+)$/i

/**
 * The API answers multi-document questions extractively, one line per
 * source: `filename (p. N) — passage`. Splits such an answer into its lines
 * and links each to its citation. Returns null for any other answer shape.
 */
export function splitSourcedAnswer(answer: string, citations: Citation[]): SourcedLine[] | null {
  const lines = answer
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return null
  const used = new Set<number>()
  const result: SourcedLine[] = []
  for (const line of lines) {
    const match = SOURCED_LINE.exec(line)
    if (!match) return null
    const [, filename, page, text] = match
    const pageNumber = Number(page)
    let index = citations.findIndex(
      (c, i) => !used.has(i) && c.filename === filename && c.page === pageNumber,
    )
    if (index < 0) index = citations.findIndex((c) => c.filename === filename && c.page === pageNumber)
    if (index >= 0) used.add(index)
    result.push({ text, filename, page: pageNumber, index: index >= 0 ? index : null })
  }
  return result
}
