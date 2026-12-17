/**
 * DEVELOPMENT-ONLY synthetic documents for the mock API. Every name, GSTIN
 * and amount is fictional. Each spec renders to a real PDF (pdf-writer) and
 * to an extraction payload in the backend's wire schema, with bounding boxes
 * computed from the same layout so highlights line up.
 */
import { buildPdf, textBBox, textWidth, type PdfFont, type PdfOp } from './pdf-writer'

type Kind = 'text' | 'table' | 'handwriting' | 'illegible' | 'heading'
type BBox = [number, number, number, number]

export interface SpecLine {
  id: string
  text: string
  x: number
  y: number
  size: number
  font: PdfFont
  kind: Kind
  block: number
  color?: [number, number, number]
}

export interface SpecPage {
  lines: SpecLine[]
  decor: PdfOp[]
}

interface FieldSpec {
  value: string | number | null
  line?: string
  raw?: string
  confidence?: number
}

interface ItemSpec {
  description: string | null
  quantity: number | null
  unit_price: number | null
  amount: number | null
  raw?: Record<string, string>
  lineIds: string[]
}

export interface DocSpec {
  key: string
  filename: string
  documentType: string
  pages: SpecPage[]
  invoice?: {
    vendor: FieldSpec
    invoice_number: FieldSpec
    invoice_date: FieldSpec
    currency: FieldSpec
    subtotal: FieldSpec
    tax_total: FieldSpec
    total: FieldSpec
    items: ItemSpec[]
  }
  /** Spec-only labels (code, severity) are not sent: the backend's warnings carry a message and a location. */
  warnings?: Array<{ code: string; message: string; severity: 'info' | 'warning' | 'error'; line?: string; crop?: boolean; cropText?: string }>
  /** Identifiers beyond the invoice basics (buyer, supplier_gstin, registrant, ...). */
  extra?: Record<string, { value: string; line: string }>
  /** Every page went through OCR. */
  scanned?: boolean
  /** OCR recovery passes by line id: what was first read and which strategy replaced it. */
  recoveries?: Record<string, { original: string; strategy: string }>
}

const INK: [number, number, number] = [0.11, 0.2, 0.52]
const GRAY: [number, number, number] = [0.42, 0.43, 0.47]

class Page {
  lines: SpecLine[] = []
  decor: PdfOp[] = []
  private currentBlock = 0
  private readonly prefix: string

  constructor(pageNumber: number) {
    this.prefix = `p${pageNumber}`
  }

  block(n: number) {
    this.currentBlock = n
    return this
  }

  text(
    id: string,
    text: string,
    x: number,
    y: number,
    opts: { size?: number; font?: PdfFont; kind?: Kind; color?: [number, number, number]; align?: 'right' } = {},
  ) {
    const size = opts.size ?? 10
    const font = opts.font ?? 'regular'
    const left = opts.align === 'right' ? x - textWidth(text, size, font) : x
    this.lines.push({
      id: `${this.prefix}.${id}`,
      text,
      x: left,
      y,
      size,
      font,
      kind: opts.kind ?? 'text',
      block: this.currentBlock,
      color: opts.color,
    })
    return this
  }

  rule(x1: number, y1: number, x2: number, y2: number, gray = 0.82, width = 0.6) {
    this.decor.push({ kind: 'rule', x1, y1, x2, y2, gray, width })
    return this
  }

  rect(x: number, y: number, w: number, h: number, gray: number) {
    this.decor.push({ kind: 'rect', x, y, w, h, gray })
    return this
  }

  /** Wraps text to maxWidth; returns the next baseline. */
  para(idBase: string, text: string, x: number, y: number, maxWidth: number, size = 10, leading = 14, font: PdfFont = 'regular') {
    const words = text.split(/\s+/)
    let line = ''
    let index = 0
    let cursor = y
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (textWidth(candidate, size, font) > maxWidth && line) {
        this.text(`${idBase}.${index++}`, line, x, cursor, { size, font })
        cursor += leading
        line = word
      } else {
        line = candidate
      }
    }
    if (line) {
      this.text(`${idBase}.${index}`, line, x, cursor, { size, font })
      cursor += leading
    }
    return cursor
  }

  build(): SpecPage {
    return { lines: this.lines, decor: this.decor }
  }
}

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtMoney = (n: number) => money.format(n)

/* ------------------------------------------------------------------ */
/* Invoice layout                                                       */
/* ------------------------------------------------------------------ */

interface InvoiceItem {
  description: string
  hsn?: string
  quantity: number | null
  unit: number | null
  amount: number | null
  quantityText?: string
  unitText?: string
  handwritten?: boolean
}

interface InvoiceOptions {
  key: string
  filename: string
  title?: string
  documentType?: string
  vendor: string
  vendorLines: string[]
  gstin?: string
  numberLabel?: string
  number: string
  date: string
  currency: string
  billTo: string[]
  shipTo?: string[]
  reference?: string
  items: InvoiceItem[]
  subtotal: number
  taxLabel: string
  tax: number
  statedTotal: number
  rowsPerPage?: number
  notes?: Array<{ id: string; text: string; kind: 'handwriting' | 'illegible'; x: number; y: number }>
  footer?: string
  warnings?: DocSpec['warnings']
  missing?: Partial<Record<'invoice_date' | 'currency', true>>
  extra?: DocSpec['extra']
}

const COL = { idx: 52, desc: 72, hsn: 300, qtyR: 382, unitR: 462, amountR: 545 }

function tableHeader(page: Page, y: number) {
  page.block(4)
  page.rect(46, y - 14, 503, 20, 0.955)
  const opts = { size: 8.5, font: 'bold' as PdfFont, color: GRAY, kind: 'table' as Kind }
  page.text('th.idx', '#', COL.idx, y, opts)
  page.text('th.desc', 'Description', COL.desc, y, opts)
  page.text('th.hsn', 'HSN', COL.hsn, y, opts)
  page.text('th.qty', 'Qty', COL.qtyR, y, { ...opts, align: 'right' })
  page.text('th.unit', 'Unit price', COL.unitR, y, { ...opts, align: 'right' })
  page.text('th.amount', 'Amount', COL.amountR, y, { ...opts, align: 'right' })
}

export function buildInvoice(o: InvoiceOptions): DocSpec {
  const rowsPerPage = o.rowsPerPage ?? 14
  const pageCount = Math.max(1, Math.ceil(o.items.length / rowsPerPage))
  const pages: SpecPage[] = []
  const items: ItemSpec[] = []
  let lastPage = 1

  for (let p = 1; p <= pageCount; p++) {
    const page = new Page(p)
    lastPage = p
    let tableTop: number
    if (p === 1) {
      page.block(1)
      page.text('title', o.title ?? 'TAX INVOICE', 48, 64, { size: 17, font: 'bold', kind: 'heading' })
      page.text('vendor', o.vendor, 48, 96, { size: 12, font: 'bold' })
      o.vendorLines.forEach((line, i) => page.text(`vendor.addr${i}`, line, 48, 112 + i * 13, { size: 9, color: GRAY }))
      if (o.gstin) page.text('gstin', `GSTIN: ${o.gstin}`, 48, 112 + o.vendorLines.length * 13 + 2, { size: 9.5 })

      page.block(2)
      page.text('number.label', o.numberLabel ?? 'Invoice No.', 380, 92, { size: 8, color: GRAY })
      page.text('number', o.number, 380, 105, { size: 10.5, font: 'bold' })
      page.text('date.label', 'Invoice Date', 380, 124, { size: 8, color: GRAY })
      if (!o.missing?.invoice_date) page.text('date', o.date, 380, 137, { size: 10.5 })
      page.text('currency.label', 'Currency', 470, 124, { size: 8, color: GRAY })
      if (!o.missing?.currency) page.text('currency', o.currency, 470, 137, { size: 10.5 })
      if (o.reference) page.text('reference', o.reference, 380, 158, { size: 9, color: GRAY })

      page.block(3)
      page.rule(48, 176, 547, 176)
      page.text('billto.label', 'BILL TO', 48, 196, { size: 7.5, font: 'bold', color: GRAY })
      o.billTo.forEach((line, i) =>
        page.text(`billto.${i}`, line, 48, 211 + i * 13, { size: i === 0 ? 10.5 : 9, font: i === 0 ? 'bold' : 'regular' }),
      )
      if (o.shipTo) {
        page.text('shipto.label', 'SHIP TO', 300, 196, { size: 7.5, font: 'bold', color: GRAY })
        o.shipTo.forEach((line, i) =>
          page.text(`shipto.${i}`, line, 300, 211 + i * 13, { size: i === 0 ? 10.5 : 9, font: i === 0 ? 'bold' : 'regular' }),
        )
      }
      tableTop = 290
    } else {
      page.block(1)
      page.text('title', `${o.title ?? 'TAX INVOICE'} (continued)`, 48, 64, { size: 13, font: 'bold', kind: 'heading' })
      page.text('number.cont', `${o.numberLabel ?? 'Invoice No.'} ${o.number}  |  ${o.vendor}`, 48, 82, { size: 9, color: GRAY })
      tableTop = 124
    }

    tableHeader(page, tableTop)
    const slice = o.items.slice((p - 1) * rowsPerPage, p * rowsPerPage)
    slice.forEach((item, i) => {
      const index = (p - 1) * rowsPerPage + i
      const y = tableTop + 26 + i * 22
      const font: PdfFont = item.handwritten ? 'italic' : 'regular'
      const color = item.handwritten ? INK : undefined
      const kind: Kind = item.handwritten ? 'handwriting' : 'table'
      const base = `row${index}`
      page.text(`${base}.idx`, String(index + 1), COL.idx, y, { size: 9, color: GRAY, kind })
      page.text(`${base}.desc`, item.description, COL.desc, y, { size: 9.5, font, color, kind })
      if (item.hsn) page.text(`${base}.hsn`, item.hsn, COL.hsn, y, { size: 9, color: GRAY, kind })
      const qtyText = item.quantityText ?? (item.quantity === null ? '' : String(item.quantity))
      const unitText = item.unitText ?? (item.unit === null ? '' : fmtMoney(item.unit))
      if (qtyText) page.text(`${base}.qty`, qtyText, COL.qtyR, y, { size: 9.5, font, color, kind, align: 'right' })
      if (unitText) page.text(`${base}.unit`, unitText, COL.unitR, y, { size: 9.5, font, color, kind, align: 'right' })
      if (item.amount !== null)
        page.text(`${base}.amount`, fmtMoney(item.amount), COL.amountR, y, { size: 9.5, font, color, kind, align: 'right' })
      page.rule(48, y + 8, 547, y + 8, 0.92, 0.4)
      const raw: Record<string, string> = {}
      if (item.quantity === null && item.quantityText) raw.quantity = item.quantityText
      items.push({
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit,
        amount: item.amount,
        raw,
        lineIds: [`p${p}.${base}.idx`, `p${p}.${base}.desc`, `p${p}.${base}.amount`, `p${p}.${base}.qty`, `p${p}.${base}.unit`],
      })
    })

    if (p === pageCount) {
      page.block(5)
      const y = tableTop + 26 + slice.length * 22 + 14
      page.text('subtotal.label', 'Subtotal', 380, y, { size: 9.5, color: GRAY })
      page.text('subtotal', fmtMoney(o.subtotal), COL.amountR, y, { size: 9.5, align: 'right' })
      page.text('tax.label', o.taxLabel, 380, y + 18, { size: 9.5, color: GRAY })
      page.text('tax', fmtMoney(o.tax), COL.amountR, y + 18, { size: 9.5, align: 'right' })
      page.rule(376, y + 28, 547, y + 28, 0.7, 0.8)
      page.text('total.label', `Total (${o.currency})`, 380, y + 46, { size: 11, font: 'bold' })
      page.text('total', fmtMoney(o.statedTotal), COL.amountR, y + 46, { size: 11, font: 'bold', align: 'right' })
      page.block(6)
      o.notes?.forEach((note) =>
        page.text(note.id, note.text, note.x, note.y, {
          size: 11,
          font: 'italic',
          color: INK,
          kind: note.kind,
        }),
      )
    }
    page.block(7)
    page.text('footer', o.footer ?? 'This is a computer generated invoice.', 48, 806, { size: 7.5, color: GRAY })
    page.text('pageno', `Page ${p} of ${pageCount}`, 547, 806, { size: 7.5, color: GRAY, align: 'right' })
    pages.push(page.build())
  }

  return {
    key: o.key,
    filename: o.filename,
    documentType: o.documentType ?? 'invoice',
    pages,
    invoice: {
      vendor: { value: o.vendor, line: 'p1.vendor' },
      invoice_number: { value: o.number, line: 'p1.number' },
      invoice_date: o.missing?.invoice_date ? { value: null } : { value: o.date, line: 'p1.date' },
      currency: o.missing?.currency ? { value: null } : { value: o.currency, line: 'p1.currency' },
      subtotal: { value: o.subtotal, line: `p${lastPage}.subtotal` },
      tax_total: { value: o.tax, line: `p${lastPage}.tax` },
      total: { value: o.statedTotal, line: `p${lastPage}.total` },
      items,
    },
    warnings: o.warnings,
    extra: {
      buyer: { value: o.billTo[0], line: 'p1.billto.0' },
      ...(o.gstin ? { supplier_gstin: { value: o.gstin, line: 'p1.gstin' } } : {}),
      ...(o.reference && /invoice\s+([A-Z0-9/-]+)/i.test(o.reference)
        ? { original_invoice: { value: /invoice\s+([A-Z0-9/-]+)/i.exec(o.reference)![1], line: 'p1.reference' } }
        : {}),
      ...o.extra,
    },
  }
}

/* ------------------------------------------------------------------ */
/* Prose documents                                                     */
/* ------------------------------------------------------------------ */

interface Section {
  title: string
  clauses: Array<{ id: string; title: string; text: string }>
}

const GENERIC_CLAUSES: Array<[string, string]> = [
  ['General', 'The Provider shall perform its obligations under this Section with the skill, care and diligence expected of a competent logistics operator.'],
  ['Records', 'Each party shall keep complete and accurate records relating to this Section for not less than six (6) years and make them available on reasonable notice.'],
  ['Changes', 'Any change to the matters described in this Section must be agreed in writing through the change control procedure in Schedule 3.'],
  ['Cooperation', 'The Customer shall provide information and access reasonably required by the Provider to perform the Services described in this Section.'],
]

function proseDoc(key: string, filename: string, header: string, sections: Section[], opening: (page: Page) => number): DocSpec {
  const pages: SpecPage[] = sections.map((section, i) => {
    const pageNumber = i + 1
    const page = new Page(pageNumber)
    page.block(0)
    page.text('header', header, 50, 40, { size: 7.5, color: GRAY })
    page.rule(50, 48, 545, 48, 0.88, 0.5)
    let y = pageNumber === 1 ? opening(page) : 84
    page.block(1)
    page.text('heading', `${pageNumber}. ${section.title}`, 50, y, { size: 12.5, font: 'bold', kind: 'heading' })
    y += 24
    section.clauses.forEach((clause, k) => {
      page.block(2 + k)
      page.text(`${clause.id}.title`, `${pageNumber}.${k + 1}  ${clause.title}`, 50, y, { size: 10, font: 'bold' })
      y = page.para(clause.id, clause.text, 50, y + 15, 495, 10, 14.5) + 10
    })
    page.block(9)
    page.text('pageno', `Page ${pageNumber} of ${sections.length}`, 545, 806, { size: 7.5, color: GRAY, align: 'right' })
    return page.build()
  })
  return { key, filename, documentType: 'agreement', pages }
}

function agreement(): DocSpec {
  const titles = [
    'Parties and recitals',
    'Definitions and general terms',
    'Scope of services',
    'Service levels',
    'Temperature-controlled handling',
    'Collection and delivery windows',
    'Customer obligations',
    'Charges and invoicing',
    'Payment terms',
    'Fuel and surcharges',
    'Insurance',
    'Liability and limits',
    'Loss and damage to ambient goods',
    'Claims for temperature-controlled shipments',
    'Data loggers and evidence',
    'Subcontracting',
    'Confidentiality',
    'Data protection',
    'Force majeure',
    'Term and termination',
    'Consequences of termination',
    'Dispute resolution',
    'Notices',
    'Execution',
  ]
  const special: Record<number, Section['clauses']> = {
    2: [
      { id: 'c1', title: 'Definitions', text: '"Scheduled Delivery Date" means the delivery date stated in the booking confirmation. "Temperature-Controlled Shipment" means a consignment that must be kept between 2 and 8 degrees Celsius.' },
      { id: 'c2', title: 'Interpretation', text: 'Headings are for convenience only. A reference to a Schedule is to a schedule of this Agreement as amended from time to time.' },
      { id: 'c3', title: 'General claims', text: 'Unless a more specific provision of this Agreement applies, any claim for loss of or damage to goods must be notified in writing within fifteen (15) days of delivery.' },
    ],
    5: [
      { id: 'c1', title: 'Temperature range', text: 'The Provider shall keep Temperature-Controlled Shipments within the agreed range from collection until delivery and shall use calibrated data loggers.' },
      { id: 'c2', title: 'Excursions', text: 'Any temperature excursion longer than thirty (30) minutes must be logged and reported to the Customer within twenty-four (24) hours.' },
      { id: 'c3', title: 'Delays', text: 'Delays to temperature-controlled consignments are handled under Section 14. Service credits for late delivery are set out in Schedule 2.' },
    ],
    9: [
      { id: 'c1', title: 'Invoices', text: 'The Provider shall invoice monthly in arrears. Each invoice must reference the booking numbers to which it relates.' },
      { id: 'c2', title: 'Payment', text: 'The Customer shall pay each undisputed invoice within forty-five (45) days of receipt.' },
      { id: 'c3', title: 'Disputed amounts', text: 'The Customer may withhold a disputed amount if it notifies the Provider of the dispute before the due date with reasonable supporting detail.' },
    ],
    13: [
      { id: 'c1', title: 'Ambient goods', text: 'The Provider is liable for loss of or damage to ambient goods while in its custody, subject to the limits in Section 12.' },
      { id: 'c2', title: 'Notification', text: 'Claims for loss of or damage to ambient goods must be notified within fifteen (15) days of delivery, with photographs where available.' },
      { id: 'c3', title: 'Inspection', text: 'The Provider may inspect damaged ambient goods within ten (10) business days after a claim is notified.' },
    ],
    14: [
      { id: 'c1', title: 'Scope', text: 'This Section applies to every Temperature-Controlled Shipment and prevails over Section 2.3 and Section 13 to the extent of any inconsistency.' },
      { id: 'c2', title: 'Evidence', text: 'A claim must include the data-logger record for the consignment and the booking confirmation showing the Scheduled Delivery Date.' },
      { id: 'c3', title: 'Delayed temperature-controlled shipments', text: 'Claims arising from a delayed Temperature-Controlled Shipment must be notified in writing within thirty (30) days of the Scheduled Delivery Date. Claims notified after that period are waived.' },
    ],
  }
  const sections: Section[] = titles.map((title, i) => {
    const n = i + 1
    const clauses =
      special[n] ??
      GENERIC_CLAUSES.slice(0, 3).map(([clauseTitle, text], k) => ({
        id: `c${k + 1}`,
        title: `${clauseTitle}`,
        text: text.replace('this Section', `this Section ${n} (${title.toLowerCase()})`),
      }))
    return { title, clauses }
  })
  return proseDoc('cedar-agreement', 'vendor_agreement_24_pages.pdf', 'Master Logistics Services Agreement  |  Cedar Fulfilment Pvt Ltd and Polar Route Logistics LLP', sections, (page) => {
    page.block(0)
    page.text('doc.title', 'MASTER LOGISTICS SERVICES AGREEMENT', 50, 88, { size: 15, font: 'bold', kind: 'heading' })
    page.text('doc.parties', 'Between Cedar Fulfilment Pvt Ltd (the "Customer") and Polar Route Logistics LLP (the "Provider")', 50, 108, { size: 9.5, color: GRAY })
    page.text('doc.date', 'Dated 2 January 2024', 50, 122, { size: 9.5, color: GRAY })
    return 156
  })
}

function serviceNotice(): DocSpec {
  const p1 = new Page(1)
  p1.block(0)
  p1.text('title', 'COLD CHAIN SERVICE NOTICE', 50, 70, { size: 16, font: 'bold', kind: 'heading' })
  p1.text('ref', 'Ref: PRL/SN/2024/117   |   Issued by Polar Route Logistics LLP   |   Effective 1 April 2024', 50, 90, { size: 9, color: GRAY })
  p1.rule(50, 102, 545, 102)
  p1.block(1)
  p1.text('h1', 'Summary of changes', 50, 128, { size: 11.5, font: 'bold', kind: 'heading' })
  let y = p1.para('s1', 'From 1 April 2024 we are extending refrigerated capacity at the Bhiwandi cross-dock and introducing a new service credit for late temperature-controlled deliveries.', 50, 148, 495)
  p1.block(2)
  p1.text('h2', 'Service credits for late delivery', 50, y + 14, { size: 11.5, font: 'bold', kind: 'heading' })
  y = p1.para('s2', 'To request a service credit for a delayed temperature-controlled delivery, report the delay to your account manager within seven (7) days of delivery. Service credits are capped at 5% of the monthly charges.', 50, y + 34, 495)
  p1.block(3)
  p1.text('h3', 'Claims', 50, y + 14, { size: 11.5, font: 'bold', kind: 'heading' })
  y = p1.para('s3', 'Requesting a service credit does not replace a formal claim. Claims continue to be governed by the Master Logistics Services Agreement, which this notice does not amend.', 50, y + 34, 495)
  p1.block(4)
  p1.text('h4', 'Contacts', 50, y + 14, { size: 11.5, font: 'bold', kind: 'heading' })
  p1.para('s4', 'Cold chain desk: coldchain@polarroute.example  |  Escalations: operations director, Polar Route Logistics LLP.', 50, y + 34, 495)
  p1.block(9)
  p1.text('pageno', 'Page 1 of 2', 545, 806, { size: 7.5, color: GRAY, align: 'right' })

  const p2 = new Page(2)
  p2.block(0)
  p2.text('title', 'Incident log: March 2024', 50, 70, { size: 13, font: 'bold', kind: 'heading' })
  p2.block(1)
  p2.rect(46, 92, 503, 20, 0.955)
  const cols = [50, 120, 230, 330, 430]
  ;['Date', 'Booking', 'Lane', 'Delay (hrs)', 'Excursion'].forEach((h, i) =>
    p2.text(`th${i}`, h, cols[i], 106, { size: 8.5, font: 'bold', color: GRAY, kind: 'table' }),
  )
  const rows = [
    ['04-03-2024', 'BK-55120', 'BOM - PNQ', '6.5', 'None'],
    ['09-03-2024', 'BK-55188', 'BOM - NAG', '14.0', '2.1 C over, 40 min'],
    ['12-03-2024', 'BK-55231', 'BOM - GOI', '3.0', 'None'],
    ['18-03-2024', 'BK-55302', 'BOM - AMD', '22.5', '1.4 C over, 55 min'],
    ['21-03-2024', 'BK-55347', 'BOM - IDR', '0.0', 'None'],
    ['27-03-2024', 'BK-55410', 'BOM - HYD', '9.0', 'None'],
  ]
  rows.forEach((row, r) => {
    row.forEach((cellText, c) => p2.text(`r${r}.c${c}`, cellText, cols[c], 132 + r * 20, { size: 9, kind: 'table' }))
    p2.rule(50, 138 + r * 20, 545, 138 + r * 20, 0.92, 0.4)
  })
  p2.block(9)
  p2.text('pageno', 'Page 2 of 2', 545, 806, { size: 7.5, color: GRAY, align: 'right' })
  return { key: 'cedar-notice', filename: 'cold_chain_service_notice.pdf', documentType: 'notice', pages: [p1.build(), p2.build()] }
}

function receivingLog(): DocSpec {
  const p1 = new Page(1)
  p1.block(0)
  p1.text('title', 'RECEIVING REGISTER', 50, 90, { size: 18, font: 'bold', kind: 'heading' })
  p1.text('sub', 'Cedar Fulfilment Pvt Ltd  |  Bhiwandi DC  |  Week 14, 2024', 50, 112, { size: 10, color: GRAY })
  p1.text('note', 'Digital cover sheet. The following page is a scanned handwritten register.', 50, 140, { size: 9.5 })
  p1.block(9)
  p1.text('pageno', 'Page 1 of 2', 545, 806, { size: 7.5, color: GRAY, align: 'right' })

  const p2 = new Page(2)
  p2.block(0)
  p2.text('title', 'Receiving register (handwritten)', 50, 60, { size: 10, font: 'bold', color: GRAY })
  const entries = [
    ['02/04', 'Polar Route', 'BK-55488', '24 cartons chilled', 'OK - logger attached'],
    ['03/04', 'Polar Route', 'BK-55502', '18 cartons chilled', 'Late by 1 day'],
    ['04/04', 'Mehta Packaging', 'MP-2291', '400 shippers', 'OK'],
    ['05/04', 'Polar Route', 'BK-55531', '30 cartons frozen', 'Seal no. ???'],
  ]
  p2.block(1)
  entries.forEach((row, r) => {
    const y = 110 + r * 34
    ;[50, 100, 190, 270, 400].forEach((x, c) => {
      const cellText = row[c]
      const illegible = cellText.includes('???')
      p2.text(`r${r}.c${c}`, illegible ? 'Seal no. [illegible]' : cellText, x, y, {
        size: 11,
        font: 'italic',
        color: INK,
        kind: illegible ? 'illegible' : 'handwriting',
      })
    })
    p2.rule(50, y + 12, 545, y + 12, 0.85, 0.4)
  })
  p2.block(2)
  p2.text('sign', 'Checked - S. Kulkarni', 380, 300, { size: 12, font: 'italic', color: INK, kind: 'handwriting' })
  return {
    key: 'cedar-receiving',
    filename: 'mixed_packet_handwritten_receiving_log.pdf',
    documentType: 'register',
    pages: [p1.build(), p2.build()],
    warnings: [
      { code: 'illegible_region', message: 'Seal number on the 05/04 entry is illegible. Flagged for review; no value was guessed.', severity: 'warning', line: 'p2.r3.c4' },
      { code: 'handwriting', message: 'Page 2 is handwritten. Transcription confidence is lower; verify against the original.', severity: 'info', line: 'p2.title' },
    ],
  }
}

function registration(): DocSpec {
  const p = new Page(1)
  p.block(0)
  p.text('govt', 'Government of India  |  Goods and Services Tax', 50, 60, { size: 9, color: GRAY })
  p.text('title', 'Form GST REG-06: Registration Certificate', 50, 84, { size: 15, font: 'bold', kind: 'heading' })
  p.rule(50, 98, 545, 98)
  const rows: Array<[string, string, string]> = [
    ['gstin', 'Registration Number (GSTIN)', '24AABCH5521Q1ZS'],
    ['legal', 'Legal Name', 'Halden Steelworks Limited'],
    ['trade', 'Trade Name', 'Halden Steel'],
    ['constitution', 'Constitution of Business', 'Public Limited Company'],
    ['address', 'Principal Place of Business', 'Plot 14, GIDC Estate, Vapi, Gujarat 396195'],
    ['nature', 'Nature of Business Activity', 'Manufacturer; Factory / Manufacturing'],
    ['type', 'Type of Registration', 'Regular'],
    ['liability', 'Date of Liability', '01/07/2017'],
  ]
  p.block(1)
  rows.forEach(([id, label, value], i) => {
    const y = 130 + i * 30
    p.text(`${id}.label`, label, 50, y, { size: 9, color: GRAY })
    p.text(id, value, 240, y, { size: 10.5, font: id === 'gstin' || id === 'legal' ? 'bold' : 'regular' })
    p.rule(50, y + 10, 545, y + 10, 0.92, 0.4)
  })
  p.block(2)
  p.text('stamp', 'Digitally signed by the Goods and Services Tax Network', 50, 420, { size: 8.5, color: GRAY })
  p.text('scan', 'Scanned copy  |  quality: fair', 50, 806, { size: 7.5, color: GRAY })
  return {
    key: 'meridian-registration',
    filename: 'manufacturer_registration_scan.pdf',
    documentType: 'gst_registration',
    pages: [p.build()],
    scanned: true,
    recoveries: { 'p1.gstin': { original: '24AABCH5S21Q1ZS', strategy: 'digit crop' } },
    extra: {
      registrant: { value: 'Halden Steelworks Limited', line: 'p1.legal' },
      registrant_gstin: { value: '24AABCH5521Q1ZS', line: 'p1.gstin' },
    },
    warnings: [
      {
        code: 'ocr_review',
        message: 'Review digit crop OCR. Original 24AABCH5S21Q1ZS (58%), alternative 24AABCH5521Q1ZS (91%).',
        severity: 'info',
        line: 'p1.gstin',
        crop: true,
        cropText: '24AABCH5521Q1ZS',
      },
    ],
  }
}

function gstRegister(): DocSpec {
  const pages: SpecPage[] = []
  const cols = [50, 172, 262, 330, 410, 478]
  const headers = ['Supplier GSTIN', 'Invoice no.', 'Date', 'Taxable', 'IGST', 'Section']
  let n = 0
  for (let pn = 1; pn <= 6; pn++) {
    const p = new Page(pn)
    p.block(0)
    p.text('title', `GSTR-2B style register  |  Meridian Venue Works  |  Page ${pn}`, 50, 52, { size: 10, font: 'bold' })
    p.block(1)
    p.rect(46, 64, 503, 18, 0.955)
    headers.forEach((h, i) => p.text(`th${i}`, h, cols[i], 77, { size: 7.5, font: 'bold', color: GRAY, kind: 'table' }))
    for (let r = 0; r < 29 && n < 173; r++, n++) {
      const y = 96 + r * 24
      const section = n < 150 ? 'B2B' : n < 165 ? 'CDNR' : 'B2BA'
      const taxable = 18000 + ((n * 7919) % 90000)
      const row = [
        n % 3 === 0 ? '27AAKFK4417M1Z2' : n % 3 === 1 ? '27AADCR8812F1Z9' : '24AABCH5521Q1ZS',
        `INV-${String(4100 + n)}`,
        `${String((n % 28) + 1).padStart(2, '0')}-08-2024`,
        fmtMoney(taxable),
        fmtMoney(Math.round(taxable * 0.18 * 100) / 100),
        section,
      ]
      row.forEach((cellText, c) => p.text(`r${n}.c${c}`, cellText, cols[c], y, { size: 8, font: 'mono', kind: 'table' }))
    }
    pages.push(p.build())
  }
  return { key: 'meridian-register', filename: '04_GST_sectionwise_invoice_register.pdf', documentType: 'register', pages }
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

export function buildCatalogue(): Record<string, DocSpec> {
  const specs: DocSpec[] = [
    buildInvoice({
      key: 'juniper-steel',
      filename: 'steel_tax_invoice.pdf',
      vendor: 'Arkwright Steel Traders Pvt Ltd',
      vendorLines: ['Unit 7, Peenya Industrial Area, Bengaluru 560058', 'sales@arkwright-steel.example'],
      gstin: '29AAECA7731K1Z5',
      number: 'AST/24-25/1187',
      date: '14-08-2024',
      currency: 'INR',
      billTo: ['Juniper Transit Pvt Ltd', 'Depot 3, Hosur Road, Bengaluru 560068', 'GSTIN: 29AAGCJ4410P1Z3'],
      shipTo: ['Juniper Transit Workshop', 'Electronic City Phase 2, Bengaluru'],
      items: [
        { description: 'MS plate 10 mm IS 2062 E250', hsn: '7208', quantity: 12, unit: 58500, amount: 702000 },
        { description: 'HR coil 3 mm', hsn: '7208', quantity: 6, unit: 61200, amount: 367200 },
        { description: 'ISMC 100 channel', hsn: '7216', quantity: 40, unit: 4150, amount: 166000 },
        { description: 'Angle 50x50x6 mm', hsn: '7216', quantity: 60, unit: 1980, amount: 118800 },
        { description: 'Round bar EN8 32 mm', hsn: '7214', quantity: 25, unit: 3420, amount: 85500 },
        { description: 'Chequered plate 5 mm', hsn: '7208', quantity: 8, unit: 9850, amount: 78800 },
        { description: 'Flat bar 75x10 mm', hsn: '7211', quantity: 30, unit: 1460, amount: 43800 },
        { description: 'Square tube 40x40x2 mm', hsn: '7306', quantity: 45, unit: 1180, amount: 53100 },
        { description: 'Cutting and edge preparation', hsn: '9988', quantity: 1, unit: 12500, amount: 12500 },
        { description: 'Transport to site', hsn: '9965', quantity: 1, unit: 8500, amount: 8500 },
      ],
      rowsPerPage: 7,
      subtotal: 1636200,
      taxLabel: 'IGST 18%',
      tax: 294516,
      statedTotal: 1930716,
    }),
    buildInvoice({
      key: 'juniper-timber',
      filename: 'timber_handwritten_scan.pdf',
      vendor: 'Sal Forest Timber Co.',
      vendorLines: ['Survey 118, Mettupalayam Road, Coimbatore 641017'],
      gstin: '33ABQFS2290L1Z8',
      number: 'SFT-0932',
      date: '21-08-2024',
      currency: 'INR',
      billTo: ['Juniper Transit Pvt Ltd', 'Depot 3, Hosur Road, Bengaluru 560068'],
      items: [
        { description: 'Sal wood sleepers 2.5 m', hsn: '4406', quantity: 40, unit: 3200, amount: 128000, handwritten: false },
        { description: 'Teak planks 25 mm', hsn: '4407', quantity: 15, unit: 2900, amount: 43500 },
        { description: 'Wedges and packing pieces', hsn: '4421', quantity: null, unit: null, amount: 8000, quantityText: 'lot' },
      ],
      subtotal: 179500,
      taxLabel: 'GST 0% (exempt supply)',
      tax: 0,
      statedTotal: 184500,
      notes: [
        { id: 'hand1', text: 'Recd 38 sleepers only - 2 short. Hold Rs 5,000 - R.K.', kind: 'handwriting', x: 60, y: 520 },
        { id: 'hand2', text: '[illegible initials]', kind: 'illegible', x: 420, y: 556 },
      ],
      footer: 'Scanned copy with handwritten annotations.',
      warnings: [
        { code: 'total_mismatch', message: 'Displayed total 1,84,500.00 does not match the sum of extracted rows 1,79,500.00 (difference 5,000.00). Not corrected.', severity: 'warning', line: 'p1.total' },
        { code: 'handwritten_note', message: 'Handwritten note reports 38 sleepers received against 40 billed and a Rs 5,000 hold.', severity: 'info', line: 'p1.hand1' },
        { code: 'illegible_region', message: 'Initials next to the note are illegible. Flagged for review; no value was guessed.', severity: 'warning', line: 'p1.hand2', crop: true, cropText: 'R.K. / ?? 21/8' },
        { code: 'missing_value', message: 'Row 3 has no quantity or unit price (shown as "lot"). Kept empty rather than zero.', severity: 'info', line: 'p1.row2.desc' },
      ],
    }),
    buildInvoice({
      key: 'juniper-footwear',
      filename: 'safety_footwear_invoice.pdf',
      vendor: 'StrideSafe Footwear LLP',
      vendorLines: ['B-22, Leather Complex, Ambur, Tamil Nadu 635802'],
      gstin: '33AAOFS6618R1ZK',
      number: 'SSF/0457',
      date: '02-09-2024',
      currency: 'INR',
      billTo: ['Juniper Transit Pvt Ltd', 'Depot 3, Hosur Road, Bengaluru 560068'],
      items: [
        { description: 'Safety shoes S3, steel toe, size 7-11', hsn: '6403', quantity: 48, unit: 1450, amount: 69600 },
        { description: 'Safety gumboots, knee length', hsn: '6401', quantity: 12, unit: 980, amount: 11760 },
      ],
      subtotal: 81360,
      taxLabel: 'IGST 12%',
      tax: 9763.2,
      statedTotal: 91123.2,
      missing: { currency: true },
      warnings: [
        { code: 'missing_field', message: 'Currency is not printed on the invoice. Left empty; amounts appear to be INR but this was not assumed.', severity: 'info' },
      ],
    }),
    buildInvoice({
      key: 'meridian-steel',
      filename: 'steel_distributor_invoice.pdf',
      vendor: 'Kestrel Metals Distribution LLP',
      vendorLines: ['Gala 12, Taloja MIDC, Navi Mumbai 410208', 'Authorised distributor'],
      gstin: '27AAKFK4417M1Z2',
      number: 'KMD/24-25/0871',
      date: '12-08-2024',
      currency: 'INR',
      billTo: ['Meridian Venue Works Pvt Ltd', 'Hall C, Goregaon East, Mumbai 400063', 'GSTIN: 27AAHCM0021D1Z4'],
      extra: { manufacturer: { value: 'Halden Steelworks Ltd', line: 'p1.row0.desc' } },
      items: [
        { description: 'ISMB 200 beam - Mfr: Halden Steelworks Ltd', hsn: '7216', quantity: 24, unit: 15800, amount: 379200 },
        { description: 'ISMC 150 channel - Mfr: Halden Steelworks Ltd', hsn: '7216', quantity: 36, unit: 7400, amount: 266400 },
        { description: 'Base plates 300x300x16 mm', hsn: '7208', quantity: 48, unit: 2250, amount: 108000 },
        { description: 'Delivery and unloading', hsn: '9965', quantity: 1, unit: 14000, amount: 14000 },
      ],
      subtotal: 767600,
      taxLabel: 'CGST 9% + SGST 9%',
      tax: 138168,
      statedTotal: 905768,
    }),
    buildInvoice({
      key: 'meridian-credit',
      filename: 'credit_note_with_original_reference.pdf',
      title: 'CREDIT NOTE',
      documentType: 'credit_note',
      numberLabel: 'Credit Note No.',
      vendor: 'Kestrel Metals Distribution LLP',
      vendorLines: ['Gala 12, Taloja MIDC, Navi Mumbai 410208'],
      gstin: '27AAKFK4417M1Z2',
      number: 'KMD/CN/24-25/0192',
      date: '29-08-2024',
      currency: 'INR',
      reference: 'Against invoice KMD/24-25/0871 dated 12-08-2024',
      billTo: ['Meridian Venue Works Pvt Ltd', 'Hall C, Goregaon East, Mumbai 400063'],
      items: [{ description: 'Rate difference on ISMB 200 beam (24 nos)', hsn: '7216', quantity: 24, unit: 400, amount: 9600 }],
      subtotal: 9600,
      taxLabel: 'CGST 9% + SGST 9%',
      tax: 1728,
      statedTotal: 11328,
    }),
    registration(),
    gstRegister(),
    serviceNotice(),
    agreement(),
    receivingLog(),
    buildInvoice({
      key: 'harbor-packaging',
      filename: 'packaging_supplier_invoice.pdf',
      vendor: 'Mehta Packaging Industries',
      vendorLines: ['Plot 61, Sector 5, Bawana, Delhi 110039'],
      gstin: '07AAEFM3305C1ZQ',
      number: 'MPI/2291',
      date: '05-09-2024',
      currency: 'INR',
      billTo: ['Harbor Lane Foods LLP', 'Okhla Phase 1, New Delhi 110020'],
      items: [
        { description: '5-ply shipper cartons', hsn: '4819', quantity: 400, unit: 38, amount: 15200 },
        { description: 'BOPP tape 48 mm', hsn: '3919', quantity: 60, unit: 62, amount: 3720 },
      ],
      subtotal: 18920,
      taxLabel: 'IGST 18%',
      tax: 3405.6,
      statedTotal: 22325.6,
    }),
  ]
  return Object.fromEntries(specs.map((spec) => [spec.key, spec]))
}

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                   */
/* ------------------------------------------------------------------ */

export function renderSpecPdf(spec: DocSpec): Uint8Array {
  return buildPdf(
    spec.pages.map((page) => [
      ...page.decor,
      ...page.lines.map((line) => ({
        kind: 'text' as const,
        x: line.x,
        y: line.y,
        size: line.size,
        font: line.font,
        text: line.text,
        color: line.color,
      })),
    ]),
  )
}

export function findLine(spec: DocSpec, id: string): { line: SpecLine; page: number } | null {
  for (let i = 0; i < spec.pages.length; i++) {
    const line = spec.pages[i].lines.find((l) => l.id === id)
    if (line) return { line, page: i + 1 }
  }
  return null
}

export function lineBBox(line: SpecLine): BBox {
  return textBBox(line)
}

function union(boxes: BBox[]): BBox | null {
  if (!boxes.length) return null
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ]
}

/** Groups lines into reading-order regions: blocks top-down, table rows joined with " | ". */
export function pageRegions(page: SpecPage) {
  const blocks = new Map<number, SpecLine[]>()
  for (const line of page.lines) {
    const list = blocks.get(line.block) ?? []
    list.push(line)
    blocks.set(line.block, list)
  }
  const regions: Array<{ id: string; text: string; bbox: BBox | null; kind: string; lines: SpecLine[] }> = []
  const ordered = [...blocks.entries()].sort((a, b) => {
    const ay = Math.min(...a[1].map((l) => l.y))
    const by = Math.min(...b[1].map((l) => l.y))
    return a[0] - b[0] || ay - by
  })
  for (const [, lines] of ordered) {
    const rows = new Map<number, SpecLine[]>()
    for (const line of lines) {
      const key = Math.round(line.y / 4)
      const row = rows.get(key) ?? []
      row.push(line)
      rows.set(key, row)
    }
    for (const [, row] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
      row.sort((a, b) => a.x - b.x)
      const kinds = new Set(row.map((l) => l.kind))
      const kind = kinds.has('illegible') ? 'illegible' : kinds.has('handwriting') ? 'handwriting' : kinds.has('table') ? 'table' : kinds.has('heading') ? 'heading' : 'text'
      regions.push({
        id: row[0].id,
        text: row.map((l) => l.text).join(row.length > 1 && kind === 'table' ? ' | ' : '   '),
        bbox: union(row.map(lineBBox)),
        kind,
        lines: row,
      })
    }
  }
  return regions
}

/* ------------------------------------------------------------------ */
/* Wire format (mirrors the backend's Extraction schema)               */
/* ------------------------------------------------------------------ */

/** Amounts as the backend's parser prints them: plain decimals, no grouping. */
function wireAmount(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toFixed(2)
}

/**
 * Paints a small scan-like crop for a warning. The backend sends a JPEG crop
 * of the flagged region; mock mode draws the text instead.
 */
function mockCrop(text: string, italic: boolean): string | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const scale = 2
  canvas.width = Math.min(560, 24 + text.length * 9) * scale
  canvas.height = 34 * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(scale, scale)
  ctx.fillStyle = '#efece4'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.filter = 'blur(0.5px)'
  ctx.fillStyle = italic ? '#1c3385' : '#2b2b2b'
  ctx.font = `${italic ? 'italic ' : 'bold '}15px ${italic ? 'cursive' : 'monospace'}`
  ctx.fillText(text, 12, 22)
  return canvas.toDataURL('image/jpeg', 0.85)
}

type WireLine = {
  document_id: string
  page: number
  bbox: BBox | null
  anchor: string
  text: string
  cells: string[]
  confidence: number | null
  obscured: boolean
  engine: string | null
  preprocessing: string[] | null
  recovery_attempts: number
  original_ocr: string | null
}

/** Builds the extraction payload in the backend's schema (see openapi.json: Extraction). */
export function specToExtraction(spec: DocSpec, documentId: string) {
  const source = (lineId?: string) => {
    if (!lineId) return null
    const found = findLine(spec, lineId)
    return found ? { document_id: documentId, page: found.page, bbox: lineBBox(found.line), anchor: found.line.text } : null
  }

  const pages = spec.pages.map((page, index) => {
    const n = index + 1
    const regions = pageRegions(page)
    const lines: WireLine[] = regions.map((region) => {
      const cells = region.kind === 'table' ? region.lines.map((l) => l.text) : [region.lines.map((l) => l.text).join('   ')]
      const text = cells.join(' | ')
      const recovery = region.lines.map((l) => spec.recoveries?.[l.id]).find(Boolean)
      const handwritten = region.kind === 'handwriting'
      const ocr = spec.scanned || handwritten || region.kind === 'illegible'
      return {
        document_id: documentId,
        page: n,
        bbox: region.bbox,
        anchor: text,
        text,
        cells,
        // Native text has no confidence; OCR engines report a percentage.
        confidence: !ocr ? null : handwritten ? 61 : region.kind === 'illegible' ? 22 : recovery ? 58 : 93,
        obscured: region.kind === 'illegible',
        engine: ocr ? 'tesseract' : null,
        preprocessing: ocr ? ['grayscale', 'deskew', ...(recovery ? [recovery.strategy] : [])] : null,
        recovery_attempts: recovery ? 1 : 0,
        original_ocr: recovery?.original ?? null,
      }
    })
    const tables: Array<{ header: WireLine; rows: WireLine[] }> = []
    let current: { header: WireLine; rows: WireLine[] } | null = null
    regions.forEach((region, i) => {
      if (region.kind === 'table' && lines[i].cells.length >= 3) {
        if (!current || region.lines.every((l) => l.font === 'bold')) {
          current = { header: lines[i], rows: [] }
          tables.push(current)
        } else current.rows.push(lines[i])
      } else current = null
    })
    const method = spec.scanned ? 'ocr' : lines.some((l) => l.engine) ? 'mixed' : 'native'
    return {
      page: n,
      method,
      text: lines.map((l) => l.text).join('\n'),
      lines,
      tables: tables.filter((t) => t.rows.length),
      quality: method === 'native' ? null : { blur: 612.4, contrast: 54.8, illumination: 38.2, width: 1654, height: 2339 },
    }
  })

  // Invoice: keys appear only when a value was located on a line, as in the backend parser.
  const invoice: Record<string, unknown> = { sources: {}, line_items: [] }
  const sources: Record<string, ReturnType<typeof source>> = {}
  const put = (key: string, value: string | null, lineId?: string) => {
    const src = source(lineId)
    if (value === null || value === '' || !src) return
    invoice[key] = value
    sources[key] = src
  }
  const inv = spec.invoice
  if (inv) {
    const text = (f: FieldSpec) => (f.value === null ? null : String(f.raw ?? f.value))
    const amount = (f: FieldSpec) => (typeof f.value === 'number' ? wireAmount(f.value) : null)
    put('vendor', text(inv.vendor), inv.vendor.line)
    put('invoice_number', text(inv.invoice_number), inv.invoice_number.line)
    put('date', text(inv.invoice_date), inv.invoice_date.line)
    put('currency', text(inv.currency), inv.currency.line)
    put('subtotal', amount(inv.subtotal), inv.subtotal.line)
    put('tax', amount(inv.tax_total), inv.tax_total.line)
    put('total', amount(inv.total), inv.total.line)
    invoice.line_items = inv.items.map((item) => {
      const found = item.lineIds.map((id) => findLine(spec, id)).filter((x): x is NonNullable<typeof x> => !!x)
      return {
        document_id: documentId,
        page: found[0]?.page ?? 1,
        bbox: union(found.map((f) => lineBBox(f.line))),
        anchor: found.map((f) => f.line.text).join(' | '),
        description: item.description ?? '',
        quantity: item.quantity === null ? null : String(item.quantity),
        unit_price: wireAmount(item.unit_price),
        amount: wireAmount(item.amount),
      }
    })
    const amounts = inv.items.map((item) => item.amount)
    if (amounts.length && amounts.every((a): a is number => a !== null)) {
      const rowSum = amounts.reduce((sum, a) => sum + a, 0)
      invoice.row_sum = wireAmount(rowSum)
      if (typeof inv.total.value === 'number') {
        const tax = typeof inv.tax_total.value === 'number' ? inv.tax_total.value : 0
        invoice.difference = wireAmount(Math.round((inv.total.value - rowSum - tax) * 100) / 100)
      }
    }
  }
  for (const [key, field] of Object.entries(spec.extra ?? {})) put(key, String(field.value ?? ''), field.line)
  invoice.sources = sources
  invoice.fields = Object.fromEntries(Object.entries(sources).map(([key, src]) => [key, { ...src, value: invoice[key] }]))

  const warnings = (spec.warnings ?? []).map((w) => {
    const src = source(w.line)
    const crop = w.crop && src ? mockCrop(w.cropText ?? src.anchor, findLine(spec, w.line!)?.line.kind === 'handwriting') : null
    return {
      document_id: documentId,
      page: src?.page ?? 1,
      bbox: src?.bbox ?? null,
      anchor: src?.anchor ?? '',
      message: w.message,
      ...(crop ? { crop } : {}),
    }
  })

  return { document_id: documentId, pages, invoice, warnings }
}
