// Run: bun test   (from apps/api) — which separators each document may use (no database)
import { test, expect } from 'bun:test'

process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/x'
process.env.JWT_SECRET ??= 'x'.repeat(40)
const { numberingProblems } = await import('../src/modules/admin/companyRules')

test('GST documents: only "-", "/" or none', () => {
  expect(numberingProblems({ INVOICE: { separator: '/' } }, {})).toEqual([])
  expect(numberingProblems({ INVOICE: { separator: '' } }, {})).toEqual([])
  expect(numberingProblems({ INVOICE: { separator: '_' } }, {})[0]).toContain('GST allows only')
})

test('job card and task numbers: no "/" (read back from QR codes)', () => {
  expect(numberingProblems({ JOB_CARD: { separator: '/' } }, {})[0]).toContain('cannot be used')
  expect(numberingProblems({ LOT_TASK: { separator: '/' } }, {})[0]).toContain('cannot be used')
  expect(numberingProblems({ JOB_CARD: { separator: '.' } }, {})).toEqual([])
})

test('other documents take any separator', () => {
  expect(numberingProblems({ PURCHASE_ORDER: { separator: '.' }, NCR: { separator: '/' } }, {})).toEqual([])
})
