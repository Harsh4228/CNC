// Salary of one person for one month (HR → Salary). Pure: no database. Rupee figures are rounded once each.
//
// Rules (the common Indian factory practice; the owner can change them here in one place):
// - MONTHLY pay: wage × paid days ÷ days in the month. Paid days = days worked (present + ½ × half days) + leave
//   + week offs + holidays. Absent and unmarked days are not paid.
// - DAILY pay: wage × days worked. Leave, week offs and holidays are not paid.
// - Overtime: the person's OT rate, else twice the ordinary hourly rate (Factories Act s.59); ordinary hourly =
//   daily rate ÷ 8, daily rate = monthly wage ÷ days in month for monthly staff.
// - PF (employee share): 12 % of the basic earned, on at most ₹15 000 (EPF wage ceiling).
// - ESI (employee share): 0.75 % of gross when the monthly wage is ₹21 000 or less; rounded UP to the rupee (ESIC rule).
// - Net = gross − PF − ESI − advance − other deductions, rounded to the rupee.

export const PF_RATE = 0.12
export const PF_WAGE_CEILING = 15_000
export const ESI_RATE = 0.0075
export const ESI_WAGE_LIMIT = 21_000
export const OT_MULTIPLIER = 2
export const HOURS_PER_DAY = 8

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

export const otRateOf = (p: PaySetting, daysInMonth: number) =>
  p.otRatePerHour ?? r2(ordinaryDailyRate(p, daysInMonth) / HOURS_PER_DAY * OT_MULTIPLIER)

export const salaryFor = (p: PaySetting, a: MonthAttendance, daysInMonth: number, m: ManualParts) => {
  const daysWorked = a.present + a.halfDay / 2
  const paidDays = p.wageType === 'MONTHLY' ? Math.min(daysInMonth, daysWorked + a.leave + a.weekOff + a.holiday) : daysWorked
  const basicEarned = r2(p.wageType === 'MONTHLY' ? p.wageAmount * paidDays / daysInMonth : p.wageAmount * daysWorked)
  const otRate = otRateOf(p, daysInMonth)
  const otAmount = r2(a.overtimeHours * otRate)
  const gross = r2(basicEarned + otAmount + m.incentive + m.otherAddition)
  const pf = p.pfApplicable ? rupee(Math.min(basicEarned, PF_WAGE_CEILING) * PF_RATE) : 0
  // ESI eligibility is by the wage rate for a full month, not by this month's (maybe short) earnings
  const monthlyWage = p.wageType === 'MONTHLY' ? p.wageAmount : p.wageAmount * 26
  const esi = p.esiApplicable && monthlyWage <= ESI_WAGE_LIMIT ? Math.ceil(r2(gross * ESI_RATE)) : 0
  const netPay = rupee(gross - pf - esi - m.advance - m.otherDeduction)
  return {
    daysWorked, paidDays, absentDays: a.absent + a.unmarked, otHours: a.overtimeHours, otRate,
    basicEarned, otAmount, incentive: m.incentive, otherAddition: m.otherAddition, gross, pf, esi,
    advance: m.advance, otherDeduction: m.otherDeduction, netPay,
  }
}
