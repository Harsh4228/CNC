// Delivery schedules: which dated quantities of an order line are covered by what was dispatched. Pure: no database.
// Dispatched pieces cover the earliest dates first (customers count deliveries against the oldest open schedule).
// A line is DONE when fully covered, SHORT when partly, OVERDUE when not fully covered and its date has passed,
// DUE when nothing is covered yet and the date is today or later.

const r3 = (v: number) => Math.round(v * 1000) / 1000

export interface ScheduleLine { id: string; dueDate: string; qty: number }
export type ScheduleState = 'DONE' | 'SHORT' | 'OVERDUE' | 'DUE'

export interface CoveredLine extends ScheduleLine { covered: number; short: number; state: ScheduleState }

export const coverSchedule = (lines: ScheduleLine[], dispatched: number, today: string): CoveredLine[] => {
  let left = Math.max(0, dispatched)
  return [...lines]
    .sort((a, b) => (a.dueDate === b.dueDate ? a.id.localeCompare(b.id) : a.dueDate.localeCompare(b.dueDate)))
    .map(l => {
      const covered = r3(Math.min(l.qty, left))
      left = r3(left - covered)
      const short = r3(l.qty - covered)
      const state: ScheduleState = short <= 0 ? 'DONE' : l.dueDate < today ? 'OVERDUE' : covered > 0 ? 'SHORT' : 'DUE'
      return { ...l, covered, short, state }
    })
}

/** Message when a schedule does not fit the order line, else null */
export const scheduleProblem = (lines: { dueDate: string; qty: number }[], orderedQty: number): string | null => {
  if (lines.some(l => !(l.qty > 0))) return 'Every schedule line needs a quantity above 0'
  const dates = lines.map(l => l.dueDate)
  if (new Set(dates).size !== dates.length) return 'Two schedule lines have the same date: put them in one'
  const total = r3(lines.reduce((s, l) => s + l.qty, 0))
  if (total > orderedQty + 1e-9) return `The schedule adds up to ${total}, more than the ${orderedQty} ordered`
  return null
}
