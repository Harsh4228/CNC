import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
                <DataTable<NonNullable<NonNullable<typeof r>['byActivity']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-1" data={r.byActivity ?? []} columns={[
                    {
                        id: 'activity', header: "Activity", accessorFn: (a, index) => a?.activity, cell: ({ row: tableRow }) => {
                            const a = tableRow.original;
                            return <div>{words(a.activity)}</div>;
                        }
                    },
                    {
                        id: 'minutes', header: "Time", accessorFn: (a, index) => a?.minutes, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                            const a = tableRow.original;
                            return <div className="text-right">{hm(a.minutes)}</div>;
                        }
                    }
                ]} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Breaks</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['breaks']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-2" data={r.breaks ?? []} columns={[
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
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Jobs worked</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <DataTable<NonNullable<NonNullable<typeof r>['jobs']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-3" data={r.jobs ?? []} columns={[
                  {
                      id: 'woNo', header: "Work order", accessorFn: (j, index) => j?.woNo, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div>{j.woNo ?? '—'}</div>;
                      }
                  },
                  {
                      id: 'itemCode', header: "Item", accessorFn: (j, index) => j?.itemCode, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div>{j.itemCode ?? '—'}</div>;
                      }
                  },
                  {
                      id: 'operationName', header: "Operation", accessorFn: (j, index) => j?.operationName, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div>{j.operationName ?? '—'}</div>;
                      }
                  },
                  {
                      id: 'machineCode', header: "Machine", accessorFn: (j, index) => j?.machineCode, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div>{j.machineCode ?? '—'}</div>;
                      }
                  },
                  {
                      id: 'totalMin', header: "Time", accessorFn: (j, index) => j?.totalMin, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{hm(j.totalMin)}</div>;
                      }
                  },
                  {
                      id: 'actualSetupMin', header: "Setup (actual / plan)", accessorFn: (j, index) => j?.actualSetupMin, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{hm(j.actualSetupMin)}/ {j.plannedSetupMin === null ? '—' : hm(j.plannedSetupMin)}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'plannedCycleMin', header: "Cycle plan", accessorFn: (j, index) => j?.plannedCycleMin === null ? '—' : hm(j?.plannedCycleMin), cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{j.plannedCycleMin === null ? '—' : hm(j.plannedCycleMin)}</div>;
                      }, meta: { filterType: 'number' }
                  },
                  {
                      id: 'piecesOk', header: "OK", accessorFn: (j, index) => j?.piecesOk, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{j.piecesOk}</div>;
                      }
                  },
                  {
                      id: 'piecesRejected', header: "Rej", accessorFn: (j, index) => j?.piecesRejected, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{j.piecesRejected}</div>;
                      }
                  },
                  {
                      id: 'piecesRework', header: "Rework", accessorFn: (j, index) => j?.piecesRework, cell: ({ row: tableRow }) => {
                          const j = tableRow.original;
                          return <div className="text-right">{j.piecesRework}</div>;
                      }
                  }
              ]} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Handovers</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['handovers']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-4" data={r.handovers ?? []} columns={[
                    {
                        id: 'actions0', header: "", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{h.kind === 'LATE_START' ? 'Late start' : h.direction === 'IN' ? 'Took over' : 'Handed over'}{h.midCycle ? ' (piece mid-cycle)' : ''}</div>;
                        }
                    },
                    {
                        id: 'machineCode', header: "Machine", accessorFn: (h, index) => h?.machineCode, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{h.machineCode}</div>;
                        }
                    },
                    {
                        id: 'endedAt', header: "Outgoing stopped", accessorFn: (h, index) => h?.endedAt, cell: ({ row: tableRow }) => {
                            const h = tableRow.original;
                            return <div>{clock(h.endedAt, tz)}</div>;
                        }, meta: { filterType: 'date' }
                    },
                    {
                        id: 'startedAt', header: "Incoming started", accessorFn: (h, index) => h?.startedAt, cell: ({ row: tableRow }) => {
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
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Machine stops during the shift</CardTitle></CardHeader>
              <CardContent>
                <DataTable<NonNullable<NonNullable<typeof r>['downtimes']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-5" data={r.downtimes ?? []} columns={[
                    {
                        id: 'machineCode', header: "Machine", accessorFn: (d, index) => d?.machineCode, cell: ({ row: tableRow }) => {
                            const d = tableRow.original;
                            return <div>{d.machineCode}</div>;
                        }
                    },
                    {
                        id: 'reason', header: "Reason", accessorFn: (d, index) => d?.reason, cell: ({ row: tableRow }) => {
                            const d = tableRow.original;
                            return <div>{words(d.reason)}</div>;
                        }
                    },
                    {
                        id: 'start', header: "From", accessorFn: (d, index) => d?.start, cell: ({ row: tableRow }) => {
                            const d = tableRow.original;
                            return <div>{clock(d.start, tz)}</div>;
                        }
                    },
                    {
                        id: 'end', header: "To", accessorFn: (d, index) => d?.end, cell: ({ row: tableRow }) => {
                            const d = tableRow.original;
                            return <div>{d.end ? clock(d.end, tz) : 'ongoing'}</div>;
                        }
                    }
                ]} />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Pieces finished</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <DataTable<NonNullable<NonNullable<typeof r>['pieces']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-6" data={r.pieces ?? []} columns={[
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
                      id: 'machineCode', header: "Machine", accessorFn: (p, index) => p?.machineCode, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{p.machineCode}</div>;
                      }
                  },
                  {
                      id: 'woNo', header: "Work order", accessorFn: (p, index) => p?.woNo, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{p.woNo}</div>;
                      }
                  },
                  {
                      id: 'operationName', header: "Operation", accessorFn: (p, index) => p?.operationName, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{p.operationName}</div>;
                      }
                  },
                  {
                      id: 'startedAt', header: "Started", accessorFn: (p, index) => p?.startedAt, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{clock(p.startedAt, tz)}</div>;
                      }, meta: { filterType: 'date' }
                  },
                  {
                      id: 'completedAt', header: "Finished", accessorFn: (p, index) => p?.completedAt, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{clock(p.completedAt, tz)}</div>;
                      }
                  },
                  {
                      id: 'rejectReason', header: "Reason", accessorFn: (p, index) => p?.rejectReason, cell: ({ row: tableRow }) => {
                          const p = tableRow.original;
                          return <div>{p.rejectReason ?? ''}</div>;
                      }
                  }
              ]} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Timeline</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <DataTable<NonNullable<NonNullable<typeof r>['timeline']>[number], unknown> tableId="pages-reports-operator-shift-report-detail-7" data={r.timeline ?? []} columns={[
                  {
                      id: 'start', header: "From", accessorFn: (t, index) => t?.start, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div>{clock(t.start, tz)}</div>;
                      }
                  },
                  {
                      id: 'end', header: "To", accessorFn: (t, index) => t?.end, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div>{clock(t.end, tz)}</div>;
                      }
                  },
                  {
                      id: 'minutes', header: "Time", accessorFn: (t, index) => t?.minutes, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div className="text-right">{hm(t.minutes)}</div>;
                      }
                  },
                  {
                      id: 'category', header: "What", accessorFn: (t, index) => t?.label, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          const i = tableRow.index;
                          return <div><i className={`mr-2 inline-block h-2.5 w-2.5 rounded-sm ${CATEGORY_STYLE[t.category] ?? 'bg-slate-300'}`}/>{t.category === 'WORK' || t.category === 'BREAK' ? words(t.label) : CATEGORY_TEXT[t.category] ?? t.category}</div>;
                      }
                  },
                  {
                      id: 'machineCode', header: "Machine", accessorFn: (t, index) => t?.machineCode, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div>{t.machineCode ?? ''}</div>;
                      }
                  },
                  {
                      id: 'piece', header: "Piece", accessorFn: (t, index) => t?.piece, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div>{t.piece ?? ''}</div>;
                      }
                  },
                  {
                      id: 'workOrder', header: "Work order", accessorFn: (t, index) => t?.workOrder, cell: ({ row: tableRow }) => {
                          const t = tableRow.original;
                          return <div>{t.workOrder ?? ''}</div>;
                      }
                  }
              ]} />
            </CardContent>
          </Card>

          <ChecksPanel checks={r.checks} allOk={r.allChecksOk} />
          </>}
        </div>
  )
}
