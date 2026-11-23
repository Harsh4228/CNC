// Run: bun test tests/rfqCompare.test.ts   (from apps/api) — purchase RFQ comparison and awards (no database)
import { test, expect } from 'bun:test'
import { bestQuoteOf, compareQuotes, groupAwards } from '../src/modules/procurement/rfqCompare'

const lines = [{ id: 'EN8', qty: 500 }, { id: 'SS304', qty: 200 }]
const quotes = [
  { rfqLineId: 'EN8', vendorId: 'A', unitPrice: 78, taxPct: 18, leadDays: 7 },
  { rfqLineId: 'EN8', vendorId: 'B', unitPrice: 76.5, taxPct: 18, leadDays: 12 },
  { rfqLineId: 'SS304', vendorId: 'A', unitPrice: 245, taxPct: 18, leadDays: 5 },
  { rfqLineId: 'SS304', vendorId: 'C', unitPrice: 245, taxPct: 18, leadDays: 3 },
]

test('lowest rate wins; equal rates go to the shorter lead time', () => {
  const c = compareQuotes(lines, quotes)
  expect(c.bestVendorByLine).toEqual({ EN8: 'B', SS304: 'C' })
  expect(c.vendors.A).toEqual({ linesQuoted: 2, value: 88000, cheapestLines: 0 })
  expect(c.vendors.B).toEqual({ linesQuoted: 1, value: 38250, cheapestLines: 1 })
  expect(bestQuoteOf([])).toBeNull()
})

test('awards group into one PO per vendor; a vendor who did not quote a line cannot get it', () => {
  const g = groupAwards([{ rfqLineId: 'EN8', vendorId: 'A' }, { rfqLineId: 'SS304', vendorId: 'A' }], quotes)
  expect('byVendor' in g && [...g.byVendor.keys()]).toEqual(['A'])
  expect('byVendor' in g && g.byVendor.get('A')?.map(p => p.quote.unitPrice)).toEqual([78, 245])
  expect(groupAwards([{ rfqLineId: 'SS304', vendorId: 'B' }], quotes)).toHaveProperty('error')
})
