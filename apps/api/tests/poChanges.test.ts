// Run: bun test   (from apps/api) — part deliveries, closing short, extra quantity (no database)
import { test, expect } from 'bun:test'

process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
process.env.JWT_SECRET ??= 'x'.repeat(40)
const { pendingOf, statusOfLines, excessOf } = await import('../src/modules/procurement/poChanges')

const line = (qty: number, rec: number, short = 0) => ({ qty: String(qty), qtyReceived: String(rec), qtyShortClosed: String(short) })

test('pending = ordered − received − closed short, never below 0', () => {
  expect(pendingOf(line(100, 40))).toBe(60)
  expect(pendingOf(line(100, 40, 60))).toBe(0)
  expect(pendingOf(line(100, 120))).toBe(0)
})

test('status from the lines', () => {
  expect(statusOfLines([line(100, 0), line(50, 0)])).toBe('SENT')
  expect(statusOfLines([line(100, 40), line(50, 0)])).toBe('PARTIAL')
  expect(statusOfLines([line(100, 100), line(50, 50)])).toBe('RECEIVED')
  // vendor sent 40, the rest closed short → done, but closed (not fully received)
  expect(statusOfLines([line(100, 40, 60), line(50, 50)])).toBe('CLOSED')
  // one line closed short, another still coming → still part received
  expect(statusOfLines([line(100, 40, 60), line(50, 10)])).toBe('PARTIAL')
})

test('extra quantity: within tolerance is fine, above needs approval', () => {
  expect(excessOf(100, 100, 100, 0)).toEqual({ excess: 0, allowed: 0, overTolerance: false })
  expect(excessOf(120, 100, 100, 0)).toEqual({ excess: 20, allowed: 0, overTolerance: true })
  expect(excessOf(104, 100, 100, 5)).toEqual({ excess: 4, allowed: 5, overTolerance: false })
  expect(excessOf(106, 100, 100, 5).overTolerance).toBe(true)
  // a line closed short has nothing pending: anything more is extra
  expect(excessOf(10, 0, 100, 0).overTolerance).toBe(true)
})
