// HR → Attendance → Calendar: one person's month as a calendar — each day's mark (present, half day, absent,
// leave, off) with the in / out time, the month's counts on top, today outlined, Sundays and Saturdays shaded.
// Read-only: marks are set in the Day register (or come from the tablet / the attendance machine).
// Click a day: its details under the grid (in, out, hours, overtime, note). The month's hours worked sit by the title.
import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Clock, MapPin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmployeeCombobox } from '@/components/shared/EmployeeCombobox'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { hrApi, type AttendanceStatus } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { cn } from '@/lib/utils'

interface Where { lat: number; lng: number; accuracyM: number | null }
interface DayMark { date: string; status: AttendanceStatus; inTime: string | null; outTime: string | null; overtimeMin: number; notes: string | null; source?: string; inWhere?: Where | null; outWhere?: Where | null }
interface MonthData { month: number; year: number; today: string; employee: { id: string; code: string; name: string }; days: DayMark[]; seesWhere?: boolean }

/** How each mark looks: the day's fill, its label and the short code of the legend */
const MARKS: Record<AttendanceStatus, { label: string; code: string; cell: string; text: string; dot: string }> = {
  PRESENT: { label: 'Present', code: 'P', cell: 'border-emerald-300 bg-emerald-50', text: 'text-emerald-800', dot: 'bg-emerald-600' },
  HALF_DAY: { label: 'Half day', code: 'H', cell: 'border-amber-300 bg-amber-50', text: 'text-amber-800', dot: 'bg-amber-600' },
  ABSENT: { label: 'Absent', code: 'A', cell: 'border-red-300 bg-red-50', text: 'text-red-800', dot: 'bg-red-600' },
  LEAVE: { label: 'On leave', code: 'L', cell: 'border-sky-300 bg-sky-50', text: 'text-sky-800', dot: 'bg-sky-600' },
  WEEK_OFF: { label: 'Week off', code: 'O', cell: 'border-border bg-muted', text: 'text-muted-foreground', dot: 'bg-muted-foreground' },
  HOLIDAY: { label: 'Holiday', code: 'O', cell: 'border-border bg-muted', text: 'text-muted-foreground', dot: 'bg-muted-foreground' },
}
const COUNTED: AttendanceStatus[] = ['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF']
/** Minutes between "09:05" and "17:40" (an out past midnight counts into the next day); null without both */
const minutesBetween = (inT: string | null, outT: string | null) => {
  if (!inT || !outT) return null
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  const d = m(outT) - m(inT)
  return d >= 0 ? d : d + 24 * 60
}
const hoursLabel = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function AttendanceCalendar({ employeeId: chosen, onEmployeeChange, fixed }: {
  /** The person shown (controlled); `fixed`: no picker (the employee's own profile) */
  employeeId?: string; onEmployeeChange?: (id: string) => void; fixed?: boolean
} = {}) {
  const now = new Date()
  const [ownId, setOwnId] = useState('')
  const employeeId = chosen ?? ownId
  const setEmployeeId = (id: string) => { setOwnId(id); onEmployeeChange?.(id) }
  const reduce = useReducedMotion()
  const [picked, setPicked] = useState<string | null>(null)
  const [{ month, year }, setMonthRaw] = useState({ month: now.getMonth() + 1, year: now.getFullYear() })
  const setMonth = (v: { month: number; year: number }) => { setPicked(null); setMonthRaw(v) }
  const step = (delta: number) => setMonthRaw(({ month: m, year: y }) => {
    const d = new Date(y, m - 1 + delta, 1)
    setPicked(null)
    return { month: d.getMonth() + 1, year: d.getFullYear() }
  })
  const thisMonth = month === now.getMonth() + 1 && year === now.getFullYear()

  const { data, isLoading, error } = useQuery<MonthData>({
    queryKey: ['attendance-employee-month', employeeId, month, year],
    enabled: !!employeeId,
    queryFn: () => hrApi.getAttendanceEmployeeMonth(employeeId, month, year),
  })

  const byDate = new Map((data?.days ?? []).map((d) => [d.date, d]))
  const counts = Object.fromEntries(COUNTED.map((s) => [s, 0])) as Record<AttendanceStatus, number>
  for (const d of data?.days ?? []) counts[d.status === 'HOLIDAY' ? 'WEEK_OFF' : d.status] += 1
  const daysInMonth = new Date(year, month, 0).getDate()
  const lead = new Date(year, month - 1, 1).getDay() // blank cells before the 1st (Sunday first)
  const workedMin = (data?.days ?? []).reduce((sum, d) => sum + (minutesBetween(d.inTime, d.outTime) ?? 0), 0)
  const selected = picked ? byDate.get(picked) ?? null : null
  const key = (day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {!fixed && <div className="w-full max-w-xs"><EmployeeCombobox value={employeeId} onChange={setEmployeeId} placeholder="Pick the person…" /></div>}
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <p className="min-w-36 text-center text-lg font-semibold" aria-live="polite">{MONTHS[month - 1]} {year}</p>
          <Button type="button" variant="ghost" size="icon" aria-label="Next month" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        {employeeId && workedMin > 0 && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Clock className="h-4 w-4" />Worked <span className="font-mono font-semibold text-foreground">{hoursLabel(workedMin)}</span></p>
        )}
        {!thisMonth && <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setMonth({ month: now.getMonth() + 1, year: now.getFullYear() })}>Go to this month</Button>}
      </div>

      {!employeeId ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Pick a person to see their month.</p>
      ) : isLoading ? <MachineLoader label="Loading the month…" size="sm" /> : error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 p-6 text-center text-sm text-destructive">{errorText(error) ?? 'Could not load the month.'}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {COUNTED.map((s) => (
              <div key={s} className="flex items-center justify-between rounded-lg border bg-card px-3 py-2">
                <span className="flex items-center gap-2 text-sm"><span className={cn('h-2.5 w-2.5 rounded-full', MARKS[s].dot)} />{s === 'WEEK_OFF' ? 'Off / holiday' : MARKS[s].label}</span>
                <span className={cn('font-mono text-lg font-semibold tabular-nums', counts[s] ? MARKS[s].text : 'text-muted-foreground')}>{counts[s]}</span>
              </div>
            ))}
          </div>

          <motion.div key={`${month}-${year}-${employeeId}`} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5" role="grid" aria-label={`${data?.employee.name ?? ''} — ${MONTHS[month - 1]} ${year}`}>
              {WEEKDAYS.map((w) => <div key={w} role="columnheader" className="py-1 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground"><span className="hidden sm:inline">{w}</span><span className="sm:hidden">{w[0]}</span></div>)}
              {Array.from({ length: lead }, (_, i) => <div key={`lead-${i}`} aria-hidden />)}
              {Array.from({ length: daysInMonth }, (_, i) => {
                const day = i + 1
                const date = key(day)
                const mark = byDate.get(date)
                const weekday = (lead + i) % 7
                const isToday = date === data?.today
                const look = mark ? MARKS[mark.status] : null
                return (
                  <button type="button" key={date} role="gridcell" aria-pressed={picked === date} aria-label={`${day} ${MONTHS[month - 1]}: ${look?.label ?? 'not marked'}${isToday ? ', today' : ''}`}
                    onClick={() => setPicked(picked === date ? null : date)}
                    className={cn('flex min-h-14 min-w-0 flex-col items-start rounded-md border p-1 text-left text-xs transition-colors hover:border-foreground/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring sm:min-h-24 sm:p-1.5',
                      look ? look.cell : weekday === 0 || weekday === 6 ? 'bg-muted/60' : 'bg-card',
                      isToday && 'ring-2 ring-primary ring-offset-1', picked === date && 'border-primary ring-1 ring-primary')}>
                    <span className={cn('inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-[13px]', isToday && 'bg-primary font-semibold text-primary-foreground')}>{day}</span>
                    {mark && look && (
                      <div className={cn('mt-0.5 w-full min-w-0 space-y-0.5', look.text)}>
                        <p className="font-semibold sm:hidden">{look.code}</p>
                        <p className="hidden truncate font-semibold sm:block">{look.label}</p>
                        {(mark.inTime || mark.outTime) && <p className="hidden truncate font-mono sm:block">{mark.inTime ?? '—'}–{mark.outTime ?? (isToday ? 'now' : '—')}</p>}
                        {mark.overtimeMin > 0 && <p className="hidden sm:block">OT {Math.round(mark.overtimeMin / 6) / 10} h</p>}
                        {mark.notes && <p className="hidden truncate text-muted-foreground sm:block" title={mark.notes}>{mark.notes}</p>}
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </motion.div>

          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            {(['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF'] as AttendanceStatus[]).map((s) => (
              <span key={s} className="flex items-center gap-1"><span className={cn('rounded border px-1 font-semibold', MARKS[s].cell, MARKS[s].text)}>{MARKS[s].code}</span>{s === 'WEEK_OFF' ? 'Off' : MARKS[s].label}</span>
            ))}
            <span className="flex items-center gap-1"><span className="h-3.5 w-3.5 rounded ring-2 ring-primary" />Today</span>
            <span>· Click a day for its details</span>
          </div>

          <AnimatePresence initial={false}>
            {picked && (
              <motion.section key={picked} aria-label={`Details for ${picked}`} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: 0.2 }}
                className="overflow-hidden rounded-lg border bg-card">
                <div className={cn('flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2', selected ? MARKS[selected.status].cell : 'bg-muted')}>
                  <span className={cn('flex items-center gap-2 font-semibold', selected ? MARKS[selected.status].text : 'text-muted-foreground')}>
                    <span className={cn('h-2.5 w-2.5 rounded-full', selected ? MARKS[selected.status].dot : 'bg-muted-foreground')} />{selected ? MARKS[selected.status].label : 'Not marked'}
                  </span>
                  <span className="text-sm">{new Date(`${picked}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-4">
                  <Detail label="In" mono>{selected?.inTime ?? '—'}</Detail>
                  <Detail label="Out" mono>{selected?.outTime ?? (selected?.inTime && picked === data?.today ? 'Still in' : '—')}</Detail>
                  <Detail label="Worked" mono>{selected && minutesBetween(selected.inTime, selected.outTime) !== null ? hoursLabel(minutesBetween(selected.inTime, selected.outTime) as number) : '—'}</Detail>
                  <Detail label="Overtime" mono>{selected?.overtimeMin ? hoursLabel(selected.overtimeMin) : '—'}</Detail>
                  {selected?.source === 'SELF' && <Detail label="Marked by">Self check-in</Detail>}
                  {data?.seesWhere && selected?.source === 'SELF' && <Detail label="Checked in from"><WhereLink where={selected.inWhere} /></Detail>}
                  {data?.seesWhere && selected?.source === 'SELF' && selected.outTime && <Detail label="Checked out from"><WhereLink where={selected.outWhere} /></Detail>}
                  {selected?.notes && <div className="col-span-full"><Detail label="Note">{selected.notes}</Detail></div>}
                  {!selected && <p className="col-span-full text-muted-foreground">No mark for this day. Set it in the Day register.</p>}
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  )
}

function Detail({ label, mono = false, children }: { label: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={mono ? 'font-mono' : ''}>{children}</span>
    </div>
  )
}

/** A check-in point as a map link (opens in a new tab), with the GPS accuracy; "Not shared" when none */
function WhereLink({ where }: { where?: Where | null }) {
  if (!where) return <span className="text-muted-foreground">Not shared</span>
  return (
    <a className="inline-flex items-center gap-1 text-primary hover:underline" target="_blank" rel="noopener noreferrer"
      href={`https://www.google.com/maps?q=${where.lat},${where.lng}`}>
      <MapPin className="h-3.5 w-3.5" />
      <span className="font-mono text-xs">{where.lat.toFixed(5)}, {where.lng.toFixed(5)}</span>
      {where.accuracyM !== null && <span className="text-xs text-muted-foreground">±{where.accuracyM} m</span>}
    </a>
  )
}
