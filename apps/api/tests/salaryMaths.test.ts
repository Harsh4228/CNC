// Run: bun test tests/salaryMaths.test.ts   (from apps/api) — salary of one month (no database)
import { test, expect } from 'bun:test'
import { salaryFor, otRateOf, DEFAULT_SALARY_RULES } from '../src/modules/hr/salaryMaths'

const none = { incentive: 0, otherAddition: 0, advance: 0, otherDeduction: 0 }
const monthly = { wageType: 'MONTHLY' as const, wageAmount: 18000, otRatePerHour: null, pfApplicable: true, esiApplicable: true }

test('monthly operator, 30-day month: 24 worked + 4 week offs + 1 leave, 1 absent; 10 h OT', () => {
  // A company that pays overtime at double (Company rules → Salary: multiplier 2)
  const s = salaryFor(monthly, { present: 23, halfDay: 2, leave: 1, weekOff: 4, holiday: 0, absent: 1, unmarked: 0, overtimeHours: 10 }, 30, { ...none, incentive: 1200, advance: 2000 }, { ...DEFAULT_SALARY_RULES, otMultiplier: 2 })
  expect(s.daysWorked).toBe(24)
  expect(s.paidDays).toBe(29)
  expect(s.basicEarned).toBe(17400) // 18 000 × 29 / 30
  expect(s.otRate).toBe(150) // 600 a day ÷ 8 × 2
  expect(s.otAmount).toBe(1500)
  expect(s.gross).toBe(20100)
  expect(s.pf).toBe(1800) // 12 % of the ₹15 000 ceiling
  expect(s.esi).toBe(151) // 0.75 % of 20 100 = 150.75 → up to 151
  expect(s.netPay).toBe(16149)
  expect(s.absentDays).toBe(1)
})

test('daily-wage helper: only days worked are paid; no PF / ESI when not applicable', () => {
  const daily = { wageType: 'DAILY' as const, wageAmount: 650, otRatePerHour: 100, pfApplicable: false, esiApplicable: false }
  const s = salaryFor(daily, { present: 20, halfDay: 1, leave: 2, weekOff: 4, holiday: 1, absent: 0, unmarked: 3, overtimeHours: 6 }, 31, none)
  expect(s.paidDays).toBe(20.5)
  expect(s.basicEarned).toBe(13325)
  expect(s.otAmount).toBe(600)
  expect(s.pf + s.esi).toBe(0)
  expect(s.netPay).toBe(13925)
  expect(s.absentDays).toBe(3)
})

test('ESI only up to ₹21 000 a month; PF on the basic earned below the ceiling', () => {
  const high = { ...monthly, wageAmount: 25000 }
  expect(salaryFor(high, { present: 30, halfDay: 0, leave: 0, weekOff: 0, holiday: 0, absent: 0, unmarked: 0, overtimeHours: 0 }, 30, none).esi).toBe(0)
  const short = salaryFor({ ...monthly, wageAmount: 12000 }, { present: 15, halfDay: 0, leave: 0, weekOff: 0, holiday: 0, absent: 15, unmarked: 0, overtimeHours: 0 }, 30, none)
  expect(short.basicEarned).toBe(6000)
  expect(short.pf).toBe(720)
})

test('paid days never pass the days in the month; the set OT rate wins', () => {
  const s = salaryFor(monthly, { present: 31, halfDay: 0, leave: 0, weekOff: 0, holiday: 1, absent: 0, unmarked: 0, overtimeHours: 0 }, 31, none)
  expect(s.paidDays).toBe(31)
  expect(otRateOf({ ...monthly, otRatePerHour: 175 }, 30)).toBe(175)
  // No own rate, built-in rules: the ordinary hourly rate, not doubled (600 a day ÷ 8)
  expect(otRateOf(monthly, 30)).toBe(75)
})
