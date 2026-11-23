// Comparing vendors' answers to a purchase RFQ. Pure: no database.
// - Per line the best quote is the lowest rate before GST (GST is claimed back as input credit, so it does not change
//   the real cost); equal rates go to the shorter lead time.
// - Per vendor: how many lines they quoted and the value of those lines (qty × rate), so a vendor who quoted only
//   the cheap lines does not look cheapest overall.
// - Awarding groups the chosen lines by vendor: one draft purchase order per vendor.

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100

export interface RfqLine { id: string; qty: number }
export interface RfqQuote { rfqLineId: string; vendorId: string; unitPrice: number; taxPct: number; leadDays: number | null }

export const bestQuoteOf = (quotes: RfqQuote[]): RfqQuote | null =>
  quotes.reduce<RfqQuote | null>((best, q) => {
    if (!best) return q
    if (q.unitPrice < best.unitPrice) return q
    if (q.unitPrice === best.unitPrice && (q.leadDays ?? Infinity) < (best.leadDays ?? Infinity)) return q
    return best
  }, null)

export const compareQuotes = (lines: RfqLine[], quotes: RfqQuote[]) => {
  const best = new Map<string, string | null>()
  for (const l of lines) best.set(l.id, bestQuoteOf(quotes.filter(q => q.rfqLineId === l.id))?.vendorId ?? null)
  const qtyOf = new Map(lines.map(l => [l.id, l.qty]))
  const vendors = new Map<string, { linesQuoted: number; value: number; cheapestLines: number }>()
  for (const q of quotes) {
    const v = vendors.get(q.vendorId) ?? { linesQuoted: 0, value: 0, cheapestLines: 0 }
    v.linesQuoted += 1
    v.value = r2(v.value + (qtyOf.get(q.rfqLineId) ?? 0) * q.unitPrice)
    if (best.get(q.rfqLineId) === q.vendorId) v.cheapestLines += 1
    vendors.set(q.vendorId, v)
  }
  return { bestVendorByLine: Object.fromEntries(best), vendors: Object.fromEntries(vendors) }
}

/** Award choices → one PO per vendor with that vendor's quoted rate. A line without a quote from that vendor is refused. */
export const groupAwards = (awards: { rfqLineId: string; vendorId: string }[], quotes: RfqQuote[]) => {
  const byVendor = new Map<string, { rfqLineId: string; quote: RfqQuote }[]>()
  for (const a of awards) {
    const quote = quotes.find(q => q.rfqLineId === a.rfqLineId && q.vendorId === a.vendorId)
    if (!quote) return { error: 'A line is given to a vendor who did not quote for it' as const }
    byVendor.set(a.vendorId, [...(byVendor.get(a.vendorId) ?? []), { rfqLineId: a.rfqLineId, quote }])
  }
  return { byVendor }
}
