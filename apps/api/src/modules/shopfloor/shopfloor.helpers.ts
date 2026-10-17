// Pure helpers shared by the shopfloor controllers and shopfloorOps: shift slots, rounding, day windows, job progress.
import { downtimeReasonEnum } from '@/db/schema'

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
  const h = d.getHours()
  const m = d.getMinutes()
  const slotMinutes = m >= 30 ? h * 60 + 30 : ((h - 1 + 24) % 24) * 60 + 30
  const slotH = Math.floor(slotMinutes / 60) % 24
  return `${String(slotH).padStart(2, '0')}:${String(slotMinutes % 60).padStart(2, '0')}`
}

export const dayWindow = (date?: string) => {
  const target = date ? new Date(date) : new Date()
  const start = new Date(target)
  start.setHours(0, 0, 0, 0)
  const end = new Date(target)
  end.setHours(23, 59, 59, 999)
  return { target, start, end }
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
