// Run: bun test tests/companyRules.test.ts   (from apps/api) — per-company rules: numbering, salary, secrets (no database)
import { test, expect } from 'bun:test'
process.env.DATABASE_URL ??= 'postgres://x:x@127.0.0.1:1/never_connects'
process.env.JWT_SECRET ??= 'x'.repeat(48)
const { formatNumber, counterKey, financialYear, gstNumberProblem, DEFAULT_FORMAT } = await import('../src/utils/documentNumber')
const { salaryFor, DEFAULT_SALARY_RULES } = await import('../src/modules/hr/salaryMaths')
const { sealSecret, openSecret, secretHint } = await import('../src/services/secretBox')

test('no choice made = the numbers stay exactly as before (INV-26-00042)', () => {
  expect(formatNumber({ ...DEFAULT_FORMAT, prefix: 'INV', padLength: 5 }, 42, '2026-11-24')).toBe('INV-26-00042')
})

test('financial-year numbering: GP/26-27/0042 in November, GP/25-26/… in March', () => {
  const f = { prefix: 'GP', year: 'FY' as const, separator: '/' as const, padLength: 4, resetEachYear: true }
  expect(formatNumber(f, 42, '2026-11-24')).toBe('GP/26-27/0042')
  expect(formatNumber(f, 7, '2026-03-31')).toBe('GP/25-26/0007')
  expect(financialYear('2026-04-01').label).toBe('26-27')
})

test('reset each year keeps a separate counter per year; without reset one counter', () => {
  expect(counterKey('INVOICE', { year: 'FY', resetEachYear: true }, '2026-11-24')).toBe('INVOICE@FY2026')
  expect(counterKey('INVOICE', { year: 'FY', resetEachYear: true }, '2027-03-31')).toBe('INVOICE@FY2026')
  expect(counterKey('INVOICE', { year: 'FY', resetEachYear: true }, '2027-04-01')).toBe('INVOICE@FY2027')
  expect(counterKey('INVOICE', { year: 'YYYY', resetEachYear: true }, '2027-01-02')).toBe('INVOICE@2027')
  expect(counterKey('INVOICE', { year: 'YY', resetEachYear: false }, '2027-01-02')).toBe('INVOICE')
})

test('GST documents must fit 16 characters', () => {
  expect(gstNumberProblem({ prefix: 'GP', year: 'FY', separator: '/', padLength: 5, resetEachYear: true })).toBeNull() // GP/26-27/99999 = 14
  expect(gstNumberProblem({ prefix: 'GLOBEPREC', year: 'FY', separator: '/', padLength: 5, resetEachYear: true })).toContain('limit is 16')
  expect(formatNumber({ prefix: 'Q', year: 'NONE', separator: '-', padLength: 5, resetEachYear: false }, 42, '2026-11-24')).toBe('Q-00042')
})

const pay = { wageType: 'DAILY' as const, wageAmount: 650, otRatePerHour: null, pfApplicable: true, esiApplicable: true }
const month = { present: 20, halfDay: 0, leave: 1, weekOff: 4, holiday: 1, absent: 0, unmarked: 0, overtimeHours: 4 }
const none = { incentive: 0, otherAddition: 0, advance: 0, otherDeduction: 0 }

test('a company that pays daily workers for holidays and uses OT × 1.5 on a 9-hour day', () => {
  const rules = { ...DEFAULT_SALARY_RULES, dailyPaysHoliday: true, otMultiplier: 1.5, hoursPerDay: 9 }
  const s = salaryFor(pay, month, 30, none, rules)
  expect(s.paidDays).toBe(21)                 // 20 worked + 1 holiday
  expect(s.basicEarned).toBe(13650)
  expect(s.otRate).toBe(108.33)               // 650 ÷ 9 × 1.5
  expect(salaryFor(pay, month, 30, none).paidDays).toBe(20) // built-in: holidays not paid to daily workers
})

test('PF rate / ceiling and ESI rounding come from the company', () => {
  const rules = { ...DEFAULT_SALARY_RULES, pfRatePct: 10, pfWageCeiling: 12000, esiRoundUp: false }
  const s = salaryFor({ ...pay, wageType: 'MONTHLY', wageAmount: 18000 }, { ...month, present: 30, leave: 0, weekOff: 0, holiday: 0, overtimeHours: 0 }, 30, none, rules)
  expect(s.pf).toBe(1200)                     // 10 % of 12 000
  expect(s.esi).toBe(135)                     // 0.75 % of 18 000 = 135.00
})

test('keys are stored sealed, opened back, and only "last 4" is shown', () => {
  const sealed = sealSecret('EAAG-whatsapp-token-1234')
  expect(sealed.startsWith('v1:')).toBe(true)
  expect(sealed).not.toContain('whatsapp')
  expect(openSecret(sealed)).toBe('EAAG-whatsapp-token-1234')
  expect(secretHint(sealed)).toEqual({ set: true, last4: '1234' })
  expect(openSecret(sealed.replace(/.$/, sealed.endsWith('A') ? 'B' : 'A'))).toBeNull() // tampered
  expect(secretHint(null)).toEqual({ set: false, last4: null })
})
