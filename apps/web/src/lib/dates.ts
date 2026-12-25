// Days for date boxes and default dates, always in the person's own clock. Never use
// `new Date().toISOString().slice(0, 10)` for "today": that is the UTC date, and before 05:30 IST it is yesterday.
// Showing dates to people: formatDate / formatDateTime in lib/utils.ts.

/** A date as YYYY-MM-DD in the local clock (what a date box holds) */
export const toLocalDay = (date: Date): string =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

/** Today as YYYY-MM-DD (local) — the default of every date box */
export const todayISO = (): string => toLocalDay(new Date())

/** n days from today (negative: in the past) as YYYY-MM-DD (local) */
export const daysFromToday = (days: number): string => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return toLocalDay(date)
}

/** A stored date ("2026-12-25") or timestamp ("2026-12-25T04:00:00Z") as the value of a date box; '' when empty */
export const dateInputValue = (value: string | Date | null | undefined): string => {
  if (!value) return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : toLocalDay(date)
}
