// Run: bun test tests/invoicePdf.test.ts   (from apps/api) — the server-made tax invoice PDF (no database)
import { test, expect } from 'bun:test'
import { buildInvoicePdf, pdfFileName, rs, type PdfInvoice } from '../src/modules/dispatch/invoicePdf'

// The numbers of tests/einvoice.test.ts: 500 flanges @ 245.50 + 200 bushes @ 62.75, Rs 1 000 discount, 18 % GST
const invoice = (over: Partial<PdfInvoice> = {}): PdfInvoice => ({
  invNo: 'INV-26-00042', invoiceDate: '2026-11-23T00:00:00.000Z', dueDate: '2026-12-23T00:00:00.000Z', status: 'SENT', notes: null,
  subtotal: '135300.00', discountAmount: '1000.00', cgstAmount: '12087.00', sgstAmount: '12087.00', igstAmount: '0.00', totalAmount: '158474.00',
  placeOfSupply: 'Gujarat',
  company: { name: 'Globe Precision Pvt Ltd', gstNumber: '24AAACG1234F1Z5', address: 'Plot 12, GIDC Phase 2, Vatva, Ahmedabad', phone: '+91 98250 11111', email: 'accounts@globe.example' },
  customer: { name: 'Tirth Pumps LLP', gstNumber: '24AABCT5678K1Z2' },
  salesOrder: { soNo: 'SO-26-00007' }, dispatchNote: { dnNo: 'DN-26-00019' },
  customerAddress: 'Survey 44, Kathwada Road', customerCity: 'Ahmedabad', customerState: 'Gujarat',
  vehicleNo: 'GJ-01-AB-1234', transporter: 'Shree Logistics', lrNo: 'LR4471', ewayBillNo: null,
  irn: null, ackNo: null, irnCancelledAt: null, qrImage: null,
  items: [
    { item: { code: 'FL-101', name: 'Flange 6 bolt' }, description: null, hsnCode: '84879000', qty: '500', unit: 'pcs', unitPrice: '245.50', taxPct: '18', amount: '122750.00' },
    { item: { code: 'BU-22', name: 'Bush' }, description: null, hsnCode: '84849000', qty: '200', unit: 'pcs', unitPrice: '62.75', taxPct: '18', amount: '12550.00' },
  ],
  ...over,
})

/** All text of all pages of a PDF, read back with the pdf.js that the drawing reader already uses */
const textOf = async (file: Buffer) => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(file), useSystemFonts: true }).promise
  const pages: string[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent()
    pages.push(content.items.map(i => ('str' in i ? i.str : '')).join(' '))
  }
  return { pages: pdf.numPages, text: pages.join(' ').replace(/\s+/g, ' ') }
}

test('a valid PDF with seller, buyer, lines and the CGST + SGST split', async () => {
  const file = await buildInvoicePdf(invoice())
  expect(file.subarray(0, 5).toString()).toBe('%PDF-')
  const { pages, text } = await textOf(file)
  expect(pages).toBe(1)
  for (const s of [
    'TAX INVOICE', 'INV-26-00042', 'GSTIN: 24AAACG1234F1Z5', 'Tirth Pumps LLP', 'GSTIN: 24AABCT5678K1Z2',
    'FL-101', '84879000', 'Rs. 245.50', 'Rs. 1,22,750.00', 'Rs. 1,35,300.00', 'Rs. 1,34,300.00',
    'CGST @ 9%', 'SGST @ 9%', 'Rs. 12,087.00', 'Rs. 1,58,474.00', 'One Lakh Fifty Eight Thousand Four Hundred Seventy Four',
  ]) expect(text).toContain(s)
  expect(text).not.toContain('IGST')
})

test('an inter-state invoice shows IGST and no CGST / SGST', async () => {
  const { text } = await textOf(await buildInvoice({ cgstAmount: '0.00', sgstAmount: '0.00', igstAmount: '24174.00', placeOfSupply: 'Maharashtra' }))
  expect(text).toContain('IGST @ 18%')
  expect(text).toContain('Rs. 24,174.00')
  expect(text).not.toContain('CGST')
})

test('mixed rates leave the "@ n%" off, a cancelled invoice says so, an IRN is printed only while live', async () => {
  const mixed = invoice({ status: 'CANCELLED', irn: 'a'.repeat(64), ackNo: '112010000123456' })
  mixed.items[1] = { ...mixed.items[1], taxPct: '12' }
  const { text } = await textOf(await buildInvoicePdf(mixed))
  expect(text).toContain('CGST')
  expect(text).not.toContain('CGST @')
  expect(text).toContain('CANCELLED')
  expect(text).toContain('a'.repeat(64))
  const gone = await textOf(await buildInvoicePdf(invoice({ irn: 'b'.repeat(64), irnCancelledAt: '2026-11-24T00:00:00.000Z' })))
  expect(gone.text).not.toContain('b'.repeat(64))
})

test('a long invoice runs on to more pages and the totals still print', async () => {
  const many = invoice({ items: Array.from({ length: 60 }, (_, i) => ({ item: { code: `P-${i + 1}`, name: `Part number ${i + 1}` }, description: null, hsnCode: '84879000', qty: '10', unit: 'pcs', unitPrice: '100.00', taxPct: '18', amount: '1000.00' })) })
  const { pages, text } = await textOf(await buildInvoicePdf(many))
  expect(pages).toBeGreaterThan(1)
  expect(text).toContain('P-60')
  expect(text).toContain('Rs. 1,58,474.00')
})

test('file name and amounts', () => {
  expect(pdfFileName('INV-26-00042')).toBe('Invoice-INV-26-00042.pdf')
  expect(pdfFileName('../x"\r\nSet-Cookie: a')).toBe('Invoice-.._x___Set-Cookie__a.pdf')
  expect(rs('1234567.5')).toBe('Rs. 12,34,567.50')
  expect(rs(null)).toBe('Rs. 0.00')
})

const buildInvoice = (over: Partial<PdfInvoice>) => buildInvoicePdf(invoice(over))

// ── the two routes: finance permissions and input rules ──
import { emailInvoiceSchema, idParams } from '../src/modules/dispatch/dispatch.validation'
import dispatchRouter from '../src/modules/dispatch/dispatch.routes'

type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { name: string; handle: { name?: string } }[] } }
const handlersOf = (method: string, path: string) =>
  ((dispatchRouter as unknown as { stack: Layer[] }).stack.find(l => l.route?.path === path && l.route.methods[method])?.route?.stack.length ?? 0)

test('both PDF routes exist with permission + validation + controller (3 handlers each)', () => {
  expect(handlersOf('get', '/invoices/:id/pdf')).toBe(3)
  expect(handlersOf('post', '/invoices/:id/email')).toBe(3)
})

test('the invoice id must be a uuid; the e-mail must be an address, or left out', () => {
  expect(idParams.safeParse({ id: 'not-a-uuid' }).success).toBe(false)
  expect(idParams.safeParse({ id: '11111111-1111-4111-8111-111111111111' }).success).toBe(true)
  expect(emailInvoiceSchema.safeParse({}).success).toBe(true)
  expect(emailInvoiceSchema.safeParse({ to: ' buyer@tirth.example ' })).toMatchObject({ success: true, data: { to: 'buyer@tirth.example' } })
  expect(emailInvoiceSchema.safeParse({ to: 'not an address' }).success).toBe(false)
  expect(emailInvoiceSchema.safeParse({ to: `${'a'.repeat(250)}@x.example` }).success).toBe(false)
  expect(emailInvoiceSchema.parse({ to: 'a@b.example', extra: 1 })).toEqual({ to: 'a@b.example' })
})
