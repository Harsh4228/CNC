import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useToast } from '@/components/ui/use-toast'
import { masterApi, reportsApi } from '@/lib/api'
import { PLANT_TZ, clock, hm, saveBlob, todayIn, words } from '@/lib/shiftReportFormat'
import { ReportPickers, ShiftHeader, Stat, ChecksPanel, PrintStyles, ViewSwitch, type ShiftOption } from './ShiftReportFrame'
import { MachinePaperForm } from './PaperForms'
import type { MachineHour } from '@/types/shiftReports'

const list = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : (d as { items?: T[] } | undefined)?.items ?? [])

const errText = (e: unknown) => {
  const x = e as { response?: { data?: { message?: string } }; message?: string }
  return x.response?.data?.message ?? x.message ?? 'Something went wrong'
}

/** The hour as a bar: green running, red stopped, amber no operator, light blue break, grey idle */
function HourBar({ h }: { h: MachineHour }) {
  const total = h.countedMin || 1
  const part = (min: number, color: string, label: string) => min > 0
    ? <div className={`${color} h-full`} style={{ width: `${(min / total) * 100}%` }} title={`${label} ${hm(min)}`} />
    : null
  return (
    <div className="flex h-4 w-28 overflow-hidden rounded border">
      {part(h.runningMin, 'bg-emerald-500', 'Running')}
      {part(h.stoppedMin, 'bg-red-400', 'Stopped')}
      {part(h.noOperatorMin, 'bg-amber-400', 'No operator')}
      {part(h.scheduledBreakMin, 'bg-sky-200', 'Break')}
      {part(h.idleMin, 'bg-slate-200', 'Idle')}
    </div>
  )
}

export default function MachineHourlyReport() {
  const { toast } = useToast()
  const [machineId, setMachineId] = useState('')
  const [shiftId, setShiftId] = useState('')
  const [date, setDate] = useState(() => todayIn(PLANT_TZ))
  const [excelBusy, setExcelBusy] = useState(false)
  const [view, setView] = useState<'form' | 'detail'>('form')

  const machinesQ = useQuery({ queryKey: ['machines-pick'], queryFn: () => masterApi.getMachines({ pageSize: 200 }) })
  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts = list<ShiftOption>(shiftsQ.data)
  const machineOptions = list<{ id: string; code: string; name: string }>(machinesQ.data).map(m => ({ id: m.id, name: `${m.code} — ${m.name}` }))

  useEffect(() => { if (!shiftId && shifts.length) setShiftId(shifts[0].id) }, [shifts, shiftId])

  const ready = !!machineId && !!shiftId && /^\d{4}-\d{2}-\d{2}$/.test(date)
  const report = useQuery({
    queryKey: ['machine-hourly-report', machineId, date, shiftId],
    queryFn: () => reportsApi.machineHourly({ machineId, date, shiftId }),
    enabled: ready,
    refetchInterval: (q) => (q.state.data?.window.inProgress ? 60_000 : false),
  })
  const r = report.data
  const tz = r?.window.timeZone ?? PLANT_TZ

  const excel = async () => {
    setExcelBusy(true)
    try {
      const blob = await reportsApi.shiftReportExcel('machine-hourly', { machineId, date, shiftId })
      saveBlob(blob, `machine-hourly-${r?.machine.code ?? 'report'}-${date}.xlsx`)
    } catch (e) { toast({ title: 'Cannot create the Excel file', description: errText(e), variant: 'destructive' }) }
    finally { setExcelBusy(false) }
  }

  return (
    <div>
      <PrintStyles />
      <PageHeader title="Machine hourly report" description="Pick a machine, the day the shift started and the shift — see every hour: who ran it, what ran, why it stopped."
        breadcrumbs={[{ label: 'Reports' }, { label: 'Machine hourly' }]} />
      <ReportPickers
        who={{ label: 'Machine', value: machineId, onChange: setMachineId, options: machineOptions, placeholder: 'Choose machine' }}
        date={date} onDate={setDate} shiftId={shiftId} onShift={setShiftId} shifts={shifts}
        onExcel={excel} onPrint={() => window.print()} excelBusy={excelBusy} canExport={!!r}
      />

      {!ready && <p className="text-sm text-muted-foreground">Choose a machine to see the report.</p>}
      {report.isLoading && ready && <MachineLoader label="Loading report..." />}
      {report.isError && <Alert variant="destructive"><AlertDescription>{errText(report.error)}</AlertDescription></Alert>}

      {r && (
        <div className="report-sheet space-y-4">
          <ShiftHeader title={`${r.machine.code} — ${r.machine.name}`} subtitle={r.operators.length ? `Operators: ${r.operators.join(', ')}` : 'No operator timed this machine in the shift.'} window={r.window} />
          <ViewSwitch value={view} onChange={setView} />
          {view === 'form' && <MachinePaperForm r={r} />}
          {view === 'form' && <ChecksPanel checks={r.checks} allOk={r.allChecksOk} />}
          {view === 'detail' && <>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Running" value={hm(r.summary.runningMin)} hint={`utilisation ${r.summary.utilisationPct === null ? '—' : r.summary.utilisationPct + '%'}`}
              tone={r.summary.utilisationPct === null ? undefined : r.summary.utilisationPct >= 70 ? 'good' : r.summary.utilisationPct >= 40 ? 'warn' : 'bad'} />
            <Stat label="Stopped (with reason)" value={hm(r.summary.stoppedMin)} tone={r.summary.stoppedMin ? 'bad' : undefined} />
            <Stat label="No operator" value={hm(r.summary.noOperatorMin)} hint="late start / handover gap" tone={r.summary.noOperatorMin ? 'warn' : undefined} />
            <Stat label="Idle" value={hm(r.summary.idleMin)} hint="no timer, no reason recorded" tone={r.summary.idleMin > 60 ? 'warn' : undefined} />
            <Stat label="Pieces" value={`${r.summary.piecesOk} OK`} hint={`${r.summary.piecesRejected} rejected · ${r.summary.piecesRework} rework`} />
            <Stat label="Ran through a break" value={hm(r.summary.runningThroughBreakMin)} />
            <Stat label="Scheduled break (not logged)" value={hm(r.summary.scheduledBreakMin)} />
            <Stat label="Shift time counted" value={hm(r.summary.shiftMin)} />
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Hour by hour</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <div className="mb-2 flex flex-wrap gap-3 text-xs">
                {[['bg-emerald-500', 'Running'], ['bg-red-400', 'Stopped'], ['bg-amber-400', 'No operator'], ['bg-sky-200', 'Break'], ['bg-slate-200', 'Idle']].map(([c, t]) => (
                  <span key={t} className="flex items-center gap-1"><i className={`inline-block h-3 w-3 rounded-sm ${c}`} />{t}</span>
                ))}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Hour</TableHead><TableHead /><TableHead className="text-right">Running</TableHead><TableHead className="text-right">Util</TableHead>
                    <TableHead>Operator</TableHead><TableHead>Job</TableHead><TableHead>What ran</TableHead><TableHead>Why stopped / break</TableHead>
                    <TableHead className="text-right">OK</TableHead><TableHead className="text-right">Rej</TableHead><TableHead>Piece in the machine</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.hours.map(h => (
                    <TableRow key={h.start} className={h.isBreak ? 'bg-sky-50' : ''}>
                      <TableCell className="whitespace-nowrap font-medium">{clock(h.start, tz)}–{clock(h.end, tz)}{h.isBreak ? ' · break' : ''}</TableCell>
                      <TableCell><HourBar h={h} /></TableCell>
                      <TableCell className="text-right">{hm(h.runningMin)}</TableCell>
                      <TableCell className="text-right">{h.utilisationPct === null ? '—' : `${h.utilisationPct}%`}</TableCell>
                      <TableCell>{h.operators.length ? h.operators.join(', ') : h.noOperatorMin ? <span className="text-amber-700">No operator</span> : ''}</TableCell>
                      <TableCell className="max-w-[14rem] text-xs">{h.jobs.join(' | ')}</TableCell>
                      <TableCell className="text-xs">{Object.entries(h.byActivity).map(([k, v]) => `${words(k)} ${hm(v)}`).join(', ')}</TableCell>
                      <TableCell className="text-xs">
                        {Object.entries(h.stopReasons).map(([k, v]) => <div key={k} className="text-red-600">{words(k)} {hm(v)}</div>)}
                        {h.isBreak && h.throughBreak && <div className="text-emerald-700">Ran through the break</div>}
                        {h.scheduledBreakMin > 0 && !h.throughBreak && <div className="text-sky-700">Break (not logged)</div>}
                        {h.noOperatorMin > 0 && <div className="text-amber-700">No operator {hm(h.noOperatorMin)}</div>}
                      </TableCell>
                      <TableCell className="text-right">{h.piecesOk}</TableCell><TableCell className="text-right">{h.piecesRejected}</TableCell>
                      <TableCell className="text-xs">
                        {h.cycling.map((c, i) => (
                          <div key={i}>{c.serialNo ?? 'Piece'}: {hm(c.sinceMin)} so far{c.plannedCycleMin ? ` of ${hm(c.plannedCycleMin)}` : ''}</div>
                        ))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Why the machine stopped</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    {r.stopReasons.length === 0 && <TableRow><TableCell className="text-muted-foreground">No stop was recorded.</TableCell></TableRow>}
                    {r.stopReasons.map(s => <TableRow key={s.reason}><TableCell>{words(s.reason)}</TableCell><TableCell className="text-right">{hm(s.minutes)}</TableCell></TableRow>)}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Handovers</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>From → To</TableHead><TableHead>Stopped</TableHead><TableHead>Started</TableHead><TableHead className="text-right">Gap</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.handovers.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">None.</TableCell></TableRow>}
                    {r.handovers.map((h, i) => (
                      <TableRow key={i}>
                        <TableCell>{h.kind === 'LATE_START' ? `Late start → ${h.to}` : `${h.from} → ${h.to}`}{h.midCycle ? ' (piece mid-cycle)' : ''}</TableCell>
                        <TableCell>{clock(h.endedAt, tz)}</TableCell><TableCell>{clock(h.startedAt, tz)}</TableCell>
                        <TableCell className={`text-right ${h.gapMin > 0 ? 'text-amber-700' : ''}`}>{h.gapMin ? hm(h.gapMin) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Operator breaks</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Operator</TableHead><TableHead>Type</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead>Machine</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.breaks.length === 0 && <TableRow><TableCell colSpan={5} className="text-muted-foreground">None recorded.</TableCell></TableRow>}
                    {r.breaks.map((b, i) => (
                      <TableRow key={i}>
                        <TableCell>{b.operator}</TableCell><TableCell>{words(b.type)}</TableCell><TableCell>{clock(b.start, tz)}</TableCell><TableCell>{b.end ? clock(b.end, tz) : 'on break'}</TableCell>
                        <TableCell>{b.machineRunning ? 'Kept running' : `Stopped${b.stopReason ? ` — ${words(b.stopReason)}` : ''}`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Pieces finished</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Serial</TableHead><TableHead>Result</TableHead><TableHead>Operator</TableHead><TableHead>At</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {r.pieces.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No piece finished on this machine in the shift.</TableCell></TableRow>}
                    {r.pieces.map(p => (
                      <TableRow key={p.serialNo + p.at}>
                        <TableCell>{p.serialNo}</TableCell>
                        <TableCell className={p.result === 'OK' ? 'text-emerald-700' : 'text-red-600'}>{p.result}</TableCell>
                        <TableCell>{p.operator}</TableCell><TableCell>{clock(p.at, tz)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <ChecksPanel checks={r.checks} allOk={r.allChecksOk} />
          </>}
        </div>
      )}
    </div>
  )
}
