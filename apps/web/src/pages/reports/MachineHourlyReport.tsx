import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
              <DataTable<NonNullable<NonNullable<typeof r>['hours']>[number], unknown> error={report.error ? String(report.error) : undefined} onRetry={() => { void report.refetch() }} tableId="pages-reports-machine-hourly-report-detail-r-hours" data={r.hours ?? []} columns={[
                  {
                      id: 'start', header: "Hour", accessorFn: (h, index) => [h?.start, h?.end, h?.isBreak ? ' · break' : '']?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="whitespace-nowrap font-medium">{clock(h.start, tz)}–{clock(h.end, tz)}{h.isBreak ? ' · break' : ''}</div>;
                      }
                  },
                  {
                      id: 'actions1', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div><HourBar h={h}/></div>;
                      }
                  },
                  {
                      id: 'runningMin', header: "Running", accessorFn: (h, index) => h?.runningMin, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-right">{hm(h.runningMin)}</div>;
                      }
                  },
                  {
                      id: 'utilisationPct', header: "Util", accessorFn: (h, index) => h?.utilisationPct === null ? '—' : `${h?.utilisationPct}%`, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-right">{h.utilisationPct === null ? '—' : `${h.utilisationPct}%`}</div>;
                      }
                  },
                  {
                      id: 'operators', header: "Operator", accessorFn: (h, index) => h?.operators?.join(', '), cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div>{h.operators.length ? h.operators.join(', ') : h.noOperatorMin ? <span className="text-amber-700">No operator</span> : ''}</div>;
                      }
                  },
                  {
                      id: 'jobs', header: "Job", accessorFn: (h, index) => h?.jobs?.join(' | '), cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="max-w-[14rem] text-xs">{h.jobs.join(' | ')}</div>;
                      }
                  },
                  {
                      id: 'byActivity', header: "What ran", accessorFn: (h, index) => Object?.entries(h?.byActivity)?.map(([k, v]) => `${words(k)} ${hm(v)}`)?.join(', '), cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-xs">{Object.entries(h.byActivity).map(([k, v]) => `${words(k)} ${hm(v)}`).join(', ')}</div>;
                      }
                  },
                  {
                      id: 'stopReasons', header: "Why stopped / break", accessorFn: (h, index) => h?.noOperatorMin, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-xs">{Object.entries(h.stopReasons).map(([k, v]) => <div key={k} className="text-red-600">{words(k)} {hm(v)}</div>)}{h.isBreak && h.throughBreak && <div className="text-emerald-700">Ran through the break</div>}{h.scheduledBreakMin > 0 && !h.throughBreak && <div className="text-sky-700">Break (not logged)</div>}{h.noOperatorMin > 0 && <div className="text-amber-700">No operator {hm(h.noOperatorMin)}</div>}</div>;
                      }, meta: { filterType: 'date' }
                  },
                  {
                      id: 'piecesOk', header: "OK", accessorFn: (h, index) => h?.piecesOk, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-right">{h.piecesOk}</div>;
                      }
                  },
                  {
                      id: 'piecesRejected', header: "Rej", accessorFn: (h, index) => h?.piecesRejected, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-right">{h.piecesRejected}</div>;
                      }
                  },
                  {
                      id: 'cycling', header: "Piece in the machine", accessorFn: (h) => h?.cycling, cell: ({ row: tableRow }) => {
                          const h = tableRow.original;
                          return <div className="text-xs">{h.cycling.map((c, i) => (<div key={i}>{c.serialNo ?? 'Piece'}: {hm(c.sinceMin)} so far{c.plannedCycleMin ? ` of ${hm(c.plannedCycleMin)}` : ''}</div>))}</div>;
                      }
                  }
              ]} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Why the machine stopped</CardTitle></CardHeader>
              <CardContent>
                <DataTable error={report.error ? String(report.error) : undefined} onRetry={() => { void report.refetch() }} tableId="reports-machine-hourly-stop-reasons" data={r.stopReasons}
                  emptyMessage="No stop was recorded."
                  columns={[
                    {
                        accessorKey: 'reason', header: 'Reason', cell: ({ row }) => words(row.original.reason)
                    },
                    {
                        accessorKey: 'minutes', header: 'Duration', meta: { filterType: 'number' }, cell: ({ row }) => hm(row.original.minutes)
                    },
                ]}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Handovers</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['handovers']>[number], unknown> error={report.error ? String(report.error) : undefined} onRetry={() => { void report.refetch() }} tableId="pages-reports-machine-hourly-report-detail-r-handovers" data={r.handovers ?? []} columns={[
                    {
                        id: 'kind', header: "From → To", accessorFn: (h, index) => [`Late start → ${h?.to}`, h?.midCycle ? ' (piece mid-cycle)' : '']?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{h.kind === 'LATE_START' ? `Late start → ${h.to}` : `${h.from} → ${h.to}`}{h.midCycle ? ' (piece mid-cycle)' : ''}</div>;
                        }
                    },
                    {
                        id: 'endedAt', header: "Stopped", accessorFn: (h, index) => h?.endedAt, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{clock(h.endedAt, tz)}</div>;
                        }, meta: { filterType: 'date' }
                    },
                    {
                        id: 'startedAt', header: "Started", accessorFn: (h, index) => h?.startedAt, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{clock(h.startedAt, tz)}</div>;
                        }, meta: { filterType: 'date' }
                    },
                    {
                        id: 'gapMin', header: "Gap", accessorFn: (h, index) => h?.gapMin, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div className={`text-right ${h.gapMin > 0 ? 'text-amber-700' : ''}`}>{h.gapMin ? hm(h.gapMin) : '—'}</div>;
                        }, meta: { filterType: 'number' }
                    }
                ]} />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Operator breaks</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['breaks']>[number], unknown> error={report.error ? String(report.error) : undefined} onRetry={() => { void report.refetch() }} tableId="pages-reports-machine-hourly-report-detail-r-breaks" data={r.breaks ?? []} columns={[
                    {
                        id: 'operator', header: "Operator", accessorFn: (b, index) => b?.operator, cell: ({ row: tableRow }) => {
                            const b = tableRow.original;
                            return <div>{b.operator}</div>;
                        }
                    },
                    {
                        id: 'type', header: "Type", accessorFn: (b, index) => b?.type, cell: ({ row: tableRow }) => {
                            const b = tableRow.original;
                            return <div>{words(b.type)}</div>;
                        }
                    },
                    {
                        id: 'start', header: "From", accessorFn: (b, index) => b?.start, cell: ({ row: tableRow }) => {
                            const b = tableRow.original;
                            return <div>{clock(b.start, tz)}</div>;
                        }
                    },
                    {
                        id: 'end', header: "To", accessorFn: (b, index) => b?.end, cell: ({ row: tableRow }) => {
                            const b = tableRow.original;
                            return <div>{b.end ? clock(b.end, tz) : 'on break'}</div>;
                        }
                    },
                    {
                        id: 'machineRunning', header: "Machine", accessorFn: (b, index) => b?.machineRunning ? 'Kept running' : `Stopped${b?.stopReason ? ` — ${words(b?.stopReason)}` : ''}`, cell: ({ row: tableRow }) => {
                            const b = tableRow.original;
                            return <div>{b.machineRunning ? 'Kept running' : `Stopped${b.stopReason ? ` — ${words(b.stopReason)}` : ''}`}</div>;
                        }
                    }
                ]} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Pieces finished</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['pieces']>[number], unknown> error={report.error ? String(report.error) : undefined} onRetry={() => { void report.refetch() }} tableId="pages-reports-machine-hourly-report-detail-r-pieces" data={r.pieces ?? []} columns={[
                    {
                        id: 'serialNo', header: "Serial", accessorFn: (p, index) => p?.serialNo, cell: ({ row: tableRow }) => {
                            const p = tableRow.original;
                            return <div>{p.serialNo}</div>;
                        }
                    },
                    {
                        id: 'result', header: "Result", accessorFn: (p, index) => p?.result, cell: ({ row: tableRow }) => {
                            const p = tableRow.original;
                            return <div className={p.result === 'OK' ? 'text-emerald-700' : 'text-red-600'}>{p.result}</div>;
                        }
                    },
                    {
                        id: 'operator', header: "Operator", accessorFn: (p, index) => p?.operator, cell: ({ row: tableRow }) => {
                            const p = tableRow.original;
                            return <div>{p.operator}</div>;
                        }
                    },
                    {
                        id: 'at', header: "At", accessorFn: (p, index) => p?.at, cell: ({ row: tableRow }) => {
                            const p = tableRow.original;
                            return <div>{clock(p.at, tz)}</div>;
                        }
                    }
                ]} />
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
