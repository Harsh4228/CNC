// Pure helpers shared by the shopfloor controllers and shopfloorOps: shift slots, rounding, day windows, job progress.
import { downtimeReasonEnum } from '@/db/schema'
import { companyClockOf, companyDay, companyDayBounds } from '@/services/companyClock'

// 23 one-hour slots starting at the 08:30 shift start
export const SHIFT_HOURS = [
  '08:30', '09:30', '10:30', '11:30', '12:30', '13:30',
  '14:30', '15:30', '16:30', '17:30', '18:30', '19:30',
  '20:30', '21:30', '22:30', '23:30', '00:30', '01:30',
  '02:30', '03:30', '04:30', '05:30', '06:30',
]

export const DOWNTIME_CATEGORIES = downtimeReasonEnum.enumValues

export const round = (v: number, dp = 1) => Math.round(v * 10 ** dp) / 10 ** dp
export const pct = (part: number, whole: number, dp = 1) => (whole > 0 ? round((part / whole) * 100, dp) : 0)

/** Floors a timestamp to its :30 slot key, e.g. 09:47 → '09:30', 10:12 → '09:30'. */
export const slotKeyFor = (d: Date) => {
  // The company's wall clock, not the server's
  const { hour: h, minute: m } = companyClockOf(d)
  const slotMinutes = m >= 30 ? h * 60 + 30 : ((h - 1 + 24) % 24) * 60 + 30
  const slotH = Math.floor(slotMinutes / 60) % 24
  return `${String(slotH).padStart(2, '0')}:${String(slotMinutes % 60).padStart(2, '0')}`
}

/** A day on the company's calendar: `target` is its date at UTC midnight (for the 'YYYY-MM-DD' label) */
export const dayWindow = (date?: string) => {
  const day = date ? date.slice(0, 10) : companyDay()
  const { start, end } = companyDayBounds(day)
  return { target: new Date(`${day}T00:00:00Z`), start, end }
}

/** Progress figures shared by every job-card payload the shopfloor sends. */
export const withProgress = <T extends { plannedQty: string | null; goodQty: string | null; rejectQty?: string | null }>(jc: T) => {
  const planned = Number(jc.plannedQty ?? 0)
  const good = Number(jc.goodQty ?? 0)
  const reject = Number(jc.rejectQty ?? 0)
  return {
    ...jc,
    remainingQty: Math.max(0, planned - good),
    progressPct: planned > 0 ? Math.round((good / planned) * 100) : 0,
    totalProcessedQty: good + reject,
  }
}
