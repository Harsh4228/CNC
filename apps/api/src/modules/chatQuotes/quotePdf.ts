// The quotation PDF sent back to the CellMate chat (docs/chat-quotes.md). Made on the server from the quote part
// (Sales → Quick Quote) on the company's letterhead (Admin → Company settings: document logo, address, GSTIN; Sales →
// Quote settings: terms): the part, HSN / SAC, the price per piece and the totals for every quantity the requester
// asked for, who supplies the material (with material / job work), the terms and the signatory. Never any internal
// cost, margin, machine rate or estimate note.
// The standard PDF fonts have no rupee sign, so amounts are written "Rs.".
import PDFDocument from 'pdfkit'
import { GST_STATE_CODES } from '@/utils/gstin'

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

export interface QuoteTermsText {
  payment: string | null
  delivery: string | null
  freight: string | null
  /** One per line (Sales → Quote settings → other terms) */
  other: string[]
}

export interface PdfQuote {
  requestNo: string
  quoteNo: string
  revision: number
  date: Date
  validityDays: number
  preview?: boolean
  company: {
    name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null
    /** The document logo as PNG / JPEG bytes (other formats are not printed) */
    logo?: Buffer | null
  }
  customerName: string
  requestedByName: string | null
  /** When the enquiry came in (CellMate) */
  enquiryDate?: Date | null
  part: { name: string; partNo: string | null; drawingNo: string | null; drawingRevision?: string | null; material: string | null }
  /** WITH_MATERIAL (our supply, in the price) or JOB_WORK (the customer's material, free of cost); default WITH_MATERIAL */
  supply?: 'WITH_MATERIAL' | 'JOB_WORK'
  /** Job work: the input piece the customer sends, e.g. "Ø65 × 90 mm round bar" */
  inputPiece?: string | null
  /** HSN (goods) or SAC (job work) printed on the line */
  hsn?: string | null
  /** The date the requester needs the parts (YYYY-MM-DD) */
  neededBy?: string | null
  operations: string[]
  breaks: QuoteBreak[]
  oneTimeCharges: { name: string; amount: number }[]
  gstPct: number
  notes: string | null
  terms?: QuoteTermsText | null
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
/** Indian digit grouping (12,34,567.00) */
export const rs = (v: number) => `Rs. ${money(v)}`
const money = (v: number) => (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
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

// ── Amount in words (Indian system: thousand, lakh, crore) ───────────────────────────────────────────────────────

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const below100 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`)
const below1000 = (n: number) => {
  const h = Math.floor(n / 100), rest = n % 100
  return [h ? `${ONES[h]} Hundred` : '', rest ? below100(rest) : ''].filter(Boolean).join(' ')
}
const wholeInWords = (n: number): string => {
  if (n === 0) return 'Zero'
  const parts: string[] = []
  const crore = Math.floor(n / 1e7)
  if (crore) parts.push(`${wholeInWords(crore)} Crore`)
  const lakh = Math.floor((n % 1e7) / 1e5)
  if (lakh) parts.push(`${below100(lakh)} Lakh`)
  const thousand = Math.floor((n % 1e5) / 1000)
  if (thousand) parts.push(`${below100(thousand)} Thousand`)
  const rest = n % 1000
  if (rest) parts.push(below1000(rest))
  return parts.join(' ')
}
/** "Rupees One Lakh Forty Eight Thousand Nine Hundred Seventy Five and Paise Fifty Only" */
export const amountInWords = (amount: number): string => {
  const paiseTotal = Math.round(Math.max(0, Number(amount) || 0) * 100)
  const rupees = Math.floor(paiseTotal / 100), paise = paiseTotal % 100
  return `Rupees ${wholeInWords(rupees)}${paise ? ` and Paise ${below100(paise)}` : ''} Only`
}

/** PAN and state from a GSTIN (characters 3–12 are the PAN; the first two the state code) */
export const gstinFacts = (gstin: string | null | undefined) => {
  const g = (gstin ?? '').trim().toUpperCase()
  if (g.length !== 15) return { pan: null, state: null, stateCode: null }
  const code = g.slice(0, 2)
  return { pan: g.slice(2, 12), state: GST_STATE_CODES[code] ?? null, stateCode: code }
}

/** A logo stored as a data URL (Admin → Company settings), as bytes pdfkit can print: PNG or JPEG only */
export const logoBytes = (dataUrl: string | null | undefined): Buffer | null => {
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl ?? '')
  if (!m) return null
  const b = Buffer.from(m[2], 'base64')
  const png = b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  return png || jpeg ? b : null
}

/** The terms printed, numbered: price basis, taxes, payment, delivery, validity, then the company's other terms */
export function termLines(q: Pick<PdfQuote, 'terms' | 'gstPct' | 'validityDays' | 'date' | 'neededBy' | 'supply'>): string[] {
  const t = q.terms
  const validTill = dateFmt(new Date(q.date.getTime() + q.validityDays * 86_400_000))
  const jobWork = q.supply === 'JOB_WORK'
  const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)
  const lines = [
    `Price basis: ${sentence(t?.freight?.trim() || 'Ex-works. Packing and freight extra at actuals')}`,
    `Taxes: GST @ ${q.gstPct}% extra as applicable (CGST + SGST within the state, IGST outside).`,
    t?.payment?.trim() ? `Payment: ${sentence(t.payment.trim())}` : null,
    `Delivery: ${sentence(t?.delivery?.trim() || 'As agreed on the purchase order')}${q.neededBy ? ` Required by you: ${dateFmt(new Date(`${q.neededBy}T00:00:00+05:30`))}.` : ''}`,
    `Validity: this offer is valid for ${q.validityDays} days, till ${validTill}.`,
    jobWork ? 'Job work: send the material with your delivery challan; finished parts are returned with our job-work challan and invoice for the machining.' : null,
    // GST is stated above: the company's own "GST extra" line is not repeated
    ...(t?.other ?? []).map((l) => l.trim()).filter((l) => l && !/^gst\b/i.test(l)),
  ]
  return lines.filter((l): l is string => !!l)
}

// ── Layout ───────────────────────────────────────────────────────────────────────────────────────────────────────

const MARGIN = 36
const INK = '#0f172a'
const GREY = '#64748b'
const LINE = '#94a3b8'
const SHADE = '#f1f5f9'
const FOOTER_H = 28

export const buildQuotePdf = (q: PdfQuote, opts: { compress?: boolean } = {}): Promise<Buffer> => new Promise((resolve, reject) => {
  const doc = new PDFDocument({
    size: 'A4', margin: MARGIN, compress: opts.compress ?? true, bufferPages: true,
    info: { Title: `Quotation ${q.requestNo} Rev ${q.revision}`, Author: q.company.name ?? undefined },
  })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  doc.on('end', () => resolve(Buffer.concat(chunks)))
  doc.on('error', reject)

  const left = MARGIN
  const right = doc.page.width - MARGIN
  const width = right - left
  const bottom = () => doc.page.height - MARGIN - FOOTER_H
  const c = q.company
  const jobWork = q.supply === 'JOB_WORK'
  const facts = gstinFacts(c.gstNumber)
  let y = MARGIN

  /** A new page when `h` points do not fit */
  const room = (h: number) => {
    if (y + h > bottom()) { doc.addPage(); y = MARGIN }
  }
  const label = (text: string, x: number, at: number, w: number) =>
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GREY).text(text.toUpperCase(), x, at, { width: w, characterSpacing: 0.4 }).fillColor(INK)

  // ── Letterhead ──
  let textX = left
  if (c.logo) {
    try {
      doc.image(c.logo, left, y, { fit: [110, 56], valign: 'center' })
      textX = left + 122
    } catch { /* a logo pdfkit cannot read is left out */ }
  }
  const headW = right - textX
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(17).text(c.name ?? '', textX, y, { width: headW })
  doc.font('Helvetica').fontSize(8.5).fillColor('#334155')
  if (c.address) doc.text(c.address, textX, doc.y + 1, { width: headW })
  const contact = [c.phone ? `Phone: ${c.phone}` : null, c.email ? `Email: ${c.email}` : null].filter(Boolean).join('   |   ')
  if (contact) doc.text(contact, textX, doc.y + 1, { width: headW })
  const tax = [c.gstNumber ? `GSTIN: ${c.gstNumber.toUpperCase()}` : null, facts.pan ? `PAN: ${facts.pan}` : null,
    facts.state ? `State: ${facts.state} (${facts.stateCode})` : null].filter(Boolean).join('   |   ')
  if (tax) doc.font('Helvetica-Bold').fillColor(INK).text(tax, textX, doc.y + 1, { width: headW })
  y = Math.max(doc.y, MARGIN + (c.logo ? 56 : 0)) + 8
  doc.moveTo(left, y).lineTo(right, y).lineWidth(2).strokeColor(INK).stroke()
  doc.moveTo(left, y + 3).lineTo(right, y + 3).lineWidth(0.5).stroke()
  y += 12

  // ── Title ──
  doc.font('Helvetica-Bold').fontSize(14).fillColor(INK)
    .text(q.preview ? 'QUOTATION  (PREVIEW - NOT SENT)' : 'QUOTATION', left, y, { width, align: 'center', characterSpacing: 1.5 })
  y = doc.y + 8

  // ── To / quotation details (boxed, two columns) ──
  const half = width / 2
  const boxTop = y
  const pad = 8
  label('To', left + pad, y + pad, half - 2 * pad)
  doc.font('Helvetica-Bold').fontSize(11).text(q.customerName, left + pad, doc.y + 2, { width: half - 2 * pad })
  if (q.requestedByName) doc.font('Helvetica').fontSize(8.5).text(`Kind attn.: ${q.requestedByName}`, left + pad, doc.y + 2, { width: half - 2 * pad })
  const toEnd = doc.y

  const details: [string, string][] = [
    ['Quotation no.', `${q.requestNo} / Rev ${q.revision}`],
    ['Date', dateFmt(q.date)],
    ['Valid till', dateFmt(new Date(q.date.getTime() + q.validityDays * 86_400_000))],
    ['Your enquiry', `Through CellMate${q.enquiryDate ? `, ${dateFmt(q.enquiryDate)}` : ''}`],
    ['Our ref.', q.quoteNo],
  ]
  let dy = y + pad
  const lx = left + half + pad, lw = 78, vx = lx + lw, vw = half - lw - 2 * pad
  for (const [k, v] of details) {
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(k, lx, dy, { width: lw })
    doc.font('Helvetica-Bold').fillColor(INK).text(v, vx, dy, { width: vw })
    dy = doc.y + 3
  }
  const boxBottom = Math.max(toEnd, dy) + pad - 2
  doc.rect(left, boxTop, width, boxBottom - boxTop).lineWidth(0.8).strokeColor(LINE).stroke()
  doc.moveTo(left + half, boxTop).lineTo(left + half, boxBottom).stroke()
  y = boxBottom + 12

  // ── Subject and opening ──
  const supplyText = jobWork ? 'job work - material supplied by you' : 'with material'
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(`Sub: Quotation for CNC machining of ${q.part.name} (${supplyText})`, left, y, { width })
  doc.font('Helvetica').fontSize(9).text('Dear Sir / Madam,', left, doc.y + 6, { width })
  doc.text('Thank you for your enquiry. We are pleased to quote our best price as under:', left, doc.y + 2, { width })
  y = doc.y + 8

  // ── Item table: one row per quantity; the first carries the part's description ──
  const cols = [
    { label: 'Sr.', w: 26, align: 'center' as const },
    { label: 'Description', w: 0, align: 'left' as const },
    { label: jobWork ? 'SAC' : 'HSN', w: 50, align: 'center' as const },
    { label: 'Qty', w: 52, align: 'right' as const },
    { label: 'Unit', w: 30, align: 'center' as const },
    { label: 'Rate (Rs.)', w: 70, align: 'right' as const },
    { label: 'Amount (Rs.)', w: 82, align: 'right' as const },
  ]
  cols[1].w = width - cols.reduce((s, col) => s + col.w, 0)
  const xs = cols.reduce<number[]>((acc, col, i) => [...acc, i ? acc[i - 1] + cols[i - 1].w : left], [])
  const cell = 4

  const header = () => {
    doc.rect(left, y, width, 18).fillColor(SHADE).fill().fillColor(INK)
    doc.font('Helvetica-Bold').fontSize(8)
    cols.forEach((col, i) => doc.text(col.label, xs[i] + cell, y + 5, { width: col.w - 2 * cell, align: col.align, lineBreak: false }))
    doc.rect(left, y, width, 18).lineWidth(0.8).strokeColor(LINE).stroke()
    y += 18
  }

  const description = [
    { bold: true, text: q.part.name },
    q.part.partNo ? { text: `Part no.: ${q.part.partNo}` } : null,
    q.part.drawingNo ? { text: `Drawing no.: ${q.part.drawingNo}${q.part.drawingRevision ? `  Rev ${q.part.drawingRevision}` : ''}` } : null,
    q.part.material ? { text: `Material: ${q.part.material}${jobWork ? ' (supplied by you)' : ''}` } : null,
    { text: jobWork ? 'Machining charges only (job work)' : 'Complete part including material' },
    q.operations.length ? { text: `Operations: ${q.operations.join(', ')}` } : null,
  ].filter((l): l is { bold?: boolean; text: string } => !!l)

  room(60)
  header()
  q.breaks.forEach((b, i) => {
    const lines = i === 0 ? description : [{ text: 'Same as above - quantity option' }]
    doc.fontSize(8.5)
    const descH = lines.reduce((h, l) => h + doc.font(l.bold ? 'Helvetica-Bold' : 'Helvetica').heightOfString(l.text, { width: cols[1].w - 2 * cell }) + 1, 0)
    const rowH = Math.max(18, descH + 2 * cell)
    if (y + rowH > bottom()) { doc.addPage(); y = MARGIN; header() }
    const cells = [String(i + 1), '', i === 0 ? (q.hsn ?? '-') : '', b.qty.toLocaleString('en-IN'), 'Nos', money(b.price), money(b.piecesTotal)]
    cols.forEach((col, ci) => {
      if (ci === 1) return
      doc.font(ci === 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(INK)
        .text(cells[ci], xs[ci] + cell, y + cell, { width: col.w - 2 * cell, align: col.align, lineBreak: false })
    })
    let ly = y + cell
    for (const l of lines) {
      doc.font(l.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(l.bold ? INK : '#334155').text(l.text, xs[1] + cell, ly, { width: cols[1].w - 2 * cell })
      ly = doc.y + 1
    }
    doc.fillColor(INK).rect(left, y, width, rowH).lineWidth(0.8).strokeColor(LINE).stroke()
    for (let ci = 1; ci < cols.length; ci++) doc.moveTo(xs[ci], y).lineTo(xs[ci], y + rowH).stroke()
    y += rowH
  })
  y += 10

  // ── Totals for each quantity ──
  const tcols = [
    { label: 'Quantity', w: 0, align: 'left' as const },
    { label: 'Parts', w: 88, align: 'right' as const },
    { label: 'One-time', w: 78, align: 'right' as const },
    { label: 'Taxable value', w: 88, align: 'right' as const },
    { label: `GST @ ${q.gstPct}%`, w: 78, align: 'right' as const },
    { label: 'Grand total', w: 96, align: 'right' as const },
  ]
  tcols[0].w = width - tcols.reduce((s, col) => s + col.w, 0)
  const txs = tcols.reduce<number[]>((acc, col, i) => [...acc, i ? acc[i - 1] + tcols[i - 1].w : left], [])
  room(40 + q.breaks.length * 16)
  label('Order value', left, y, width)
  y = doc.y + 3
  doc.rect(left, y, width, 16).fillColor(SHADE).fill().fillColor(INK)
  doc.font('Helvetica-Bold').fontSize(8)
  tcols.forEach((col, i) => doc.text(col.label, txs[i] + cell, y + 4, { width: col.w - 2 * cell, align: col.align, lineBreak: false }))
  y += 16
  for (const b of q.breaks) {
    room(16)
    const cells = [`${b.qty.toLocaleString('en-IN')} Nos`, money(b.piecesTotal), b.oneTimeTotal ? money(b.oneTimeTotal) : '-', money(b.total), money(b.gstAmount), money(b.grandTotal)]
    tcols.forEach((col, i) => doc.font(i === 5 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5)
      .text(cells[i], txs[i] + cell, y + 4, { width: col.w - 2 * cell, align: col.align, lineBreak: false }))
    doc.moveTo(left, y + 16).lineTo(right, y + 16).lineWidth(0.4).strokeColor(LINE).stroke()
    y += 16
  }
  if (q.breaks.length === 1) {
    doc.font('Helvetica-Bold').fontSize(8.5).text(`Amount in words: ${amountInWords(q.breaks[0].grandTotal)}`, left, y + 5, { width })
    y = doc.y
  }
  y += 8

  if (q.oneTimeCharges.length) {
    room(24)
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK).text('One-time charges (payable once per order): ', left, y, { width, continued: true })
      .font('Helvetica').text(q.oneTimeCharges.map((ch) => `${ch.name} ${rs(ch.amount)}`).join(';  '))
    y = doc.y + 7
  }

  // ── Material ──
  room(40)
  label('Material', left, y, width)
  const materialText = jobWork
    ? `To be supplied by you, free of cost${q.part.material ? `: ${q.part.material}` : ''}${q.inputPiece ? `, ${q.inputPiece} per piece` : ''}. Please send 2-3% extra for setting. Rejections due to defects in the material (blow holes, cracks, inclusions) are not our responsibility.`
    : `${q.part.material ? `${q.part.material} - ` : ''}our supply, included in the price. Material test certificate on request.`
  doc.font('Helvetica').fontSize(8.5).text(materialText, left, doc.y + 2, { width })
  y = doc.y + 7

  // ── Terms ──
  const terms = termLines(q)
  room(30)
  label('Terms and conditions', left, y, width)
  y = doc.y + 2
  terms.forEach((t, i) => {
    doc.font('Helvetica').fontSize(8.5)
    const h = doc.heightOfString(t, { width: width - 16 })
    room(h + 2)
    doc.text(`${i + 1}.`, left, y, { width: 14 }).text(t, left + 16, y, { width: width - 16 })
    y = doc.y + 1.5
  })
  y += 5

  if (q.notes?.trim()) {
    doc.font('Helvetica').fontSize(8.5)
    room(doc.heightOfString(q.notes, { width }) + 20)
    label('Notes', left, y, width)
    doc.font('Helvetica').fontSize(8.5).text(q.notes.trim(), left, doc.y + 2, { width })
    y = doc.y + 8
  }

  // ── Closing (left) and signatory (right), side by side ──
  room(66)
  const signW = 200
  doc.font('Helvetica').fontSize(9).fillColor(INK)
    .text('We hope our offer meets your requirement and look forward to your valued order.', left, y, { width: width - signW - 20 })
  doc.text('Thanking you,', left, doc.y + 4, { width: width - signW - 20 })
  doc.font('Helvetica-Bold').fontSize(9).text(`For ${c.name ?? ''}`, right - signW, y, { width: signW, align: 'right' })
  doc.moveTo(right - 160, y + 46).lineTo(right, y + 46).lineWidth(0.6).strokeColor(INK).stroke()
  doc.font('Helvetica').fontSize(8.5).text('Authorised Signatory', right - 160, y + 50, { width: 160, align: 'center' })

  // ── Footer on every page ──
  const range = doc.bufferedPageRange()
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i)
    const fy = doc.page.height - MARGIN - FOOTER_H + 10
    doc.moveTo(left, fy).lineTo(right, fy).lineWidth(0.5).strokeColor(LINE).stroke()
    doc.font('Helvetica').fontSize(7).fillColor(GREY)
    doc.text('This is a computer-generated quotation.', left, fy + 5, { width: width / 3, lineBreak: false })
    doc.text(`${q.requestNo} / Rev ${q.revision}`, left + width / 3, fy + 5, { width: width / 3, align: 'center', lineBreak: false })
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, left + (2 * width) / 3, fy + 5, { width: width / 3, align: 'right', lineBreak: false })
    doc.fillColor(INK)
  }
  doc.end()
})
