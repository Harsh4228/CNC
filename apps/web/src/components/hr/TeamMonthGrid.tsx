// HR → Attendance → Month summary, the picture: the month's totals for everyone (cards), then one row per person with
// a small coloured square per day (P present · H half day · A absent · L leave · O off / holiday · empty = not marked)
// and that person's totals at the end — days worked (present + half of the half days), leave, absent, overtime.
// The numbers are the server's month summary (the same rules the salary run uses); the squares are its day marks.
import { cn } from '@/lib/utils'

export type DayStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE' | 'WEEK_OFF' | 'HOLIDAY'
export interface TeamRow {
  employee: { id: string; code: string; name: string; department: string | null }
  present: number; halfDay: number; absent: number; leave: number; weekOff: number; holiday: number
  daysWorked: number; overtimeHours: number; unmarked: number
  marks?: Record<string, DayStatus>
}

const LOOK: Record<DayStatus, { code: string; cls: string; label: string }> = {
  PRESENT: { code: 'P', cls: 'bg-emerald-500 text-white', label: 'Present' },
  HALF_DAY: { code: 'H', cls: 'bg-amber-400 text-amber-950', label: 'Half day' },
  ABSENT: { code: 'A', cls: 'bg-red-500 text-white', label: 'Absent' },
  LEAVE: { code: 'L', cls: 'bg-sky-500 text-white', label: 'Leave' },
  WEEK_OFF: { code: 'O', cls: 'bg-slate-300 text-slate-700', label: 'Week off' },
  HOLIDAY: { code: 'O', cls: 'bg-slate-300 text-slate-700', label: 'Holiday' },
}

export function TeamMonthTotals({ rows }: { rows: TeamRow[] }) {
  const sum = (k: keyof Pick<TeamRow, 'daysWorked' | 'leave' | 'absent' | 'halfDay' | 'overtimeHours' | 'unmarked'>) =>
    Math.round(rows.reduce((s, r) => s + (r[k] as number), 0) * 10) / 10
  const cards = [
    { label: 'Days worked', value: sum('daysWorked'), cls: 'text-emerald-700', hint: 'present + half of the half days, everyone' },
    { label: 'Leave days', value: sum('leave'), cls: 'text-sky-700' },
    { label: 'Absent days', value: sum('absent'), cls: 'text-red-700' },
    { label: 'Half days', value: sum('halfDay'), cls: 'text-amber-700' },
    { label: 'Overtime', value: `${sum('overtimeHours')} h`, cls: 'text-foreground' },
    { label: 'Not marked', value: sum('unmarked'), cls: sum('unmarked') ? 'text-amber-700' : 'text-muted-foreground', hint: 'days up to today with no mark' },
  ]
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((c) => (
        <div key={c.label} className="rounded-lg border bg-card px-3 py-2" title={c.hint}>
          <p className="text-xs text-muted-foreground">{c.label}</p>
          <p className={cn('font-mono text-xl font-semibold tabular-nums', c.cls)}>{c.value}</p>
        </div>
      ))}
    </div>
  )
}

export function TeamMonthGrid({ rows, daysInMonth, year, month, today, onPick }: {
  rows: TeamRow[]; daysInMonth: number; year: number; month: number; today?: string
  /** Click a name: that person's calendar */
  onPick?: (employeeId: string) => void
}) {
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1)
  const weekday = (d: number) => new Date(year, month - 1, d).getDay()
  const todayDay = today && today.startsWith(`${year}-${String(month).padStart(2, '0')}`) ? Number(today.slice(8, 10)) : null
  if (!rows.length) return <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No employees yet. Add them in HR → Employees.</p>
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="bg-muted text-muted-foreground">
              <th className="sticky left-0 z-10 min-w-44 bg-muted px-3 py-2 text-left font-semibold">Employee</th>
              {days.map((d) => (
                <th key={d} className={cn('w-7 px-0 py-1 text-center font-medium', (weekday(d) === 0 || weekday(d) === 6) && 'text-muted-foreground/70', d === todayDay && 'text-primary')}>
                  <span className="block text-[10px] leading-none">{'SMTWTFS'[weekday(d)]}</span>{d}
                </th>
              ))}
              <th className="px-2 py-2 text-right font-semibold text-emerald-700" title="Days worked">Worked</th>
              <th className="px-2 py-2 text-right font-semibold text-sky-700">Leave</th>
              <th className="px-2 py-2 text-right font-semibold text-red-700">Absent</th>
              <th className="px-2 py-2 text-right font-semibold">OT h</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee.id} className="hover:bg-muted/40">
                <td className="sticky left-0 z-10 border-t bg-card px-3 py-1.5">
                  {onPick ? <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => onPick(r.employee.id)}>{r.employee.name}</button>
                    : <span className="font-medium">{r.employee.name}</span>}
                  <span className="block font-mono text-[10px] text-muted-foreground">{r.employee.code}{r.employee.department ? ` · ${r.employee.department}` : ''}</span>
                </td>
                {days.map((d) => {
                  const st = r.marks?.[String(d)]
                  const look = st ? LOOK[st] : null
                  return (
                    <td key={d} className={cn('border-t px-0.5 py-1 text-center', (weekday(d) === 0 || weekday(d) === 6) && !look && 'bg-muted/40')}>
                      <span title={`${d}: ${look?.label ?? 'not marked'}`}
                        className={cn('mx-auto flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold', look ? look.cls : 'border border-dashed border-border', d === todayDay && 'ring-2 ring-primary ring-offset-1')}>
                        {look?.code ?? ''}
                      </span>
                    </td>
                  )
                })}
                <td className="border-t px-2 text-right font-mono font-semibold tabular-nums text-emerald-700">{r.daysWorked}</td>
                <td className="border-t px-2 text-right font-mono tabular-nums">{r.leave || '—'}</td>
                <td className={cn('border-t px-2 text-right font-mono tabular-nums', r.absent && 'font-semibold text-red-700')}>{r.absent || '—'}</td>
                <td className="border-t px-2 text-right font-mono tabular-nums">{r.overtimeHours || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        {(['PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WEEK_OFF'] as DayStatus[]).map((s) => (
          <span key={s} className="flex items-center gap-1"><span className={cn('flex h-4 w-4 items-center justify-center rounded text-[9px] font-semibold', LOOK[s].cls)}>{LOOK[s].code}</span>{s === 'WEEK_OFF' ? 'Off / holiday' : LOOK[s].label}</span>
        ))}
        <span className="flex items-center gap-1"><span className="h-4 w-4 rounded border border-dashed" />Not marked</span>
      </div>
    </div>
  )
}
