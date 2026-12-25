// The quotation PDF sent back to the CellMate chat (docs/chat-quotes.md). Made on the server from the quote part
// (Sales → Quick Quote): the part, the operations, the price per piece and the total for every quantity the
// requester asked for. Never any internal cost, margin or machine rate.
// The standard PDF fonts have no rupee sign, so amounts are written "Rs.".
import PDFDocument from 'pdfkit'

export interface QuoteBreak {
  qty: number
  /** Price per piece (excl. GST) */
  price: number
  piecesTotal: number
  oneTimeTotal: number
  /** Pieces + one-time charges (excl. GST) */
  total: number
  gstAmount: number
  grandTotal: number
}

export interface PdfQuote {
  requestNo: string
  quoteNo: string
  revision: number
  date: Date
  validityDays: number
  preview?: boolean
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
  customerName: string
  requestedByName: string | null
  part: { name: string; partNo: string | null; drawingNo: string | null; material: string | null }
  operations: string[]
  breaks: QuoteBreak[]
  oneTimeCharges: { name: string; amount: number }[]
  gstPct: number
  notes: string | null
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
/** Indian digit grouping (12,34,567.00) */
export const rs = (v: number) => `Rs. ${(Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dateFmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/**
 * The totals for each quantity: the price per piece is the same at every quantity (setup is not in the piece price —
 * the shop's rule), the one-time charges are paid once, GST on the whole.
 */
export const quoteBreaks = (price: number, quantities: number[], oneTimeTotal: number, gstPct: number): QuoteBreak[] =>
  [...new Set(quantities.map((q) => Math.max(1, Math.floor(q))))].sort((a, b) => a - b).map((qty) => {
    const piecesTotal = r2(price * qty)
    const total = r2(piecesTotal + oneTimeTotal)
    const gstAmount = r2(total * gstPct / 100)
    return { qty, price: r2(price), piecesTotal, oneTimeTotal: r2(oneTimeTotal), total, gstAmount, grandTotal: r2(total + gstAmount) }
  })

/** "Quotation-CQ-26-00001-R1.pdf" — never trust what ends up in a header */
export const quotePdfName = (requestNo: string, revision: number) => `Quotation-${requestNo.replace(/[^A-Za-z0-9._-]/g, '_')}-R${revision}.pdf`

const MARGIN = 40
const GREY = '#64748b'
const LINE = '#cbd5e1'

export const buildQuotePdf = (q: PdfQuote, opts: { compress?: boolean } = {}): Promise<Buffer> => new Promise((resolve, reject) => {
  const doc = new PDFDocument({
    size: 'A4', margin: MARGIN, compress: opts.compress ?? true,
    info: { Title: `Quotation ${q.requestNo} Rev ${q.revision}`, Author: q.company.name ?? undefined },
  })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  doc.on('end', () => resolve(Buffer.concat(chunks)))
  doc.on('error', reject)

  const right = doc.page.width - MARGIN
  const width = right - MARGIN
  const c = q.company

  // Header: the shop on the left, the document on the right
  const top = doc.y
  doc.font('Helvetica-Bold').fontSize(15).text(c.name ?? '', MARGIN, top, { width: width - 190 })
  doc.font('Helvetica').fontSize(8.5)
  if (c.address) doc.text(c.address, { width: width - 190 })
  const contact = [c.phone, c.email].filter(Boolean).join('  |  ')
  if (contact) doc.text(contact, { width: width - 190 })
  if (c.gstNumber) doc.font('Helvetica-Bold').text(`GSTIN: ${c.gstNumber}`, { width: width - 190 })
  const leftBottom = doc.y

  doc.font('Helvetica-Bold').fontSize(14).text(q.preview ? 'QUOTATION (PREVIEW)' : 'QUOTATION', right - 180, top, { width: 180, align: 'right' })
  doc.font('Helvetica').fontSize(9)
  doc.text(`${q.requestNo}  Rev ${q.revision}`, { width: 180, align: 'right' })
  doc.text(`Date: ${dateFmt(q.date)}`, { width: 180, align: 'right' })
  doc.text(`Valid till: ${dateFmt(new Date(q.date.getTime() + q.validityDays * 86_400_000))}`, { width: 180, align: 'right' })
  doc.fillColor(GREY).text(`Ref. ${q.quoteNo}`, { width: 180, align: 'right' }).fillColor('black')

  let y = Math.max(leftBottom, doc.y) + 8
  doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(1.5).stroke()
  y += 10

  // To / part
  const half = width / 2 - 10
  doc.font('Helvetica-Bold').fontSize(8).fillColor(GREY).text('TO', MARGIN, y).fillColor('black')
  doc.font('Helvetica-Bold').fontSize(11).text(q.customerName, { width: half })
  if (q.requestedByName) doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(`Asked by ${q.requestedByName}`, { width: half }).fillColor('black')
  const toEnd = doc.y

  const px = MARGIN + width / 2 + 10
  doc.font('Helvetica-Bold').fontSize(8).fillColor(GREY).text('PART', px, y).fillColor('black')
  doc.font('Helvetica-Bold').fontSize(11).text(q.part.name, px, doc.y, { width: half })
  doc.font('Helvetica').fontSize(8.5)
  const facts: [string, string | null][] = [['Part no.', q.part.partNo], ['Drawing', q.part.drawingNo], ['Material', q.part.material]]
  for (const [label, value] of facts) {
    if (value) doc.font('Helvetica-Bold').text(`${label}: `, px, doc.y, { continued: true, width: half }).font('Helvetica').text(value)
  }
  y = Math.max(toEnd, doc.y) + 12

  if (q.operations.length) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor(GREY).text('OPERATIONS', MARGIN, y).fillColor('black')
    doc.font('Helvetica').fontSize(8.5).text(q.operations.map((o, i) => `${i + 1}. ${o}`).join('    '), MARGIN, doc.y, { width })
    y = doc.y + 12
  }

  // Price table: one row per quantity
  const cols = [
    { label: 'Quantity', x: MARGIN, w: 70, align: 'left' as const },
    { label: 'Price / piece', x: MARGIN + 70, w: 90, align: 'right' as const },
    { label: 'Pieces', x: MARGIN + 160, w: 95, align: 'right' as const },
    { label: 'One-time', x: MARGIN + 255, w: 80, align: 'right' as const },
    { label: `GST ${q.gstPct}%`, x: MARGIN + 335, w: 80, align: 'right' as const },
    { label: 'Total', x: MARGIN + 415, w: width - 415, align: 'right' as const },
  ]
  doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(1.2).stroke()
  doc.font('Helvetica-Bold').fontSize(8.5)
  for (const col of cols) doc.text(col.label, col.x, y + 5, { width: col.w, align: col.align, lineBreak: false })
  y += 19
  doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(1.2).stroke()
  y += 5
  for (const b of q.breaks) {
    const cells = [`${b.qty.toLocaleString('en-IN')} pcs`, rs(b.price), rs(b.piecesTotal), b.oneTimeTotal ? rs(b.oneTimeTotal) : '-', rs(b.gstAmount), rs(b.grandTotal)]
    doc.font('Helvetica').fontSize(9)
    cols.forEach((col, i) => doc.font(i === 1 || i === 5 ? 'Helvetica-Bold' : 'Helvetica').text(cells[i], col.x, y, { width: col.w, align: col.align, lineBreak: false }))
    y += 16
    doc.moveTo(MARGIN, y - 3).lineTo(right, y - 3).lineWidth(0.3).strokeColor(LINE).stroke().strokeColor('black')
  }
  y += 6

  if (q.oneTimeCharges.length) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor(GREY).text('ONE-TIME CHARGES (ONCE PER ORDER)', MARGIN, y).fillColor('black')
    doc.font('Helvetica').fontSize(8.5)
    for (const ch of q.oneTimeCharges) doc.text(`${ch.name}: ${rs(ch.amount)}`, MARGIN, doc.y, { width })
    y = doc.y + 10
  }

  doc.font('Helvetica').fontSize(8.5).fillColor(GREY)
    .text(`Prices in Indian rupees. The total includes GST at ${q.gstPct}%. Valid for ${q.validityDays} days from the date above.`, MARGIN, y, { width })
    .fillColor('black')
  if (q.notes) doc.moveDown(0.6).font('Helvetica-Bold').text('Notes', { width }).font('Helvetica').text(q.notes, { width })

  // Signature
  const signY = Math.min(doc.y + 40, doc.page.height - MARGIN - 70)
  doc.font('Helvetica').fontSize(8.5).text(`For ${c.name ?? ''}`, right - 220, signY, { width: 220, align: 'right' })
  doc.moveTo(right - 150, signY + 44).lineTo(right, signY + 44).lineWidth(0.5).stroke()
  doc.text('Authorised signatory', right - 150, signY + 48, { width: 150, align: 'center' })
  doc.end()
})
