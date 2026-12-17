/**
 * DEVELOPMENT-ONLY. A tiny PDF 1.4 writer used by the mock API to produce
 * synthetic documents whose text positions are known exactly, so mocked
 * bounding boxes line up with the rendered page.
 */

export const PAGE_W = 595.28
export const PAGE_H = 841.89

export type PdfFont = 'regular' | 'bold' | 'italic' | 'mono'

export interface PdfText {
  kind: 'text'
  x: number
  /** Baseline, measured from the top of the page. */
  y: number
  size: number
  font: PdfFont
  text: string
  /** RGB 0..1; defaults to near-black. */
  color?: [number, number, number]
}

export interface PdfRule {
  kind: 'rule'
  x1: number
  y1: number
  x2: number
  y2: number
  width?: number
  gray?: number
}

export interface PdfRect {
  kind: 'rect'
  x: number
  y: number
  w: number
  h: number
  gray: number
}

export type PdfOp = PdfText | PdfRule | PdfRect

const FONT_REF: Record<PdfFont, string> = { regular: 'F1', bold: 'F2', italic: 'F3', mono: 'F4' }

function charWidth(char: string, font: PdfFont): number {
  if (font === 'mono') return 0.6
  let w: number
  if (char === ' ') w = 0.278
  else if (/[0-9]/.test(char)) w = 0.556
  else if (/[il.,:;'|!]/.test(char)) w = 0.24
  else if (/[mwMW]/.test(char)) w = 0.86
  else if (/[A-Z]/.test(char)) w = 0.68
  else if (/[a-z]/.test(char)) w = 0.52
  else w = 0.4
  return font === 'bold' ? w * 1.06 : w
}

export function textWidth(text: string, size: number, font: PdfFont): number {
  let total = 0
  for (const char of text) total += charWidth(char, font)
  return total * size
}

/** Normalized top-left-origin bbox for a text run, slightly padded. */
export function textBBox(op: Pick<PdfText, 'x' | 'y' | 'size' | 'font' | 'text'>): [number, number, number, number] {
  const width = textWidth(op.text, op.size, op.font)
  const pad = 2
  const x0 = (op.x - pad) / PAGE_W
  const y0 = (op.y - op.size * 0.82 - pad) / PAGE_H
  const x1 = (op.x + width + pad) / PAGE_W
  const y1 = (op.y + op.size * 0.26 + pad) / PAGE_H
  const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000
  return [round(x0), round(y0), round(x1), round(y1)]
}

function escape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7e]/g, '?')
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

function opToStream(op: PdfOp): string {
  if (op.kind === 'text') {
    const [r, g, b] = op.color ?? [0.13, 0.13, 0.15]
    return `BT /${FONT_REF[op.font]} ${fmt(op.size)} Tf ${r} ${g} ${b} rg 1 0 0 1 ${fmt(op.x)} ${fmt(PAGE_H - op.y)} Tm (${escape(op.text)}) Tj ET`
  }
  if (op.kind === 'rule') {
    return `${op.gray ?? 0.75} G ${op.width ?? 0.6} w ${fmt(op.x1)} ${fmt(PAGE_H - op.y1)} m ${fmt(op.x2)} ${fmt(PAGE_H - op.y2)} l S`
  }
  return `${op.gray} g ${fmt(op.x)} ${fmt(PAGE_H - op.y - op.h)} ${fmt(op.w)} ${fmt(op.h)} re f`
}

export function buildPdf(pages: PdfOp[][]): Uint8Array {
  const objects: string[] = []
  const add = (body: string) => {
    objects.push(body)
    return objects.length
  }
  const catalogId = add('')
  const pagesId = add('')
  const font = (base: string) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`)
  const fonts = { F1: font('Helvetica'), F2: font('Helvetica-Bold'), F3: font('Helvetica-Oblique'), F4: font('Courier') }
  const fontDict = Object.entries(fonts)
    .map(([name, id]) => `/${name} ${id} 0 R`)
    .join(' ')

  const pageIds = pages.map((ops) => {
    const content = ops.map(opToStream).join('\n')
    const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    return add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << ${fontDict} >> >> /Contents ${contentId} 0 R >>`,
    )
  })
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefOffset = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return new TextEncoder().encode(out)
}
