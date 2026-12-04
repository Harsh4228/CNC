// Run: bun test tests/modules-audit.test.ts   (from apps/api)
// Pure unit tests from the 2026-10-11 module audit. There is NO database and NO network: config/database is
// replaced by an in-memory fake before any module is imported. A test that FAILS here marks a real bug
// (see the comment above it). Keep those failing until the bug is fixed.
import { test, expect, describe, mock } from 'bun:test'

// Never let an import reach the shared remote DB: the env must parse, but the client is mocked out.
process.env.DATABASE_URL = 'postgres://audit:audit@127.0.0.1:1/audit_never_connects'
process.env.JWT_SECRET ??= 'x'.repeat(40)

// ── Fake db for the number-sequence tests ────────────────────────────────────
// Mimics the drizzle chains numberSequence.ts uses. Every query yields to the event loop first, like a real
// round trip, so two concurrent callers interleave the way they do on the server.
type SeqRow = { entityType: string; prefix: string; lastNumber: number; padLength: number }
const seqRows = new Map<string, SeqRow>()
const tick = () => new Promise(r => setTimeout(r, 1))
let lastWhereEntity = ''
const fakeDb = {
  select: () => ({
    from: () => ({
      where: (_cond: unknown) => ({
        limit: async () => {
          await tick()
          const row = seqRows.get(lastWhereEntity)
          return row ? [{ ...row }] : []
        },
      }),
    }),
  }),
  update: () => ({
    set: (v: { lastNumber: number }) => ({
      where: async () => {
        await tick()
        const row = seqRows.get(lastWhereEntity)
        if (row) row.lastNumber = v.lastNumber
      },
    }),
  }),
  insert: () => ({
    values: (v: SeqRow) => ({
      returning: async () => {
        await tick()
        if (seqRows.has(v.entityType)) throw new Error('duplicate key value violates unique constraint')
        seqRows.set(v.entityType, { ...v })
        return [{ ...v }]
      },
      // INSERT … ON CONFLICT DO UPDATE SET last_number = last_number + 1 RETURNING — one statement, so Postgres
      // runs it atomically: the read-and-increment happens with no await in between, like the row lock does.
      onConflictDoUpdate: () => ({
        returning: async () => {
          await tick()
          const row = seqRows.get(v.entityType)
          if (row) row.lastNumber += 1
          else seqRows.set(v.entityType, { ...v })
          const r = seqRows.get(v.entityType)!
          return [{ prefix: r.prefix, lastNumber: r.lastNumber, padLength: r.padLength }]
        },
      }),
    }),
  }),
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
}
mock.module('../src/config/database', () => ({ db: fakeDb }))

const { generateNumber } = await import('../src/utils/numberSequence')
const { computeQuotationLine } = await import('../src/modules/sales/quotationLine')
const { computeInvoiceTotals } = await import('../src/modules/dispatch/invoiceTotals')
const mc = await import('../src/modules/master/machineCost')
const { pct, agingBucket, daysBetween, money } = await import('../src/modules/master/master.helpers')
const { listQuery, optUuid, bool, optDate } = await import('../src/utils/validation')
const { receivePoSchema } = await import('../src/modules/procurement/procurement.validation')
const { adjustStockSchema, returnMaterialSchema } = await import('../src/modules/stores/stores.validation')
const { monthRange } = await import('../src/modules/hr/hr.validation')
const { toDate } = await import('../src/utils/dateUtils')

const YY = new Date().getFullYear().toString().slice(-2)
const UUID = '11111111-1111-4111-8111-111111111111'

// ─────────────────────────────────────────────────────────────────────────────
describe('document number sequences (utils/numberSequence.ts)', () => {
  test('tx path formats PREFIX-YY-padded from the atomically incremented row', async () => {
    const tx = {
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: () => ({
            returning: async () => [{ prefix: 'PO', lastNumber: 42, padLength: 5 }],
          }),
        }),
      }),
    }
    expect(await generateNumber('PURCHASE_ORDER', tx as never)).toBe(`PO-${YY}-00042`)
  })

  test('number wider than padLength is not truncated', async () => {
    const tx = { insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ returning: async () => [{ prefix: 'RFQ', lastNumber: 12345, padLength: 4 }] }) }) }) }
    expect(await generateNumber('RFQ', tx as never)).toBe(`RFQ-${YY}-12345`)
  })

  // BUG (high): the no-tx path is read-then-write. Two concurrent callers read the same lastNumber and get the
  // SAME number; the unique constraint on po_no / grn_no / lot_no / inv_no … then fails the second request (500).
  // Used without a tx by: procurement PO/GRN/LOT, dispatch DN/INVOICE, sales RFQ/QUOTATION/SO/COMPLAINT,
  // quality INSPECTION/NCR/CAPA/SA, maintenance, safety, stores MATERIAL_ISSUE.
  test('BUG: two concurrent generateNumber() calls (no tx) must not return the same number', async () => {
    seqRows.set('PURCHASE_ORDER', { entityType: 'PURCHASE_ORDER', prefix: 'PO', lastNumber: 41, padLength: 5 })
    lastWhereEntity = 'PURCHASE_ORDER'
    const [a, b] = await Promise.all([generateNumber('PURCHASE_ORDER'), generateNumber('PURCHASE_ORDER')])
    expect(a).not.toBe(b)
  })

  // BUG (medium): first use of a sequence that initializeSequences() never seeded (e.g. a new entity type) —
  // two concurrent first callers both INSERT; the second hits the unique key on entity_type and throws.
  test('BUG: two concurrent first-use calls of an unseeded sequence must both succeed', async () => {
    seqRows.delete('NEW_DOC')
    lastWhereEntity = 'NEW_DOC'
    const results = await Promise.allSettled([generateNumber('NEW_DOC'), generateNumber('NEW_DOC')])
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled'])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('quotation line pricing (sales/quotationLine.ts computeQuotationLine)', () => {
  const defaults = { overheadPct: 15, marginPct: 20, scrapPct: 0, packingPct: 0, freightPerKg: 0 }

  test('base → overhead → margin', () => {
    const l = computeQuotationLine({ qty: 10, materialCost: 100, machineCost: 50 } as never, defaults)
    expect(l.baseCost).toBe(150)
    expect(l.overheadAmount).toBe(22.5)
    expect(l.exWorksPrice).toBe(207)
    expect(l.unitPrice).toBe(207)
    expect(l.totalPrice).toBe(2070)
    expect(l.isOverride).toBe(false)
  })

  test('scrap grosses up the base so the good pieces carry the rejects', () => {
    const l = computeQuotationLine({ qty: 1, materialCost: 90, scrapPct: 10, overheadPct: 0, marginPct: 0 } as never, defaults)
    expect(l.baseCost + l.scrapAmount).toBeCloseTo(100, 6)
    expect(l.unitPrice).toBe(100)
  })

  test('scrap is capped at 50 %', () => {
    const l = computeQuotationLine({ qty: 1, materialCost: 100, scrapPct: 80, overheadPct: 0, marginPct: 0 } as never, defaults)
    expect(l.scrapPct).toBe(50)
    expect(l.unitPrice).toBe(200)
  })

  test('packing on ex-works, freight and NRE passed on at cost', () => {
    const l = computeQuotationLine({ qty: 100, materialCost: 100, overheadPct: 0, marginPct: 0, packingPct: 2, freightCost: 5, nreCost: 1000 } as never, defaults)
    // 100 + 2 % packing + 5 freight + 1000/100 NRE
    expect(l.unitPrice).toBe(117)
    expect(l.marginAmount).toBe(0)
  })

  test('numeric strings from the DB (stored line) price the same as numbers', () => {
    const asNum = computeQuotationLine({ qty: 3, materialCost: 10, machineCost: 5, overheadPct: 15, marginPct: 20 } as never, defaults)
    const asStr = computeQuotationLine({ qty: '3', materialCost: '10', machineCost: '5', overheadPct: '15', marginPct: '20' } as never, defaults)
    expect(asStr.unitPrice).toBe(asNum.unitPrice)
    expect(asStr.totalPrice).toBe(asNum.totalPrice)
  })

  test('unit-price override keeps the cost build-up and flags the line', () => {
    const l = computeQuotationLine({ qty: 2, materialCost: 100, unitPrice: 250 } as never, defaults)
    expect(l.isOverride).toBe(true)
    expect(l.unitPrice).toBe(250)
    expect(l.totalPrice).toBe(500)
    expect(l.calculatedUnitPrice).toBeCloseTo(138, 6)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('invoice totals (dispatch.service.ts computeInvoiceTotals)', () => {
  test('subtotal + GST', () => {
    expect(computeInvoiceTotals([{ amount: 1000, taxPct: 18 }])).toEqual({ subtotal: 1000, discountAmount: 0, taxAmount: 180, totalAmount: 1180 })
  })

  test('discount is spread pro-rata before tax over mixed rates', () => {
    const t = computeInvoiceTotals([{ amount: 100, taxPct: 18 }, { amount: 100, taxPct: 5 }], 100)
    expect(t.taxAmount).toBe(11.5)
    expect(t.totalAmount).toBe(111.5)
  })

  test('discount is capped at the subtotal and never negative', () => {
    expect(computeInvoiceTotals([{ amount: 50, taxPct: 18 }], 500)).toEqual({ subtotal: 50, discountAmount: 50, taxAmount: 0, totalAmount: 0 })
    expect(computeInvoiceTotals([{ amount: 50, taxPct: 18 }], -10).discountAmount).toBe(0)
  })

  test('no lines → all zero (no NaN)', () => {
    expect(computeInvoiceTotals([])).toEqual({ subtotal: 0, discountAmount: 0, taxAmount: 0, totalAmount: 0 })
  })

  test('total = subtotal − discount + tax exactly (paise)', () => {
    const t = computeInvoiceTotals([{ amount: 333.33, taxPct: 18 }, { amount: 0.01, taxPct: 12 }], 0.1)
    expect(Math.round((t.subtotal - t.discountAmount + t.taxAmount) * 100) / 100).toBe(t.totalAmount)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('machine hour rate (master/machineCost.ts)', () => {
  const m = { shiftCapacityHours: '8', shiftsPerDay: '1', workingDaysPerMonth: '26', utilizationPercent: '80', energyRatingKw: '15', avgLoadPercent: '70' }

  test('available and productive hours, string inputs', () => {
    expect(mc.monthlyHours({})).toBe(208)
    expect(mc.monthlyHours({ shiftCapacityHours: '12', shiftsPerDay: 2, workingDaysPerMonth: '25' })).toBe(600)
    expect(mc.productiveHours(m)).toBeCloseTo(166.4, 9)
  })

  test('utilization: own → shop default → 80, clamped 1–100', () => {
    expect(mc.utilizationPercent({})).toBe(80)
    expect(mc.utilizationPercent({ defaultUtilizationPercent: '70' })).toBe(70)
    expect(mc.utilizationPercent({ utilizationPercent: 150 })).toBe(100)
  })

  test('each basis converts to ₹ per productive hour', () => {
    expect(mc.lineCostPerHour({ basis: 'PER_HOUR', amount: '100' } as never, m)).toBe(125)
    expect(mc.lineCostPerHour({ basis: 'PER_MONTH', amount: '20800' } as never, m)).toBe(125)
    expect(mc.lineCostPerHour({ basis: 'PER_YEAR', amount: '249600' } as never, m)).toBe(125)
    expect(mc.lineCostPerHour({ basis: 'PER_KWH', amount: '10' } as never, m)).toBe(150) // 10 × 15 kW (full rated power)
    expect(mc.lineCostPerHour({ basis: 'PER_HOUR', amount: 'abc' } as never, m)).toBe(0)
  })

  test('depreciation: straight line over useful life, else yearly rate %', () => {
    const life = { ...m, purchaseCost: '1000000', installationCost: '0', salvageValue: '100000', usefulLifeYears: '10' }
    expect(mc.depreciationPerHour(life)).toBe(45.07) // 900000 / (10 × 166.4 × 12)
    const rate = { ...m, purchaseCost: '1000000', depreciationRate: '15' }
    expect(mc.depreciationPerHour(rate)).toBe(75.12) // 150000 / 1996.8
    expect(mc.depreciationPerHour({ ...life, salvageValue: '5000000' })).toBe(0)
  })

  // BUG (low): each line's perHour is rounded on its own but the total is rounded from the raw sum, so the
  // breakdown on Machine detail does not add up to the rate shown (off by a paisa or more).
  test('BUG: displayed per-line rates add up to the displayed total', () => {
    const { costs, rate } = mc.withRate({ shiftCapacityHours: 1, shiftsPerDay: 1, workingDaysPerMonth: 1, utilizationPercent: 100 } as never, [
      { basis: 'PER_HOUR', amount: '0.334' }, { basis: 'PER_HOUR', amount: '0.334' }, { basis: 'PER_HOUR', amount: '0.334' },
    ] as never)
    const sum = Math.round(costs.reduce((s, c) => s + c.perHour, 0) * 100) / 100
    expect(sum).toBe(rate.running)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('master helpers', () => {
  test('pct / money / ageing buckets', () => {
    expect(pct(1, 3)).toBe(33.3)
    expect(pct(5, 0)).toBeNull()
    expect(money(0.1 + 0.2)).toBe(0.3)
    expect(agingBucket(0)).toBe('0-30')
    expect(agingBucket(30)).toBe('0-30')
    expect(agingBucket(31)).toBe('31-60')
    expect(agingBucket(90)).toBe('61-90')
    expect(agingBucket(91)).toBe('90+')
  })

  test('daysBetween floors whole days', () => {
    expect(daysBetween(new Date('2026-01-01T00:00:00Z'), new Date('2026-01-31T23:00:00Z'))).toBe(30)
  })

  test('hr monthRange covers the whole month incl. leap February, on the company clock (IST by default)', () => {
    const r = monthRange(2, 2028)
    expect(r.from.toISOString()).toBe('2028-01-31T18:30:00.000Z') // 1 Feb 00:00 IST
    expect(r.to.toISOString()).toBe('2028-02-29T18:29:59.999Z')   // 29 Feb 23:59:59.999 IST
  })

  test('toDate', () => {
    expect(toDate('')).toBeUndefined()
    expect(toDate('not a date')).toBeUndefined()
    expect(toDate('2026-10-11')?.toISOString().slice(0, 10)).toBe('2026-10-11')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('shared validators (utils/validation.ts)', () => {
  test('listQuery: limit is accepted as pageSize, > 500 rejected, unknown keys stripped', () => {
    expect(listQuery.parse({ page: '2', limit: '50', junk: 'x' })).toEqual({ page: 2, pageSize: 50 } as never)
    expect(listQuery.safeParse({ pageSize: '501' }).success).toBe(false)
    expect(listQuery.safeParse({ page: '0' }).success).toBe(false)
  })

  test('optUuid / bool / optDate', () => {
    expect(optUuid.parse('')).toBeNull()
    expect(optUuid.safeParse('abc').success).toBe(false)
    expect(bool.parse('false')).toBe(false)
    expect(bool.safeParse('1').success).toBe(false)
    expect(optDate.parse('')).toBeNull()
    expect(optDate.safeParse('31/31/2026').success).toBe(false)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('procurement / stores validators', () => {
  // A PO receipt needs the vendor's challan number (it names the lots)
  const line = (l: Record<string, unknown>) => ({ challanNo: 'DC-1', items: [{ poItemId: UUID, ...l }] })

  test('GRN: accepted defaults to received − rejected', () => {
    const r = receivePoSchema.parse(line({ qtyReceived: '10', qtyRejected: '2' }))
    expect(r.items[0].qtyAccepted).toBe(8)
  })

  test('GRN: accepted + rejected > received is refused', () => {
    expect(receivePoSchema.safeParse(line({ qtyReceived: '10', qtyAccepted: '10', qtyRejected: '2' })).success).toBe(false)
  })

  // BUG (medium): accepted + rejected < received passes. The GRN records 10 received, the ledger gets +5 and the
  // PO line's qtyReceived goes up by 10 — 5 units are on the books as received but are nowhere (not stock, not
  // rejected). procurement.validators.ts:74 should require accepted + rejected === received.
  test('BUG: GRN refuses received quantity that is neither accepted nor rejected', () => {
    expect(receivePoSchema.safeParse(line({ qtyReceived: '10', qtyAccepted: '5', qtyRejected: '0' })).success).toBe(false)
  })

  test('GRN: duplicate PO line in one receipt is refused', () => {
    expect(receivePoSchema.safeParse({ items: [{ poItemId: UUID, qtyReceived: 1 }, { poItemId: UUID, qtyReceived: 2 }] }).success).toBe(false)
  })

  test('stock adjustment of zero is refused, a reason is required', () => {
    expect(adjustStockSchema.safeParse({ qty: 0, notes: 'x' }).success).toBe(false)
    expect(adjustStockSchema.safeParse({ qty: -3, notes: '' }).success).toBe(false)
    expect(adjustStockSchema.parse({ qty: '-3', notes: 'count' }).qty).toBe(-3)
  })

  test('material return needs a positive qty', () => {
    expect(returnMaterialSchema.safeParse({ materialLotId: UUID, materialId: UUID, qtyReturned: 0, notes: 'x' }).success).toBe(false)
  })
})

describe('PO receipt challan', () => {
  test('a PO receipt without the challan number is refused (the lots are named after it)', () => {
    expect(receivePoSchema.safeParse({ items: [{ poItemId: UUID, qtyReceived: '10' }] }).success).toBe(false)
  })
})
