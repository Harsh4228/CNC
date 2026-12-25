// Salary of one person for one month (HR → Salary). Pure: no database. Rupee figures are rounded once each.
//
// Rules (the common Indian factory practice by default; every company sets its own in Company rules → Salary):
// - MONTHLY pay: wage × paid days ÷ days in the month. Paid days = days worked (present + ½ × half days) + leave
//   + week offs + holidays. Absent and unmarked days are not paid.
// - DAILY pay: wage × days worked. Leave, week offs and holidays are not paid.
// - Overtime: the person's own OT rate (HR decides it per person), else the ordinary hourly rate × the company's
//   overtime multiplier (built-in 1: not doubled; a company may set 2 in Company rules → Salary); ordinary hourly =
//   daily rate ÷ 8, daily rate = monthly wage ÷ days in month for monthly staff.
// - PF (employee share): 12 % of the basic earned, on at most ₹15 000 (EPF wage ceiling).
// - ESI (employee share): 0.75 % of gross when the monthly wage is ₹21 000 or less; rounded UP to the rupee (ESIC rule).
// - Net = gross − PF − ESI − advance − other deductions, rounded to the rupee.

// The numbers below are each company's own (Company rules → Salary); these are the built-in defaults.
import type { SalaryRules } from '@/services/companySettings'

export const DEFAULT_SALARY_RULES: SalaryRules = {
  pfRatePct: 12, pfWageCeiling: 15000, esiRatePct: 0.75, esiWageLimit: 21000, esiRoundUp: true, otMultiplier: 1,
  hoursPerDay: 8, dailyWageDaysPerMonth: 26, monthlyPaysLeave: true, monthlyPaysWeekOff: true, monthlyPaysHoliday: true,
  dailyPaysLeave: false, dailyPaysWeekOff: false, dailyPaysHoliday: false,
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const rupee = (v: number) => Math.round(v)

export interface PaySetting {
  wageType: 'MONTHLY' | 'DAILY'
  wageAmount: number
  otRatePerHour: number | null
  pfApplicable: boolean
  esiApplicable: boolean
}

export interface MonthAttendance {
  present: number
  halfDay: number
  leave: number
  weekOff: number
  holiday: number
  absent: number
  unmarked: number
  overtimeHours: number
}

export interface ManualParts { incentive: number; otherAddition: number; advance: number; otherDeduction: number }

export const ordinaryDailyRate = (p: PaySetting, daysInMonth: number) =>
  p.wageType === 'MONTHLY' ? p.wageAmount / daysInMonth : p.wageAmount

export const otRateOf = (p: PaySetting, daysInMonth: number, rules: SalaryRules = DEFAULT_SALARY_RULES) =>
  p.otRatePerHour ?? r2(ordinaryDailyRate(p, daysInMonth) / rules.hoursPerDay * rules.otMultiplier)

export const salaryFor = (p: PaySetting, a: MonthAttendance, daysInMonth: number, m: ManualParts, rules: SalaryRules = DEFAULT_SALARY_RULES) => {
  const daysWorked = a.present + a.halfDay / 2
  const monthly = p.wageType === 'MONTHLY'
  const paysLeave = monthly ? rules.monthlyPaysLeave : rules.dailyPaysLeave
  const paysWeekOff = monthly ? rules.monthlyPaysWeekOff : rules.dailyPaysWeekOff
  const paysHoliday = monthly ? rules.monthlyPaysHoliday : rules.dailyPaysHoliday
  const paidDays = Math.min(daysInMonth, daysWorked + (paysLeave ? a.leave : 0) + (paysWeekOff ? a.weekOff : 0) + (paysHoliday ? a.holiday : 0))
  const basicEarned = r2(monthly ? p.wageAmount * paidDays / daysInMonth : p.wageAmount * paidDays)
  const otRate = otRateOf(p, daysInMonth, rules)
  const otAmount = r2(a.overtimeHours * otRate)
  const gross = r2(basicEarned + otAmount + m.incentive + m.otherAddition)
  const pf = p.pfApplicable ? rupee(Math.min(basicEarned, rules.pfWageCeiling) * rules.pfRatePct / 100) : 0
  // ESI eligibility is by the wage rate for a full month, not by this month's (maybe short) earnings
  const monthlyWage = monthly ? p.wageAmount : p.wageAmount * rules.dailyWageDaysPerMonth
  const esiRaw = r2(gross * rules.esiRatePct / 100)
  const esi = p.esiApplicable && monthlyWage <= rules.esiWageLimit ? (rules.esiRoundUp ? Math.ceil(esiRaw) : rupee(esiRaw)) : 0
  const netPay = rupee(gross - pf - esi - m.advance - m.otherDeduction)
  return {
    daysWorked, paidDays, absentDays: a.absent + a.unmarked, otHours: a.overtimeHours, otRate,
    basicEarned, otAmount, incentive: m.incentive, otherAddition: m.otherAddition, gross, pf, esi,
    advance: m.advance, otherDeduction: m.otherDeduction, netPay,
  }
}
