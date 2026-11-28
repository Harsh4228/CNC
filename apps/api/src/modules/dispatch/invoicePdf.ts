// The tax invoice as a PDF file made on the server, so it can be e-mailed as an attachment. It mirrors the print
// page (web: pages/dispatch/InvoicePrint.tsx): seller / buyer GSTIN, HSN, CGST + SGST or IGST, amount in words.
// The standard PDF fonts have no rupee sign, so amounts are written "Rs." (the print page uses the ₹ glyph).
import PDFDocument from 'pdfkit'
import { inWords } from '@/utils/amountInWords'

export interface PdfInvoice {
  invNo: string; invoiceDate: Date | string; dueDate: Date | string | null; status: string; notes: string | null
  subtotal: string; discountAmount: string; cgstAmount: string; sgstAmount: string; igstAmount: string; totalAmount: string
  placeOfSupply: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null } | null
  customer: { name: string | null; gstNumber: string | null } | null
  salesOrder: { soNo: string } | null
  dispatchNote: { dnNo: string } | null
  customerAddress: string | null; customerCity: string | null; customerState: string | null
  vehicleNo: string | null; transporter: string | null; lrNo: string | null; ewayBillNo: string | null
  irn: string | null; ackNo: string | null; irnCancelledAt: Date | string | null; qrImage: string | null
  items: { item: { code: string | null; name: string | null } | null; description: string | null; hsnCode: string | null; qty: string; unit: string | null; unitPrice: string; taxPct: string | null; amount: string }[]
}

const num = (v: unknown) => Number(v) || 0
/** Indian digit grouping (12,34,567.00) */
export const rs = (v: unknown) => `Rs. ${num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dateFmt = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '-'

/** Safe download name: invoice numbers are INV-26-00042 style, but never trust what ends up in a header */
export const pdfFileName = (invNo: string) => `Invoice-${invNo.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`

const MARGIN = 36
const COLS = { no: 36, desc: 58, hsn: 290, qty: 350, rate: 430, amount: 495 } as const

/** "@ 9%" only when every line has the same rate; with mixed rates a single figure would be false */
const rateLabel = (inv: PdfInvoice, divisor: number) => {
  const rates = new Set(inv.items.map(l => num(l.taxPct)))
  return rates.size === 1 ? ` @ ${[...rates][0] / divisor}%` : ''
}

export const buildInvoicePdf = (inv: PdfInvoice): Promise<Buffer> => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: `Invoice ${inv.invNo}`, Author: inv.company?.name ?? undefined } })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  doc.on('end', () => resolve(Buffer.concat(chunks)))
  doc.on('error', reject)

  const right = doc.page.width - MARGIN
  const width = right - MARGIN
  const company = inv.company

  // Header: seller on the left, document title on the right
  const top = doc.y
  doc.font('Helvetica-Bold').fontSize(15).text(company?.name ?? '', MARGIN, top, { width: width - 170 })
  doc.font('Helvetica').fontSize(8.5)
  if (company?.address) doc.text(company.address, { width: width - 170 })
  const contact = [company?.phone, company?.email].filter(Boolean).join('  |  ')
  if (contact) doc.text(contact, { width: width - 170 })
  if (company?.gstNumber) doc.font('Helvetica-Bold').text(`GSTIN: ${company.gstNumber}`, { width: width - 170 })
  const leftBottom = doc.y

  doc.font('Helvetica-Bold').fontSize(13).text('TAX INVOICE', right - 160, top, { width: 160, align: 'right' })
  doc.font('Helvetica').fontSize(9)
  doc.text(inv.invNo, { width: 160, align: 'right' })
  doc.text(`Date: ${dateFmt(inv.invoiceDate)}`, { width: 160, align: 'right' })
  if (inv.dueDate) doc.text(`Due: ${dateFmt(inv.dueDate)}`, { width: 160, align: 'right' })
  if (inv.status === 'CANCELLED') doc.font('Helvetica-Bold').fillColor('#b91c1c').text('CANCELLED', { width: 160, align: 'right' }).fillColor('black')

  const headerBottom = Math.max(leftBottom, doc.y) + 6
  doc.moveTo(MARGIN, headerBottom).lineTo(right, headerBottom).lineWidth(1.5).stroke()

  // E-invoice block (a live IRN only)
  let y = headerBottom + 8
  if (inv.irn && !inv.irnCancelledAt) {
    const qr = inv.qrImage?.startsWith('data:image/png;base64,') ? Buffer.from(inv.qrImage.slice('data:image/png;base64,'.length), 'base64') : null
    if (qr) doc.image(qr, right - 70, y, { width: 70 })
    doc.font('Helvetica-Bold').fontSize(8).text('IRN', MARGIN, y)
    doc.font('Helvetica').text(inv.irn, { width: width - 90 })
    if (inv.ackNo) doc.text(`Ack no.: ${inv.ackNo}`)
    y = Math.max(doc.y, qr ? y + 74 : 0) + 6
  }

  // Bill to / supply details
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('BILL TO', MARGIN, y).fillColor('black')
  doc.font('Helvetica-Bold').fontSize(10).text(inv.customer?.name ?? '', { width: width / 2 - 10 })
  doc.font('Helvetica').fontSize(8.5)
  if (inv.customerAddress) doc.text(inv.customerAddress, { width: width / 2 - 10 })
  const place = [inv.customerCity, inv.customerState].filter(Boolean).join(', ')
  if (place) doc.text(place)
  doc.font('Helvetica-Bold').text(`GSTIN: ${inv.customer?.gstNumber || 'Unregistered'}`)
  const leftEnd = doc.y

  const facts: [string, string | null | undefined][] = [
    ['Place of supply', inv.placeOfSupply || '-'], ['Sales order', inv.salesOrder?.soNo], ['Dispatch note', inv.dispatchNote?.dnNo],
    ['Vehicle', inv.vehicleNo], ['Transporter', inv.transporter], ['LR no.', inv.lrNo], ['E-way bill', inv.ewayBillNo],
  ]
  doc.fontSize(8.5)
  doc.text('', width / 2 + MARGIN + 10, y, { width: width / 2 - 10 })
  for (const [label, value] of facts) {
    if (!value) continue
    doc.font('Helvetica-Bold').text(`${label}: `, { continued: true, width: width / 2 - 10, align: 'right' }).font('Helvetica').text(value, { align: 'right' })
  }
  y = Math.max(leftEnd, doc.y) + 10

  // Lines table
  const header = (at: number) => {
    doc.moveTo(MARGIN, at).lineTo(right, at).lineWidth(1.2).stroke()
    doc.font('Helvetica-Bold').fontSize(8.5)
    doc.text('#', COLS.no, at + 4, { width: 20, lineBreak: false })
    doc.text('Description', COLS.desc, at + 4, { lineBreak: false })
    doc.text('HSN', COLS.hsn, at + 4, { lineBreak: false })
    doc.text('Qty', COLS.qty, at + 4, { width: 70, align: 'right', lineBreak: false })
    doc.text('Rate', COLS.rate, at + 4, { width: 60, align: 'right', lineBreak: false })
    doc.text('Amount', COLS.amount, at + 4, { width: right - COLS.amount, align: 'right', lineBreak: false })
    doc.moveTo(MARGIN, at + 17).lineTo(right, at + 17).lineWidth(1.2).stroke()
    return at + 21
  }
  y = header(y)
  inv.items.forEach((l, i) => {
    const text = `${l.item?.code ? `${l.item.code}  ` : ''}${l.item?.name ?? ''}${l.description ? ` - ${l.description}` : ''}`
    doc.font('Helvetica').fontSize(8.5)
    const rowHeight = Math.max(doc.heightOfString(text, { width: COLS.hsn - COLS.desc - 6 }), 11) + 5
    if (y + rowHeight > doc.page.height - 190) { doc.addPage(); y = header(MARGIN) }
    doc.text(String(i + 1), COLS.no, y, { width: 20, lineBreak: false })
    doc.text(text, COLS.desc, y, { width: COLS.hsn - COLS.desc - 6 })
    doc.text(l.hsnCode || '-', COLS.hsn, y, { lineBreak: false })
    doc.text(`${num(l.qty)} ${l.unit ?? ''}`.trim(), COLS.qty, y, { width: 70, align: 'right', lineBreak: false })
    doc.text(rs(l.unitPrice), COLS.rate, y, { width: 60, align: 'right', lineBreak: false })
    doc.text(rs(l.amount), COLS.amount, y, { width: right - COLS.amount, align: 'right', lineBreak: false })
    y += rowHeight
    doc.moveTo(MARGIN, y - 2).lineTo(right, y - 2).lineWidth(0.3).strokeColor('#cbd5e1').stroke().strokeColor('black')
  })

  // Totals + words (kept together on one page)
  if (y > doc.page.height - 175) { doc.addPage(); y = MARGIN }
  y += 6
  const taxable = num(inv.subtotal) - num(inv.discountAmount)
  const interState = num(inv.igstAmount) > 0
  const totals: [string, string, boolean][] = [['Subtotal', rs(inv.subtotal), false]]
  if (num(inv.discountAmount) > 0) totals.push(['Discount', `- ${rs(inv.discountAmount)}`, false])
  totals.push(['Taxable value', rs(taxable), true])
  if (interState) totals.push([`IGST${rateLabel(inv, 1)}`, rs(inv.igstAmount), false])
  else totals.push([`CGST${rateLabel(inv, 2)}`, rs(inv.cgstAmount), false], [`SGST${rateLabel(inv, 2)}`, rs(inv.sgstAmount), false])

  doc.font('Helvetica').fontSize(8.5)
  const wordsText = `Amount in words: ${inWords(num(inv.totalAmount))}`
  doc.font('Helvetica-Bold').text(wordsText, MARGIN, y, { width: 270 })
  if (inv.notes) doc.font('Helvetica').moveDown(0.5).text(inv.notes, { width: 270 })
  const notesEnd = doc.y

  let ty = y
  for (const [label, value, bold] of totals) {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5)
    doc.text(label, 340, ty, { width: 90, lineBreak: false })
    doc.text(value, 430, ty, { width: right - 430, align: 'right', lineBreak: false })
    ty += 13
  }
  doc.moveTo(340, ty).lineTo(right, ty).lineWidth(1.2).stroke()
  doc.font('Helvetica-Bold').fontSize(10.5)
  doc.text('Total', 340, ty + 4, { width: 90, lineBreak: false })
  doc.text(rs(inv.totalAmount), 430, ty + 4, { width: right - 430, align: 'right', lineBreak: false })

  // Signature
  const signY = Math.max(ty + 28, notesEnd + 10) + 30
  doc.font('Helvetica').fontSize(8.5).text(`For ${company?.name ?? ''}`, 340, signY, { width: right - 340, align: 'right' })
  doc.moveTo(right - 150, signY + 48).lineTo(right, signY + 48).lineWidth(0.5).stroke()
  doc.text('Authorised signatory', right - 150, signY + 52, { width: 150, align: 'center' })
  doc.end()
})
