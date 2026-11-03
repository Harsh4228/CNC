// Operator → My report: their own shift report (same paper form and detail as Reports → Operator shift), for the
// shift running now by default. Always the signed-in operator — the server takes them from the login.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format, parseISO, subDays } from 'date-fns'
import { ChevronLeft, ChevronRight, Download, FileText, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { LoadError } from '@/components/shopfloor/LoadError'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { masterApi, reportsApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { PLANT_TZ, saveBlob, todayIn } from '@/lib/shiftReportFormat'
import { PrintStyles, type ShiftOption } from '@/pages/reports/ShiftReportFrame'
import { OperatorShiftReportBody } from '@/pages/reports/OperatorShiftReport'

const list = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : (d as { items?: T[] } | undefined)?.items ?? [])
const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }

/** The shift running now and the day it started on (a night shift after midnight started yesterday) */
function currentShift(shifts: ShiftOption[], today: string): { shiftId: string; date: string } | null {
  const now = new Date()
  const n = now.getHours() * 60 + now.getMinutes()
  for (const s of shifts) {
    const a = mins(s.startTime), b = mins(s.endTime)
    if (a < b ? n >= a && n < b : n >= a) return { shiftId: s.id, date: today }
    if (a > b && n < b) return { shiftId: s.id, date: format(subDays(parseISO(today), 1), 'yyyy-MM-dd') }
  }
  return shifts[0] ? { shiftId: shifts[0].id, date: today } : null
}

export default function OperatorMyReport() {
  const { user } = useAuth()
  const today = todayIn(PLANT_TZ)
  const [date, setDate] = useState(today)
  const [shiftId, setShiftId] = useState('')
  const [excelBusy, setExcelBusy] = useState(false)

  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts, staleTime: 10 * 60_000 })
  const shifts = list<ShiftOption>(shiftsQ.data)
  // Open on the shift running now
  useEffect(() => {
    if (shiftId || !shifts.length) return
    const cur = currentShift(shifts, today)
    if (cur) { setShiftId(cur.shiftId); setDate(cur.date) }
  }, [shifts, shiftId, today])

  const ready = !!user?.employeeId && !!shiftId
  const report = useQuery({
    queryKey: ['my-shift-report', date, shiftId],
    queryFn: () => reportsApi.myShift({ date, shiftId }),
    enabled: ready,
    refetchInterval: (q) => (q.state.data?.window.inProgress ? 60_000 : false),
  })
  const r = report.data

  const shiftDay = (d: number) => setDate(format(subDays(parseISO(date), -d), 'yyyy-MM-dd'))
  const excel = async () => {
    setExcelBusy(true)
    try {
      saveBlob(await reportsApi.shiftReportExcel('my-shift', { date, shiftId }), `my-shift-${r?.operator.code ?? 'report'}-${date}.xlsx`)
    } catch { toast({ title: 'Could not create the Excel file', variant: 'destructive' }) }
    finally { setExcelBusy(false) }
  }
  const small = '!min-h-0 h-10'

  return (
    <div className="operator-page">
      <PrintStyles />
      <div className="mx-auto max-w-full space-y-4">
        {/* Title + which shift */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-bold sm:text-2xl"><FileText className="h-6 w-6 text-primary" />My report</h1>
            <p className="text-sm text-muted-foreground">Your shift — where the time went, jobs and pieces</p>
          </div>
          {r && (
            <div className="flex gap-2">
              <Button variant="outline" className={small} onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" />Print</Button>
              <Button variant="outline" className={small} onClick={excel} disabled={excelBusy}><Download className="mr-1.5 h-4 w-4" />{excelBusy ? 'Preparing…' : 'Excel'}</Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 shadow-sm">
          {/* Day: back / forward a day, or pick */}
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="!min-h-0 h-10 w-10" aria-label="Previous day" onClick={() => shiftDay(-1)}><ChevronLeft className="h-5 w-5" /></Button>
            <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)}
              className="h-10 rounded-lg border px-2 text-base" aria-label="Day the shift started" />
            <Button variant="ghost" size="icon" className="!min-h-0 h-10 w-10" aria-label="Next day" disabled={date >= today} onClick={() => shiftDay(1)}><ChevronRight className="h-5 w-5" /></Button>
          </div>
          <span className="hidden h-8 w-px bg-slate-200 sm:block" />
          {/* Shift */}
          <div className="flex flex-wrap gap-1.5">
            {shifts.map((s) => (
              <button key={s.id} type="button" onClick={() => setShiftId(s.id)}
                aria-pressed={shiftId === s.id}
                className={cn('operator-choice !min-h-0 h-10 rounded-lg border-2 px-3 text-sm font-semibold',
                  shiftId === s.id ? 'border-primary bg-primary/10 text-primary' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300')}>
                {s.name} <span className="font-normal text-muted-foreground">{s.startTime.slice(0, 5)}–{s.endTime.slice(0, 5)}</span>
              </button>
            ))}
          </div>
          {date === today && <span className="ml-auto rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Today</span>}
        </div>

        {!user?.employeeId ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Your login is not linked to an employee — ask the admin to link it to see your report.</p>
        ) : report.isLoading || (!r && shiftsQ.isLoading) ? (
          <MachineLoader label="Loading your report..." />
        ) : report.isError && !r ? (
          <LoadError what="your report" onRetry={() => void report.refetch()} retrying={report.isFetching} />
        ) : r ? (
          <div className="rounded-xl border bg-white p-3 shadow-sm sm:p-4">
            <OperatorShiftReportBody r={r} title={`${r.operator.name} (${r.operator.code})`} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
