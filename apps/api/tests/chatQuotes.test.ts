// Run: bun test tests/chatQuotes.test.ts — chat quotations step 2 (docs/chat-quotes.md): upload / download tickets,
// the totals per quantity on the quotation, the accepted files, the PDF itself.
import { describe, test, expect } from 'bun:test'
import { allowedFile, makeTicket, readTicket, ticketCompany } from '../src/modules/chatQuotes/chatQuotes.service'
import { amountInWords, buildQuotePdf, gstinFacts, logoBytes, quoteBreaks, quotePdfName, rs, termLines } from '../src/modules/chatQuotes/quotePdf'

/** The text pdfkit wrote (uncompressed PDF): every TJ array's hex pieces decoded and joined, kerning numbers dropped */
const pdfText = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g)]
  .map((m) => [...m[1].matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join('')).join('\n')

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
    // The part, and the 500-piece total with GST (1,48,975.00)
    expect(pdfText(pdf)).toContain('Pump shaft')
    expect(pdfText(pdf)).toContain('1,48,975.00')
  })

  test('job work: SAC on the line, material supplied by the customer, the input piece, terms and the signatory', async () => {
    const pdf = await buildQuotePdf({
      requestNo: 'GO-CQ-26-00003', quoteNo: 'QQ-26-00012', revision: 0, date: new Date('2026-12-25T10:00:00Z'), validityDays: 15,
      company: { name: 'Acme Precision', gstNumber: '24AAAAA0000A1Z5', address: 'GIDC, Rajkot', phone: null, email: null, logo: null },
      customerName: 'Globex Pumps', requestedByName: 'Ravi', enquiryDate: new Date('2026-12-25T08:00:00Z'),
      part: { name: 'Housing', partNo: null, drawingNo: 'PI-1729', drawingRevision: 'C1', material: 'SS304' },
      supply: 'JOB_WORK', inputPiece: 'Ø65 × 90 mm round bar', hsn: '998898', neededBy: '2027-01-20',
      operations: ['CNC turning'], breaks: quoteBreaks(1000, [10], 0, 18), oneTimeCharges: [], gstPct: 18, notes: null,
      terms: { payment: '30 days', delivery: '4 weeks', freight: null, other: ['GST extra as applicable.', 'Inspection as per drawing.'] },
    }, { compress: false })
    const text = pdfText(pdf)
    for (const s of ['998898', 'SAC', 'Machining charges only (job work)', 'Material: SS304 (supplied by you)', 'PAN: AAAAA0000A', 'Authorised Signatory', 'Page 1 of 1']) {
      expect(text).toContain(s)
    }
    // One quantity: the grand total in words (10 × 1000 + 18% = 11,800)
    expect(text).toContain('Amount in words: Rupees Eleven Thousand Eight Hundred Only')
  })
})

describe('quotation PDF pieces', () => {
  test('amount in words, Indian system', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only')
    expect(amountInWords(11800)).toBe('Rupees Eleven Thousand Eight Hundred Only')
    expect(amountInWords(148975.5)).toBe('Rupees One Lakh Forty Eight Thousand Nine Hundred Seventy Five and Paise Fifty Only')
    expect(amountInWords(12345678.09)).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Paise Nine Only')
  })
  test('PAN and state from the GSTIN; nothing from a bad one', () => {
    expect(gstinFacts('24AAAAA0000A1Z8')).toEqual({ pan: 'AAAAA0000A', state: 'Gujarat', stateCode: '24' })
    expect(gstinFacts('')).toEqual({ pan: null, state: null, stateCode: null })
    expect(gstinFacts('24AAAA')).toEqual({ pan: null, state: null, stateCode: null })
  })
  test('the logo: PNG / JPEG data URLs whose bytes really are PNG / JPEG; anything else is left out', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    expect(logoBytes(`data:image/png;base64,${png.toString('base64')}`)?.length).toBe(12)
    expect(logoBytes(`data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')}`)?.length).toBe(4)
    expect(logoBytes('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull()
    expect(logoBytes(`data:image/png;base64,${Buffer.from('not a png').toString('base64')}`)).toBeNull()
    expect(logoBytes(null)).toBeNull()
    expect(logoBytes('https://example.com/logo.png')).toBeNull()
  })
  test('terms: price basis, taxes, payment, delivery with the date needed, validity, job work, then the rest without a second GST line', () => {
    const lines = termLines({
      terms: { payment: '30 days from invoice', delivery: '4 weeks', freight: null, other: ['GST extra as applicable.', 'Inspection as per drawing.', ''] },
      gstPct: 18, validityDays: 15, date: new Date('2026-12-25T10:00:00Z'), neededBy: '2027-01-20', supply: 'JOB_WORK',
    })
    expect(lines[0]).toContain('Ex-works')
    expect(lines[1]).toBe('Taxes: GST @ 18% extra as applicable (CGST + SGST within the state, IGST outside).')
    expect(lines[2]).toBe('Payment: 30 days from invoice.')
    expect(lines[3]).toBe('Delivery: 4 weeks. Required by you: 20 Jan 2027.')
    expect(lines[4]).toBe('Validity: this offer is valid for 15 days, till 09 Jan 2027.')
    expect(lines[5]).toContain('Job work')
    expect(lines.slice(6)).toEqual(['Inspection as per drawing.'])
    expect(termLines({ terms: null, gstPct: 18, validityDays: 15, date: new Date(), neededBy: null }).some(l => l.startsWith('Job work'))).toBe(false)
  })
})
