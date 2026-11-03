import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useToast } from '@/components/ui/use-toast'
import { masterApi, reportsApi } from '@/lib/api'
import { CATEGORY_STYLE, CATEGORY_TEXT, PLANT_TZ, clock, hm, saveBlob, todayIn, words } from '@/lib/shiftReportFormat'
import { ReportPickers, ShiftHeader, Stat, ChecksPanel, TimeBar, PrintStyles, ViewSwitch, type ShiftOption } from './ShiftReportFrame'
import { OperatorPaperForm } from './PaperForms'
import type { OperatorShiftReport as OperatorShiftReportData } from '@/types/shiftReports'

const list = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : (d as { items?: T[] } | undefined)?.items ?? [])

const errText = (e: unknown) => {
  const x = e as { response?: { data?: { message?: string } }; message?: string }
  return x.response?.data?.message ?? x.message ?? 'Something went wrong'
}

export default function OperatorShiftReport() {
  const { toast } = useToast()
  const [operatorId, setOperatorId] = useState('')
  const [shiftId, setShiftId] = useState('')
  const [date, setDate] = useState(() => todayIn(PLANT_TZ))
  const [excelBusy, setExcelBusy] = useState(false)

  const employees = useQuery({ queryKey: ['employees-pick'], queryFn: () => masterApi.getEmployees({ pageSize: 500 }) })
  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts = list<ShiftOption>(shiftsQ.data)
  const people = list<{ id: string; code: string; name: string }>(employees.data).map(e => ({ id: e.id, name: `${e.name} (${e.code})` }))

  // The first shift is the default so the page opens ready to use
  useEffect(() => { if (!shiftId && shifts.length) setShiftId(shifts[0].id) }, [shifts, shiftId])

  const ready = !!operatorId && !!shiftId && /^\d{4}-\d{2}-\d{2}$/.test(date)
  const report = useQuery({
    queryKey: ['operator-shift-report', operatorId, date, shiftId],
    queryFn: () => reportsApi.operatorShift({ operatorId, date, shiftId }),
    enabled: ready,
    // a shift still running changes under the page
    refetchInterval: (q) => (q.state.data?.window.inProgress ? 60_000 : false),
  })
  const r = report.data


  const excel = async () => {
    setExcelBusy(true)
    try {
      const blob = await reportsApi.shiftReportExcel('operator-shift', { operatorId, date, shiftId })
      saveBlob(blob, `operator-shift-${r?.operator.code ?? 'report'}-${date}.xlsx`)
    } catch (e) { toast({ title: 'Cannot create the Excel file', description: errText(e), variant: 'destructive' }) }
    finally { setExcelBusy(false) }
  }

  return (
    <div>
      <PrintStyles />
      <PageHeader title="Operator shift report" description="Pick an operator, the day the shift started and the shift — see where the whole shift went."
        breadcrumbs={[{ label: 'Reports' }, { label: 'Operator shift' }]} />
      <ReportPickers
        who={{ label: 'Operator', value: operatorId, onChange: setOperatorId, options: people, placeholder: 'Choose operator' }}
        date={date} onDate={setDate} shiftId={shiftId} onShift={setShiftId} shifts={shifts}
        onExcel={excel} onPrint={() => window.print()} excelBusy={excelBusy} canExport={!!r}
      />

      {!ready && <p className="text-sm text-muted-foreground">Choose an operator to see the report.</p>}
      {report.isLoading && ready && <MachineLoader label="Loading report..." />}
      {report.isError && <Alert variant="destructive"><AlertDescription>{errText(report.error)}</AlertDescription></Alert>}

      {r && <OperatorShiftReportBody r={r} />}
    </div>
  )
}

/** The report itself: header, paper form / detail switch and every table. Shared with the operator's own report. */
export function OperatorShiftReportBody({ r, title }: { r: OperatorShiftReportData; title?: string }) {
  const [view, setView] = useState<'form' | 'detail'>('form')
  const tz = r.window.timeZone ?? PLANT_TZ
  const bar = useMemo(() => r.timeline.map(t => ({
    ...t, label: `${CATEGORY_TEXT[t.category] ?? t.category}${t.category === 'WORK' || t.category === 'BREAK' ? ` — ${words(t.label)}` : ''}`,
    color: CATEGORY_STYLE[t.category] ?? 'bg-slate-300',
  })), [r])
  return (
        <div className="report-sheet space-y-4">
          <ShiftHeader title={title ?? `${r.operator.name} (${r.operator.code})`} window={r.window} />
          <ViewSwitch value={view} onChange={setView} />
          {view === 'form' && <OperatorPaperForm r={r} />}
          {view === 'form' && <ChecksPanel checks={r.checks} allOk={r.allChecksOk} />}
          {view === 'detail' && <>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Worked" value={hm(r.summary.workMin)} hint={`of ${hm(r.summary.availableMin)} available`} />
            <Stat label="Utilisation" value={r.summary.utilisationPct === null ? '—' : `${r.summary.utilisationPct}%`}
              tone={r.summary.utilisationPct === null ? undefined : r.summary.utilisationPct >= 75 ? 'good' : r.summary.utilisationPct >= 50 ? 'warn' : 'bad'} />
            <Stat label="Efficiency" value={r.summary.efficiencyPct === null ? '—' : `${r.summary.efficiencyPct}%`}
              hint={r.summary.piecesWithoutPlannedCycle ? `${r.summary.piecesWithoutPlannedCycle} piece(s) have no planned cycle time` : 'ideal cycle time ÷ time on machine'} />
            <Stat label="Pieces" value={`${r.summary.piecesOk} OK`} hint={`${r.summary.piecesRejected} rejected · ${r.summary.piecesRework} rework`}
              tone={r.summary.piecesRejected ? 'warn' : undefined} />
            <Stat label="Break" value={hm(r.summary.breakMin)} />
            <Stat label="Not present" value={hm(r.summary.notPresentMin)}
              hint={r.summary.lateStartMin ? `started ${clock(r.summary.arrivedAt, tz)} (${hm(r.summary.lateStartMin)} late)` : r.summary.leftAt ? `left ${clock(r.summary.leftAt, tz)}` : 'late start / handed over'} />
            <Stat label="Waiting / tool change / other" value={hm(r.summary.lossMin)} tone={r.summary.lossMin > 0 ? 'warn' : undefined} />
            <Stat label="Unbooked" value={hm(r.summary.unbookedMin)} hint="no timer, no break" tone={r.summary.unbookedMin > 30 ? 'warn' : undefined} />
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">The shift at a glance</CardTitle></CardHeader>
            <CardContent>
              <TimeBar parts={bar} tz={tz} total={r.summary.shiftMin} />
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                {['WORK', 'BREAK', 'SCHEDULED_BREAK', 'NOT_ARRIVED', 'HANDED_OVER', 'UNBOOKED'].map(k => (
                  <span key={k} className="flex items-center gap-1"><i className={`inline-block h-3 w-3 rounded-sm ${CATEGORY_STYLE[k]}`} />{CATEGORY_TEXT[k]}</span>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Time by activity</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Activity</TableHead><TableHead className="text-right">Time</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.byActivity.length === 0 && <TableRow><TableCell colSpan={2} className="text-muted-foreground">No work was booked.</TableCell></TableRow>}
                    {r.byActivity.map(a => <TableRow key={a.activity}><TableCell>{words(a.activity)}</TableCell><TableCell className="text-right">{hm(a.minutes)}</TableCell></TableRow>)}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Breaks</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead>Machine</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.breaks.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No break recorded{r.window.scheduledBreak ? ' — the scheduled break is shown as "not logged".' : '.'}</TableCell></TableRow>}
                    {r.breaks.map((b, i) => (
                      <TableRow key={i}>
                        <TableCell>{words(b.type)}</TableCell><TableCell>{clock(b.start, tz)}</TableCell><TableCell>{b.end ? clock(b.end, tz) : 'on break'}</TableCell>
                        <TableCell>{b.machineRunning ? 'Kept running' : `Stopped${b.stopReason ? ` — ${words(b.stopReason)}` : ''}`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Jobs worked</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Work order</TableHead><TableHead>Item</TableHead><TableHead>Operation</TableHead><TableHead>Machine</TableHead>
                    <TableHead className="text-right">Time</TableHead><TableHead className="text-right">Setup (actual / plan)</TableHead>
                    <TableHead className="text-right">Cycle plan</TableHead><TableHead className="text-right">OK</TableHead><TableHead className="text-right">Rej</TableHead><TableHead className="text-right">Rework</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.jobs.length === 0 && <TableRow><TableCell colSpan={10} className="text-muted-foreground">No job was worked on in this shift.</TableCell></TableRow>}
                  {r.jobs.map((j, i) => (
                    <TableRow key={i}>
                      <TableCell>{j.woNo ?? '—'}</TableCell><TableCell>{j.itemCode ?? '—'}</TableCell><TableCell>{j.operationName ?? '—'}</TableCell><TableCell>{j.machineCode ?? '—'}</TableCell>
                      <TableCell className="text-right">{hm(j.totalMin)}</TableCell>
                      <TableCell className="text-right">{hm(j.actualSetupMin)} / {j.plannedSetupMin === null ? '—' : hm(j.plannedSetupMin)}</TableCell>
                      <TableCell className="text-right">{j.plannedCycleMin === null ? '—' : hm(j.plannedCycleMin)}</TableCell>
                      <TableCell className="text-right">{j.piecesOk}</TableCell><TableCell className="text-right">{j.piecesRejected}</TableCell><TableCell className="text-right">{j.piecesRework}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Handovers</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead /><TableHead>Machine</TableHead><TableHead>Outgoing stopped</TableHead><TableHead>Incoming started</TableHead><TableHead className="text-right">Gap</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.handovers.length === 0 && <TableRow><TableCell colSpan={5} className="text-muted-foreground">No handover.</TableCell></TableRow>}
                    {r.handovers.map((h, i) => (
                      <TableRow key={i}>
                        <TableCell>{h.kind === 'LATE_START' ? 'Late start' : h.direction === 'IN' ? 'Took over' : 'Handed over'}{h.midCycle ? ' (piece mid-cycle)' : ''}</TableCell>
                        <TableCell>{h.machineCode}</TableCell><TableCell>{clock(h.endedAt, tz)}</TableCell><TableCell>{clock(h.startedAt, tz)}</TableCell>
                        <TableCell className={`text-right ${h.gapMin > 0 ? 'text-amber-700' : ''}`}>{h.gapMin ? hm(h.gapMin) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Machine stops during the shift</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Machine</TableHead><TableHead>Reason</TableHead><TableHead>From</TableHead><TableHead>To</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.downtimes.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">None.</TableCell></TableRow>}
                    {r.downtimes.map((d, i) => (
                      <TableRow key={i}><TableCell>{d.machineCode}</TableCell><TableCell>{words(d.reason)}</TableCell><TableCell>{clock(d.start, tz)}</TableCell><TableCell>{d.end ? clock(d.end, tz) : 'ongoing'}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Pieces finished</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Serial</TableHead><TableHead>Result</TableHead><TableHead>Machine</TableHead><TableHead>Work order</TableHead><TableHead>Operation</TableHead><TableHead>Started</TableHead><TableHead>Finished</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
                <TableBody>
                  {r.pieces.length === 0 && <TableRow><TableCell colSpan={8} className="text-muted-foreground">No piece was finished in this shift.</TableCell></TableRow>}
                  {r.pieces.map(p => (
                    <TableRow key={p.serialNo + p.completedAt}>
                      <TableCell>{p.serialNo}</TableCell>
                      <TableCell className={p.result === 'OK' ? 'text-emerald-700' : 'text-red-600'}>{p.result}</TableCell>
                      <TableCell>{p.machineCode}</TableCell><TableCell>{p.woNo}</TableCell><TableCell>{p.operationName}</TableCell>
                      <TableCell>{clock(p.startedAt, tz)}</TableCell><TableCell>{clock(p.completedAt, tz)}</TableCell><TableCell>{p.rejectReason ?? ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Timeline</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="text-right">Time</TableHead><TableHead>What</TableHead><TableHead>Machine</TableHead><TableHead>Piece</TableHead><TableHead>Work order</TableHead></TableRow></TableHeader>
                <TableBody>
                  {r.timeline.map((t, i) => (
                    <TableRow key={i}>
                      <TableCell>{clock(t.start, tz)}</TableCell><TableCell>{clock(t.end, tz)}</TableCell><TableCell className="text-right">{hm(t.minutes)}</TableCell>
                      <TableCell><i className={`mr-2 inline-block h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLE[t.category] ?? 'bg-slate-300'}`} />
                        {t.category === 'WORK' || t.category === 'BREAK' ? words(t.label) : CATEGORY_TEXT[t.category] ?? t.category}</TableCell>
                      <TableCell>{t.machineCode ?? ''}</TableCell><TableCell>{t.piece ?? ''}</TableCell><TableCell>{t.workOrder ?? ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <ChecksPanel checks={r.checks} allOk={r.allChecksOk} />
          </>}
        </div>
  )
}
