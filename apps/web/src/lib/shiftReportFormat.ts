// Display helpers shared by the operator-shift and machine-hourly report pages.

/** Clock time (08:30) on the plant's wall clock — the report times are stored in UTC */
export const clock = (iso: string | null | undefined, tz: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) : '—'

/** 12-hour clock with am / pm: 01:30 pm */
export const clockAmPm = (iso: string | null | undefined, tz: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }).toLowerCase() : '—'

/** 1 h 05 m  (minutes in, may be fractional) */
export const hm = (min: number | null | undefined) => {
  if (min === null || min === undefined) return '—'
  const total = Math.round(min)
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} m` : `${m} m`
}

export const words = (s: string | null | undefined) =>
  s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase()) : ''

/** Today on the plant's calendar as YYYY-MM-DD */
export const todayIn = (tz: string) =>
  new Date().toLocaleDateString('en-CA', { timeZone: tz })

export const PLANT_TZ = 'Asia/Kolkata'

/** Colour classes per time category (operator timeline and machine hour bars) */
export const CATEGORY_STYLE: Record<string, string> = {
  WORK: 'bg-emerald-500',
  RUNNING: 'bg-emerald-500',
  BREAK: 'bg-sky-400',
  SCHEDULED_BREAK: 'bg-sky-200',
  STOPPED: 'bg-red-400',
  NO_OPERATOR: 'bg-amber-400',
  NOT_ARRIVED: 'bg-amber-300',
  HANDED_OVER: 'bg-slate-300',
  UNBOOKED: 'bg-slate-200',
  IDLE: 'bg-slate-200',
}

export const CATEGORY_TEXT: Record<string, string> = {
  WORK: 'Working', RUNNING: 'Running', BREAK: 'On break', SCHEDULED_BREAK: 'Scheduled break (not logged)', STOPPED: 'Stopped',
  NO_OPERATOR: 'No operator', NOT_ARRIVED: 'Not arrived yet', HANDED_OVER: 'Handed over', UNBOOKED: 'Unbooked', IDLE: 'Idle',
}

/** Saves a blob as a file download */
export const saveBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}
