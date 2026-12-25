// Run: bun test tests/chatQuotes.test.ts — chat quotations step 2 (docs/chat-quotes.md): upload / download tickets,
// the totals per quantity on the quotation, the accepted files, the PDF itself.
import { describe, test, expect } from 'bun:test'
import { allowedFile, makeTicket, readTicket, ticketCompany } from '../src/modules/chatQuotes/chatQuotes.service'
import { buildQuotePdf, quoteBreaks, quotePdfName, rs } from '../src/modules/chatQuotes/quotePdf'

const key = Buffer.alloc(32, 7)
const other = Buffer.alloc(32, 8)
const now = 1_767_000_000_000

describe('tickets', () => {
  const body = { t: 'acme', k: 'u' as const, i: '7d3c9c4e-0b7a-4c55-9e43-2a1d9f0e0c11', e: now + 300_000 }
  const token = makeTicket(key, body)

  test('a ticket opens with the same link key, company and kind', () => {
    expect(ticketCompany(token)).toBe('acme')
    expect(readTicket(key, token, 'u', 'acme', now)).toEqual(body)
  })
  test('another link key (new QR code, disconnected) refuses it', () => {
    expect(readTicket(other, token, 'u', 'acme', now)).toBeNull()
  })
  test('another company or kind refuses it', () => {
    expect(readTicket(key, token, 'u', 'globex', now)).toBeNull()
    expect(readTicket(key, token, 'd', 'acme', now)).toBeNull()
  })
  test('an ended ticket is refused', () => {
    expect(readTicket(key, token, 'u', 'acme', now + 300_000)).toBeNull()
  })
  test('a changed payload breaks the signature', () => {
    const [, sig] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...body, i: '00000000-0000-0000-0000-000000000000' })).toString('base64url')
    expect(readTicket(key, `${forged}.${sig}`, 'u', 'acme', now)).toBeNull()
    expect(readTicket(key, 'garbage', 'u', 'acme', now)).toBeNull()
    expect(ticketCompany('%%%.x')).toBeNull()
  })
})

describe('quantity totals', () => {
  test('price ₹245.50 / pc, ₹3,500 one-time, GST 18%, quantities 500, 100, 100 (sorted, no repeats)', () => {
    const b = quoteBreaks(245.5, [500, 100, 100], 3500, 18)
    expect(b.map((x) => x.qty)).toEqual([100, 500])
    // 100 pcs: 24,550 + 3,500 = 28,050; GST 5,049; total 33,099
    expect(b[0]).toEqual({ qty: 100, price: 245.5, piecesTotal: 24550, oneTimeTotal: 3500, total: 28050, gstAmount: 5049, grandTotal: 33099 })
    // 500 pcs: 1,22,750 + 3,500 = 1,26,250; GST 22,725; total 1,48,975
    expect(b[1]).toEqual({ qty: 500, price: 245.5, piecesTotal: 122750, oneTimeTotal: 3500, total: 126250, gstAmount: 22725, grandTotal: 148975 })
  })
  test('paise round to 2 places', () => {
    const [x] = quoteBreaks(12.345, [3], 0, 18)
    expect(x.piecesTotal).toBe(37.04)
    expect(x.gstAmount).toBe(6.67)
    expect(x.grandTotal).toBe(43.71)
  })
  test('rupees in Indian grouping', () => {
    expect(rs(148975)).toBe('Rs. 1,48,975.00')
  })
})

describe('files', () => {
  test('drawings, models and others by extension', () => {
    expect(allowedFile('DRAWING', 'bracket rev B.PDF')).toBe(true)
    expect(allowedFile('DRAWING', 'part.dwg')).toBe(true)
    expect(allowedFile('MODEL', 'part.STEP')).toBe(true)
    expect(allowedFile('MODEL', 'part.x_t')).toBe(true)
    expect(allowedFile('MODEL', 'part.pdf')).toBe(false)
    expect(allowedFile('OTHER', 'run.exe')).toBe(false)
    expect(allowedFile('DRAWING', 'noextension')).toBe(false)
  })
  test('the PDF name never carries odd characters', () => {
    expect(quotePdfName('CQ-26-00001', 2)).toBe('Quotation-CQ-26-00001-R2.pdf')
    expect(quotePdfName('CQ/26"x', 0)).toBe('Quotation-CQ_26_x-R0.pdf')
  })
})

describe('quotation PDF', () => {
  test('a real PDF with the request, the part and every quantity', async () => {
    const pdf = await buildQuotePdf({
      requestNo: 'CQ-26-00001', quoteNo: 'QQ-26-00007', revision: 1, date: new Date('2026-12-25T10:00:00Z'), validityDays: 15,
      company: { name: 'Acme Precision', gstNumber: '24AAAAA0000A1Z5', address: 'GIDC, Rajkot', phone: '99999 00000', email: null },
      customerName: 'Globex Pumps', requestedByName: 'Ravi Patel',
      part: { name: 'Pump shaft', partNo: 'PS-120', drawingNo: null, material: 'EN8' },
      operations: ['CNC turning', 'Keyway milling'],
      breaks: quoteBreaks(245.5, [100, 500], 3500, 18),
      oneTimeCharges: [{ name: 'Fixture', amount: 3500 }], gstPct: 18, notes: 'Heat treatment extra.',
    }, { compress: false })
    const text = pdf.toString('latin1')
    expect(text.startsWith('%PDF-')).toBe(true)
    expect(pdf.length).toBeGreaterThan(2000)
    expect(text).toContain('(Quotation CQ-26-00001 Rev 1)')
    const hex = (s: string) => Buffer.from(s, 'latin1').toString('hex')
    // pdfkit writes text as hex: the part, and the 500-piece total with GST (1,48,975.00)
    expect(text).toContain(hex('Pump shaft'))
    expect(text).toContain(hex(' 1,48,975.00'))
  })
})
