import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { BBox } from '@/api/types'

GlobalWorkerOptions.workerSrc = workerUrl

export type { PDFDocumentProxy, PDFPageProxy }

export async function openPdf(bytes: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  // pdf.js transfers the buffer to its worker; hand it a copy so callers keep theirs.
  const data = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0))
  return getDocument({ data }).promise
}

/** Releases the document and its worker-side resources. */
export function closePdf(pdf: PDFDocumentProxy): Promise<void> {
  return pdf.loadingTask.destroy()
}

export interface PositionedText {
  str: string
  /** Normalized, top-left origin. */
  bbox: BBox
}

export async function pageTextItems(page: PDFPageProxy): Promise<PositionedText[]> {
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items: PositionedText[] = []
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue
    const [, , c, d, e, f] = item.transform as number[]
    const height = Math.hypot(c, d) || item.height || 10
    const [ax, ay] = viewport.convertToViewportPoint(e, f - height * 0.24) as [number, number]
    const [bx, by] = viewport.convertToViewportPoint(e + item.width, f + height * 0.84) as [number, number]
    const x0 = Math.min(ax, bx) / viewport.width
    const x1 = Math.max(ax, bx) / viewport.width
    const y0 = Math.min(ay, by) / viewport.height
    const y1 = Math.max(ay, by) / viewport.height
    items.push({ str: item.str, bbox: [x0, y0, x1, y1] })
  }
  return items
}

const normalize = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()

/**
 * Locates a verifiable text anchor in a page's text layer and returns one box
 * per matched text run. Used when the API supplies an anchor instead of a bbox.
 */
export function findAnchorBoxes(items: PositionedText[], anchor: string): BBox[] {
  const target = normalize(anchor)
  if (target.length < 3) return []
  let text = ''
  const spans: Array<{ start: number; end: number; index: number }> = []
  items.forEach((item, index) => {
    const piece = normalize(item.str)
    if (!piece) return
    if (text) text += ' '
    const start = text.length
    text += piece
    spans.push({ start, end: text.length, index })
  })
  let start = text.indexOf(target.slice(0, 200))
  let length = Math.min(target.length, 200)
  if (start === -1) {
    // Fall back to the opening words: long passages may wrap differently.
    const prefix = target.slice(0, 48)
    start = text.indexOf(prefix)
    length = prefix.length
  }
  if (start === -1) return []
  const end = start + length
  return spans.filter((span) => span.end > start && span.start < end).map((span) => items[span.index].bbox)
}
