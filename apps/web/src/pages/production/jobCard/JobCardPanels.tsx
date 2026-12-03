// Job card panels: stats, activity timeline, tool changes, time analysis, operation flow and tasks.
import { DataTable } from '@/components/shared/DataTable'
import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { formatDateTime, formatDuration } from '@/lib/utils'
import { FirstOffBadge, TaskStatusBadge } from '@/components/quality/first-off/badges'
import type { BoardOperation, TaskSummary } from '@/types/production'
import type { JobTimeline, JobTimeSummary as JobTimeSummaryType, ActivityType } from '@/types/index'
import { AssignTaskDialog } from '@/components/production/board/AssignTaskDialog'
import { TASK_CLOSED } from '@/components/production/board/boardUi'
import { usePermissions } from '@/hooks/usePermissions'
import { workTypeOf } from '@/lib/workType'
import { Cpu } from 'lucide-react'
import { useState } from 'react'
import { ActivityBadge, Row, fmtSec } from './jobCardUi'

export function StatTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-4">
      {icon}
      <div>
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-lg font-semibold tabular-nums">{value}</p>
      </div>
    </div>
  )
}

type TimelineLog = JobTimeline['logs'][number]

export function ActivityTimeline({ logs }: { logs: TimelineLog[] }) {
  if (logs.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No activity recorded yet.</p>
  }
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="overflow-x-auto">
          <DataTable<NonNullable<typeof logs>[number], unknown> tableId="pages-production-job-card-detail-detail-1" data={logs ?? []} columns={[
              {
                  id: 'activity', header: "Activity", accessorFn: (log) => log?.activity, cell: ({ row }) => {
                      const log = row.original;
                      return <div><ActivityBadge activity={log.activity}/>{log.running && <Badge variant="outline" className="ml-1 border-green-400 text-green-700">live</Badge>}</div>;
                  }
              },
              {
                  id: 'startedAt', header: "Started", accessorFn: (log) => log?.startedAt, cell: ({ row }) => {
                      const log = row.original;
                      return <div className="text-sm tabular-nums">{formatDateTime(log.startedAt)}</div>;
                  }, meta: { filterType: 'date' }
              },
              {
                  id: 'seconds', header: "Duration", accessorFn: (log) => fmtSec(log?.seconds), cell: ({ row }) => {
                      const log = row.original;
                      return <div className="tabular-nums">{log.seconds > 0 ? fmtSec(log.seconds) : '—'}</div>;
                  }, meta: { filterType: 'number' }
              },
              {
                  id: 'serialNo', header: "Piece", accessorFn: (log) => log?.serialNo ?? (log?.pieceNo != null ? `#${log?.pieceNo}` : '—'), cell: ({ row }) => {
                      const log = row.original;
                      return <div className="font-mono text-xs">{log.serialNo ?? (log.pieceNo != null ? `#${log.pieceNo}` : '—')}</div>;
                  }
              },
              {
                  id: 'operatorName', header: "Operator", accessorFn: (log) => log?.operatorName, cell: ({ row }) => {
                      const log = row.original;
                      return <div className="text-sm">{log.operatorName ?? '—'}</div>;
                  }
              },
              {
                  id: 'endReason', header: "Notes", accessorFn: (log) => log?.endReason, cell: ({ row }) => {
                      const log = row.original;
                      return <div className="max-w-[200px] truncate text-sm text-muted-foreground">{log.endReason ? <span className="text-amber-700">{log.endReason}</span> : log.notes ?? '—'}</div>;
                  }
              }
          ]} />
        </div>
      </CardContent>
    </Card>
  )
}

export function ToolChangesTab({ logs }: { logs: TimelineLog[] }) {
  const toolLogs = logs.filter((l) => l.activity === 'TOOL_CHANGE')
  if (toolLogs.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No tool changes recorded.</p>
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tool Changes</CardTitle>
        <CardDescription>{toolLogs.length} change{toolLogs.length !== 1 ? 's' : ''} recorded</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable<NonNullable<typeof toolLogs>[number], unknown> tableId="pages-production-job-card-detail-detail-2" data={toolLogs ?? []} columns={[
            {
                id: 'column0', header: "#", accessorFn: (_log, index) => index + 1, cell: ({ row }) => {
                    const i = row.index;
                    return <div className="tabular-nums text-muted-foreground">{i + 1}</div>;
                }
            },
            {
                id: 'startedAt', header: "Time", accessorFn: (log) => log?.startedAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm tabular-nums">{formatDateTime(log.startedAt)}</div>;
                }
            },
            {
                id: 'seconds', header: "Duration", accessorFn: (log) => fmtSec(log?.seconds), cell: ({ row }) => {
                    const log = row.original;
                    return <div className="tabular-nums">{log.seconds > 0 ? fmtSec(log.seconds) : '—'}</div>;
                }, meta: { filterType: 'number' }
            },
            {
                id: 'serialNo', header: "Piece at change", accessorFn: (log) => log?.serialNo ?? (log?.pieceNo != null ? `#${log?.pieceNo}` : '—'), cell: ({ row }) => {
                    const log = row.original;
                    return <div className="font-mono text-xs">{log.serialNo ?? (log.pieceNo != null ? `#${log.pieceNo}` : '—')}</div>;
                }
            },
            {
                id: 'operatorName', header: "Operator", accessorFn: (log) => log?.operatorName, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm">{log.operatorName ?? '—'}</div>;
                }
            },
            {
                id: 'notes', header: "Notes", accessorFn: (log) => log?.notes, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm text-muted-foreground">{log.notes ?? '—'}</div>;
                }
            }
        ]} />
      </CardContent>
    </Card>
  )
}

export function TimeAnalysisCard({ summary }: { summary: JobTimeSummaryType }) {
  const { byActivity, actual, planned, piecesDone, ok, rejected } = summary
  const activities = Object.entries(byActivity).sort((a, b) => b[1].minutes - a[1].minutes)
  const totalMin = actual.totalMin

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Actual times</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {actual.setupMin > 0 && <Row label="Setup">{formatDuration(actual.setupMin)}</Row>}
            {actual.runMinPerPiece != null && <Row label="Run / piece">{formatDuration(actual.runMinPerPiece)}</Row>}
            {actual.cycleMinPerPiece != null && <Row label="Cycle / piece">{formatDuration(actual.cycleMinPerPiece)}</Row>}
            {actual.handlingMinPerPiece != null && <Row label="Handling / piece">{formatDuration(actual.handlingMinPerPiece)}</Row>}
            {actual.lossMin > 0 && <Row label="Loss"><span className="text-amber-700">{formatDuration(actual.lossMin)}</span></Row>}
            <Row label="Total">{formatDuration(totalMin)}</Row>
          </CardContent>
        </Card>

        {planned && (
          <Card>
            <CardHeader><CardTitle className="text-base">Planned times</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {planned.setupMin > 0 && <Row label="Setup">{formatDuration(planned.setupMin)}</Row>}
              <Row label="Cycle / piece">{formatDuration(planned.cycleMin)}</Row>
              {planned.machineType && <Row label="Machine type">{planned.machineType.replace(/_/g, ' ')}</Row>}
              {piecesDone > 0 && <Row label="Pcs done">{piecesDone} ({ok} OK · {rejected} rejected)</Row>}
            </CardContent>
          </Card>
        )}
      </div>

      {activities.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Time by activity</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {activities.map(([activity, { minutes, count }]) => {
              const pct = totalMin > 0 ? Math.min(100, Math.round((minutes / totalMin) * 100)) : 0
              return (
                <div key={activity} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <ActivityBadge activity={activity as ActivityType} />
                      <span className="text-muted-foreground text-xs">×{count}</span>
                    </div>
                    <span className="tabular-nums font-medium">{formatDuration(minutes)} <span className="text-muted-foreground text-xs">({pct}%)</span></span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full ${activity === 'CYCLE' ? 'bg-green-500' : activity === 'SETUP' ? 'bg-blue-500' : activity === 'WAITING' ? 'bg-red-400' : activity === 'TOOL_CHANGE' ? 'bg-orange-400' : 'bg-muted-foreground'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

/** Horizontal operation chain — arrows between ops, current op highlighted, OK/rejected counts per step */
export function OperationFlowBanner({ operations, currentId }: { operations: BoardOperation[]; currentId: string | undefined }) {
  const ops = [...operations].sort((a, b) => a.sequence - b.sequence)
  if (ops.length === 0) return null

  return (
    <div>
      <p className="mb-3 text-sm font-medium text-muted-foreground">Operation chain — how pieces flow through each step</p>
      <div className="flex flex-wrap items-stretch gap-0">
        {ops.map((op, i) => {
          const isCurrent = op.id === currentId
          const done = op.totals.ok + op.totals.rejected
          const pct = op.totals.planned > 0 ? Math.min(100, Math.round((op.totals.ok / op.totals.planned) * 100)) : 0
          return (
            <div key={op.id} className="flex items-stretch">
              {/* Arrow between ops */}
              {i > 0 && (
                <div className="flex items-center px-1 text-muted-foreground">
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" className="shrink-0">
                    <path d="M4 10h12M12 5l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
              )}
              {/* Op node */}
              <div className={`min-w-[130px] rounded-lg border p-3 text-sm ${isCurrent ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-card'}`}>
                <div className="flex items-center justify-between gap-1">
                  <span className={`font-semibold ${isCurrent ? 'text-primary' : ''}`}>Op {op.sequence}</span>
                  <StatusBadge status={op.status} />
                </div>
                {op.name && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={op.name}>{op.name}</p>}
                {workTypeOf(op) === 'OUTSIDE' && <p className="mt-0.5 text-xs text-purple-700">Outside</p>}
                {workTypeOf(op) === 'MANUAL' && <p className="mt-0.5 text-xs text-emerald-700">In-house · no machine</p>}
                {op.machineType && workTypeOf(op) === 'MACHINE' && <p className="mt-0.5 text-xs text-muted-foreground">{op.machineType.replace(/_/g, ' ')}</p>}
                <div className="mt-2 space-y-0.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Planned</span>
                    <span className="font-medium tabular-nums">{op.totals.planned}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-green-700">OK</span>
                    <span className="font-semibold tabular-nums text-green-700">{op.totals.ok}</span>
                  </div>
                  {op.totals.rejected > 0 && (
                    <div className="flex justify-between">
                      <span className="text-red-600">Rejected</span>
                      <span className="font-semibold tabular-nums text-red-600">{op.totals.rejected}</span>
                    </div>
                  )}
                  {op.totals.inProcess > 0 && (
                    <div className="flex justify-between">
                      <span className="text-blue-600">In process</span>
                      <span className="tabular-nums text-blue-600">{op.totals.inProcess}</span>
                    </div>
                  )}
                  {op.totals.ready > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Ready to work</span>
                      <span className="tabular-nums">{op.totals.ready}</span>
                    </div>
                  )}
                </div>
                {/* Progress bar: OK / planned */}
                {done > 0 && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function machineLabel(t: TaskSummary) {
  if (t.isExternal) return t.vendor?.name ? `Vendor · ${t.vendor.name}` : 'Outsourced'
  if (workTypeOf(t) === 'MANUAL') return 'In-house · no machine'
  if (!t.machine) return null
  return [t.machine.code, t.machine.name].filter(Boolean).join(' · ')
}

/** The tasks of this operation (from the work order board) */
export function OperationTasks({ op, woId, woNo }: { op: BoardOperation; woId: string; woNo?: string }) {
  const tasks = op.tasks
  const { can } = usePermissions()
  const [changing, setChanging] = useState<TaskSummary | null>(null)
  // Only machine work changes machine
  const mayChange = (t: TaskSummary) => can('production.edit') && workTypeOf(op) === 'MACHINE' && !TASK_CLOSED.includes(t.status)
  const waitingQc = tasks.some((t) => t.firstOffStatus === 'REQUESTED')
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Tasks</CardTitle>
          <CardDescription>
            Each task is a set of pieces on one machine. Change its machine or share its pieces across several machines with "Change machine(s)"; split or move pieces on the{' '}
            <Link to={`/production/work-orders/${woId}`} className="font-medium text-primary hover:underline">work order {woNo ?? ''}</Link>.
          </CardDescription>
        </div>
        {waitingQc && (
          <Link to="/quality/first-off" className="text-sm font-medium text-amber-800 hover:underline">First-off waiting for QC →</Link>
        )}
      </CardHeader>
      <CardContent>
        {tasks.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No tasks for this operation.</p>
        ) : (
          <div className="overflow-x-auto">
            <DataTable<NonNullable<typeof tasks>[number], unknown> tableId="pages-production-job-card-detail-detail-3" data={tasks ?? []} columns={[
                {
                    id: 'taskNo', header: "Task", accessorFn: (t) => [t?.taskNo, t?.lotNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const t = row.original;
                        return <div><span className="font-mono text-sm font-medium">{t.taskNo}</span>{t.lotNo && <span className="block font-mono text-xs text-muted-foreground">{t.lotNo}</span>}</div>;
                    }
                },
                {
                    // Code on top, name under it — never broken letter by letter
                    id: 'column1', header: op.isExternal ? 'Vendor' : 'Machine', size: 200, accessorFn: (t) => machineLabel(t) ?? '', cell: ({ row }) => {
                        const t = row.original;
                        const machine = machineLabel(t);
                        if (!machine) return <span className="text-sm text-muted-foreground">Not assigned</span>;
                        const [code, ...rest] = machine.split(' · ');
                        return <div className="min-w-0"><p className="whitespace-nowrap font-mono text-sm font-semibold">{code}</p>{rest.length > 0 && <p className="truncate text-xs text-muted-foreground" title={rest.join(' · ')}>{rest.join(' · ')}</p>}</div>;
                    }
                },
                {
                    id: 'operator', header: "Operator", accessorFn: (t) => t?.operator, cell: ({ row }) => {
                        const t = row.original;
                        return <div className="text-sm">{t.operator?.name ?? <span className="text-muted-foreground">—</span>}</div>;
                    }
                },
                {
                    id: 'status', header: "Status", accessorFn: (t) => t?.status, cell: ({ row }) => {
                        const t = row.original;
                        return <div><TaskStatusBadge status={t.status}/></div>;
                    }
                },
                {
                    id: 'qtyOk', header: "Done", size: 170, accessorFn: (t) => t?.qtyOk, cell: ({ row }) => {
                        const t = row.original;
                        const done = t.qtyOk + t.qtyRejected;
                        const pct = t.plannedQty > 0 ? Math.min(100, Math.round((done / t.plannedQty) * 100)) : 0;
                        return <div className="min-w-[8rem] tabular-nums">
                          <p className="whitespace-nowrap text-sm"><b className="text-green-700">{t.qtyOk} OK</b>{t.qtyRejected > 0 && <> · <b className="text-red-700">{t.qtyRejected} rej</b></>}<span className="text-muted-foreground"> of {t.plannedQty}</span></p>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"><div className="h-full bg-green-500" style={{ width: `${pct}%` }}/></div>
                          {t.qtyRework > 0 && <p className="text-xs text-amber-700">{t.qtyRework} rework</p>}
                        </div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    // The pieces not done yet, in words
                    id: 'readyQty', header: "Pieces to do", size: 190, accessorFn: (t) => t?.readyQty, cell: ({ row }) => {
                        const t = row.original;
                        const parts: [number, string, string][] = [
                          [t.inProcessQty, 'on machine', 'text-sky-700'], [t.readyQty, 'ready to work', 'text-foreground'],
                          [t.waitingQty, 'waiting (prev. op)', 'text-muted-foreground'], [t.atVendorQty, 'at vendor', 'text-amber-700'],
                        ];
                        const shown = parts.filter(([n]) => n > 0);
                        if (!shown.length) return <span className="text-sm text-muted-foreground">—</span>;
                        return <div className="space-y-0.5 text-xs tabular-nums">{shown.map(([n, l, c]) => <p key={l} className={`whitespace-nowrap ${c}`}><b>{n}</b> {l}</p>)}</div>;
                    }
                },
                {
                    id: 'firstOffStatus', header: "First-off", accessorFn: (t) => t?.firstOffStatus, cell: ({ row }) => {
                        const t = row.original;
                        return <div><FirstOffBadge status={t.firstOffStatus}/></div>;
                    }
                },
                {
                    id: 'change', header: '', enableSorting: false, cell: ({ row }) => {
                        const t = row.original;
                        return mayChange(t) && t.readyQty + t.waitingQty > 0
                          ? <Button variant="outline" size="sm" className="whitespace-nowrap" onClick={() => setChanging(t)}><Cpu className="mr-1.5 h-3.5 w-3.5" />Change machine</Button>
                          : null;
                    }
                }
            ]} />
          </div>
        )}
      </CardContent>
      <AssignTaskDialog task={changing} focus="machine" onClose={() => setChanging(null)} />
    </Card>
  )
}
