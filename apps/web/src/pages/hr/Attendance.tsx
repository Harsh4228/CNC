// HR → Attendance. "Day register": one row per employee for the chosen day, with the first / last time the operator
// was active on the tablet; HR marks present / absent / leave and in / out times, or fills the unmarked rows from the
// tablet in one press, then saves. "Month summary": days worked, absences and overtime per employee, for salary.
// The server converts in / out between the plant clock and UTC (modules/hr/attendance.logic.ts).
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { CalendarCheck, Clock, Tablet, Upload, UserX, Users } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi, type AttendanceEntryInput, type AttendanceStatus } from '@/lib/api'
import { AttendanceImportDialog } from '@/components/hr/AttendanceImportDialog'
import { usePermissions } from '@/hooks/usePermissions'
import { DateInput } from '@/components/ui/date-input'
import { AttendanceCalendar } from '@/components/hr/AttendanceCalendar'
import { TeamMonthGrid, TeamMonthTotals, type DayStatus } from '@/components/hr/TeamMonthGrid'

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  LEAVE: 'Leave',
  WEEK_OFF: 'Week off',
  HOLIDAY: 'Holiday',
}
const STATUSES = Object.keys(STATUS_LABEL) as AttendanceStatus[]
const NOT_MARKED = 'NONE'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

interface DayRow {
  employee: { id: string; code: string; name: string; department: string | null; isActive: boolean }
  shift: { id: string; name: string; startTime: string; endTime: string } | null
  mark: {
    status: AttendanceStatus; inTime: string | null; outTime: string | null; hours: number | null
    overtimeMin: number; notes: string | null; source: 'MANUAL' | 'TABLET' | 'IMPORT'
  } | null
  tablet: { firstTime: string; lastTime: string } | null
}
interface DayData {
  date: string
  rows: DayRow[]
  totals: { employees: number; present: number; halfDay: number; absent: number; off: number; unmarked: number; seenOnTablet: number }
}
interface SummaryRow {
  employee: { id: string; code: string; name: string; department: string | null; isActive: boolean }
  shiftName: string | null
  present: number; halfDay: number; absent: number; leave: number; weekOff: number; holiday: number
  daysWorked: number; overtimeHours: number; unmarked: number
  marks?: Record<string, DayStatus>
}

/** What the screen edits for one row. Overtime is typed in hours (0.5 = 30 min). */
interface Draft {
  status: AttendanceStatus | null
  inTime: string
  outTime: string
  otHours: string
  notes: string
  source: 'MANUAL' | 'TABLET'
}

const draftOf = (r: DayRow): Draft => ({
  status: r.mark?.status ?? null,
  inTime: r.mark?.inTime ?? '',
  outTime: r.mark?.outTime ?? '',
  otHours: r.mark?.overtimeMin ? String(r.mark.overtimeMin / 60) : '',
  notes: r.mark?.notes ?? '',
  source: 'MANUAL',
})
const atWork = (s: AttendanceStatus | null) => s === 'PRESENT' || s === 'HALF_DAY'
const sameDraft = (a: Draft, b: Draft) =>
  a.status === b.status && a.notes.trim() === b.notes.trim()
  && (!atWork(a.status) || (a.inTime === b.inTime && a.outTime === b.outTime && (Number(a.otHours) || 0) === (Number(b.otHours) || 0)))

/** Today on this device's calendar: the plant and the office are in the same place */
const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const serverMessage = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not save attendance. Try again.'

export default function Attendance() {
  const { canEdit } = usePermissions()
  const editable = canEdit('hr')
  const [importing, setImporting] = useState(false)
  // The open view and the person on the calendar live in the address (?view=…&employee=…): refresh, back and the
  // app's tab bar keep them. Calendar opens first, on the signed-in person (else the first employee).
  const [params, setParams] = useSearchParams()
  const view = ['calendar', 'day', 'month'].includes(params.get('view') ?? '') ? params.get('view') as string : 'calendar'
  const setParam = (patch: Record<string, string>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k) } return n }, { replace: true })
  const setTab = (v: string) => setParam({ view: v })
  const { data: me } = useQuery({ queryKey: ['my-attendance'], retry: false, staleTime: 60_000, queryFn: () => hrApi.getMyAttendance() })
  const { data: firstEmployee } = useQuery({
    queryKey: ['hr-employees-first'], enabled: !params.get('employee') && me === undefined, staleTime: 5 * 60_000,
    queryFn: () => hrApi.getEmployees({ page: 1, pageSize: 1 }).then((r: { items?: { id: string }[] }) => r.items?.[0]?.id ?? ''),
  })
  const calendarFor = params.get('employee') || me?.employee.id || firstEmployee || ''
  const setCalendarFor = (id: string) => setParam({ employee: id })
  return (
    <div className="space-y-6">
      <Tabs value={view} onValueChange={setTab}>
        <PageHeader
          title="Attendance"
          breadcrumbs={[{ label: 'HR' }, { label: 'Attendance' }]}
          tabs={
            <TabsList>
              <TabsTrigger value="calendar">Calendar</TabsTrigger>
              <TabsTrigger value="day">Day register</TabsTrigger>
              <TabsTrigger value="month">Month summary</TabsTrigger>
            </TabsList>
          }
          actions={editable && <Button variant="outline" onClick={() => setImporting(true)}><Upload className="mr-2 h-4 w-4" />Import from machine</Button>}
        />
        <TabsContent value="day" className="mt-4"><DayRegister editable={editable} /></TabsContent>
        <TabsContent value="calendar" className="mt-4"><AttendanceCalendar employeeId={calendarFor} onEmployeeChange={setCalendarFor} /></TabsContent>
        <TabsContent value="month" className="mt-4"><MonthSummary onPick={(id) => setParam({ employee: id, view: 'calendar' })} /></TabsContent>
      </Tabs>
      <AttendanceImportDialog open={importing} onClose={() => setImporting(false)} />
    </div>
  )
}

function DayRegister({ editable }: { editable: boolean }) {
  const qc = useQueryClient()
  const [date, setDate] = useState(todayIso)
  const [pendingDate, setPendingDate] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})

  const { data, isLoading, error, refetch } = useQuery<DayData>({
    queryKey: ['attendance-day', date],
    queryFn: () => hrApi.getAttendanceDay(date) as Promise<DayData>,
  })
  const rows = useMemo(() => data?.rows ?? [], [data])
  const draftFor = (r: DayRow) => drafts[r.employee.id] ?? draftOf(r)
  const changedRows = rows.filter(r => drafts[r.employee.id] && !sameDraft(drafts[r.employee.id], draftOf(r)))
  const fillable = rows.filter(r => r.tablet && !r.mark && !drafts[r.employee.id]?.status)

  const setDraft = (r: DayRow, patch: Partial<Draft>) =>
    setDrafts(d => ({ ...d, [r.employee.id]: { ...draftFor(r), source: 'MANUAL', ...patch } }))

  const fillFromTablet = () => {
    setDrafts(d => {
      const next = { ...d }
      for (const r of fillable) {
        if (!r.tablet) continue
        next[r.employee.id] = { ...draftOf(r), status: 'PRESENT', inTime: r.tablet.firstTime, outTime: r.tablet.lastTime, source: 'TABLET' }
      }
      return next
    })
    toast({ title: `${fillable.length} marked present from the tablet`, description: 'Check the times, then press Save.' })
  }

  const save = useMutation({
    mutationFn: () => {
      const entries: AttendanceEntryInput[] = changedRows.map(r => {
        const d = drafts[r.employee.id]
        const work = atWork(d.status)
        return {
          employeeId: r.employee.id,
          status: d.status,
          inTime: work ? d.inTime || null : null,
          outTime: work ? d.outTime || null : null,
          overtimeMin: work ? Math.round((Number(d.otHours) || 0) * 60) : 0,
          notes: d.notes.trim() || null,
          source: d.source,
        }
      })
      return hrApi.saveAttendance({ date, entries })
    },
    onSuccess: (res: { changed: number }) => {
      setDrafts({})
      qc.invalidateQueries({ queryKey: ['attendance-day', date] })
      qc.invalidateQueries({ queryKey: ['attendance-month'] })
      toast({ title: res.changed ? `Attendance saved for ${res.changed} ${res.changed === 1 ? 'person' : 'people'}` : 'Nothing changed' })
    },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })

  const changeDate = (next: string) => {
    if (!next || next === date) return
    if (changedRows.length) setPendingDate(next)
    else { setDrafts({}); setDate(next) }
  }

  const t = data?.totals
  const badOt = changedRows.some(r => {
    const v = Number(drafts[r.employee.id].otHours || 0)
    return Number.isNaN(v) || v < 0 || v > 24
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="attendance-date">Day</Label>
          <DateInput id="attendance-date" className="w-44" value={date} max={todayIso()} onChange={(e) => changeDate(e.target.value)} />
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <Button variant="outline" onClick={fillFromTablet} disabled={!fillable.length}
              title="Mark everyone who used a tablet that day as present, with their first and last activity as in / out">
              <Tablet className="mr-2 h-4 w-4" />Fill from tablet{fillable.length ? ` (${fillable.length})` : ''}
            </Button>
            <Button onClick={() => save.mutate()} disabled={!changedRows.length || save.isPending || badOt}>
              {save.isPending ? 'Saving…' : changedRows.length ? `Save ${changedRows.length} ${changedRows.length === 1 ? 'change' : 'changes'}` : 'Save'}
            </Button>
          </div>
        )}
      </div>

      {t && (
        <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
          <KPICard title="Present" value={t.present + t.halfDay} description={t.halfDay ? `${t.halfDay} of them half day` : undefined} icon={CalendarCheck} color="green" />
          <KPICard title="Absent" value={t.absent} icon={UserX} color="red" />
          <KPICard title="Not marked yet" value={t.unmarked} description={`of ${t.employees} people`} icon={Users} color="yellow" />
          <KPICard title="Used a tablet" value={t.seenOnTablet} icon={Tablet} color="blue" />
        </div>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b bg-muted text-left text-xs text-foreground/70">
                <th className="p-3 font-medium">Employee</th>
                <th className="p-3 font-medium">Shift</th>
                <th className="p-3 font-medium">On tablet</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">In</th>
                <th className="p-3 font-medium">Out</th>
                <th className="p-3 font-medium">Overtime (h)</th>
                <th className="p-3 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {isLoading && <tr><td colSpan={8}><MachineLoader label="Loading attendance…" size="sm" /></td></tr>}
              {error && (
                <tr><td colSpan={8} className="p-8 text-center">
                  <p className="text-destructive">Could not load attendance for this day.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => { void refetch() }}>Try again</Button>
                </td></tr>
              )}
              {!isLoading && !error && !rows.length && (
                <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">
                  No employees yet. Add them in HR → Employees, then mark their attendance here.
                </td></tr>
              )}
              {rows.map(r => {
                const d = draftFor(r)
                const dirty = !!drafts[r.employee.id] && !sameDraft(d, draftOf(r))
                const work = atWork(d.status)
                const label = `${r.employee.name} (${r.employee.code})`
                return (
                  <tr key={r.employee.id} className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
                    <td className="p-3">
                      <p className="font-medium">{r.employee.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {r.employee.code}{r.employee.department ? ` · ${r.employee.department}` : ''}
                        {!r.employee.isActive && <Badge variant="outline" className="ml-2 text-2xs">Left</Badge>}
                      </p>
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs">
                      {r.shift ? <>{r.shift.name}<br /><span className="text-muted-foreground">{r.shift.startTime}–{r.shift.endTime}</span></> : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs">
                      {r.tablet
                        ? <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 text-muted-foreground" />{r.tablet.firstTime}–{r.tablet.lastTime}</span>
                        : <span className="text-muted-foreground">Not seen</span>}
                    </td>
                    <td className="p-3">
                      <Select value={d.status ?? NOT_MARKED} disabled={!editable}
                        onValueChange={(v) => setDraft(r, { status: v === NOT_MARKED ? null : v as AttendanceStatus })}>
                        <SelectTrigger className="h-9 w-32" aria-label={`Status of ${label}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NOT_MARKED}>Not marked</SelectItem>
                          {STATUSES.map(s => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-3">
                      <Input type="time" className="h-9 w-28" disabled={!editable || !work} value={work ? d.inTime : ''}
                        aria-label={`In time of ${label}`} onChange={(e) => setDraft(r, { inTime: e.target.value })} />
                    </td>
                    <td className="p-3">
                      <Input type="time" className="h-9 w-28" disabled={!editable || !work} value={work ? d.outTime : ''}
                        aria-label={`Out time of ${label}`} onChange={(e) => setDraft(r, { outTime: e.target.value })} />
                    </td>
                    <td className="p-3">
                      <Input type="number" inputMode="decimal" min={0} max={24} step={0.5} className="h-9 w-20"
                        disabled={!editable || !work} value={work ? d.otHours : ''} placeholder="0"
                        aria-label={`Overtime hours of ${label}`} onChange={(e) => setDraft(r, { otHours: e.target.value })} />
                    </td>
                    <td className="p-3">
                      <Input className="h-9 min-w-36" maxLength={255} disabled={!editable} value={d.notes}
                        aria-label={`Notes for ${label}`} onChange={(e) => setDraft(r, { notes: e.target.value })} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {editable && rows.length > 0 && (
        <p className="text-xs text-muted-foreground">
          An out time earlier than the in time is taken as the next morning (night shift). Unsaved rows are highlighted.
        </p>
      )}

      <ConfirmDialog
        open={!!pendingDate}
        onOpenChange={(o) => !o && setPendingDate(null)}
        title="Leave without saving?"
        description={`${changedRows.length} unsaved ${changedRows.length === 1 ? 'change' : 'changes'} on this day will be lost.`}
        confirmLabel="Discard changes"
        onConfirm={() => { if (pendingDate) { setDrafts({}); setDate(pendingDate) } setPendingDate(null) }}
      />
    </div>
  )
}

function MonthSummary({ onPick }: { onPick: (employeeId: string) => void }) {
  const now = new Date()
  const [month, setMonth] = useState(String(now.getMonth() + 1))
  const [year, setYear] = useState(String(now.getFullYear()))
  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 2 + i)

  const { data, isLoading, error, refetch } = useQuery<{ rows: SummaryRow[]; daysInMonth: number; today: string }>({
    queryKey: ['attendance-month', month, year],
    queryFn: () => hrApi.getAttendanceSummary(Number(month), Number(year)) as Promise<{ rows: SummaryRow[]; daysInMonth: number; today: string }>,
  })

  const columns: ColumnDef<SummaryRow>[] = [
    {
      id: 'employee', header: 'Employee', accessorFn: r => `${r.employee.name} ${r.employee.code}`,
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.employee.name}</p>
          <p className="font-mono text-xs text-muted-foreground">{row.original.employee.code}</p>
        </div>
      ),
      meta: { csvValue: (r: SummaryRow) => `${r.employee.name} (${r.employee.code})` },
    },
    { id: 'department', header: 'Department', accessorFn: r => r.employee.department ?? '' },
    { accessorKey: 'shiftName', header: 'Shift', cell: ({ getValue }) => (getValue() as string | null) ?? '—' },
    { accessorKey: 'daysWorked', header: 'Days worked', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="font-semibold">{getValue() as number}</span> },
    { accessorKey: 'present', header: 'Present', meta: { filterType: 'number' } },
    { accessorKey: 'halfDay', header: 'Half days', meta: { filterType: 'number' } },
    {
      accessorKey: 'absent', header: 'Absent', meta: { filterType: 'number' },
      cell: ({ getValue }) => { const v = getValue() as number; return v ? <span className="font-medium text-destructive">{v}</span> : 0 },
    },
    { accessorKey: 'leave', header: 'Leave', meta: { filterType: 'number' } },
    { accessorKey: 'weekOff', header: 'Week off', meta: { filterType: 'number' } },
    { accessorKey: 'holiday', header: 'Holiday', meta: { filterType: 'number' } },
    { accessorKey: 'overtimeHours', header: 'Overtime (h)', meta: { filterType: 'number' } },
    {
      accessorKey: 'unmarked', header: 'Not marked', meta: { filterType: 'number' },
      cell: ({ getValue }) => { const v = getValue() as number; return v ? <span className="text-amber-600">{v}</span> : 0 },
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label>Month</Label>
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger className="w-36" aria-label="Month"><SelectValue /></SelectTrigger>
            <SelectContent>{MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>Year</Label>
          <Select value={year} onValueChange={setYear}>
            <SelectTrigger className="w-24" aria-label="Year"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      {data && (
        <>
          <TeamMonthTotals rows={data.rows} />
          <TeamMonthGrid rows={data.rows} daysInMonth={data.daysInMonth} year={Number(year)} month={Number(month)} today={data.today} onPick={onPick} />
          <h3 className="pt-2 text-sm font-semibold">Totals per person (sort, filter, export)</h3>
        </>
      )}
      <DataTable
        tableId="hr-attendance-month"
        columns={columns}
        data={data?.rows ?? []}
        isLoading={isLoading}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        emptyMessage="No employees yet. Add them in HR → Employees."
      />
      <p className="text-xs text-muted-foreground">
        Days worked = present + half of the half days. Leave, week offs and holidays are not counted as absent.
        "Not marked" counts the days up to today that have no mark yet.
      </p>
    </div>
  )
}
