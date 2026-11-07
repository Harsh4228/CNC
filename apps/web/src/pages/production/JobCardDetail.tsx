import { DataTable } from '@/components/shared/DataTable'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ClipboardCheck, ExternalLink, Clock, Wrench, PauseCircle, Cog, FileDown } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { productionApi, shopfloorApi } from '@/lib/api'
import { formatDate, formatDateTime, formatDuration } from '@/lib/utils'
import { JobLiveStatus } from '@/components/production/JobLiveStatus'
import { FirstOffBadge, TaskStatusBadge } from '@/components/quality/first-off/badges'
import type { BoardOperation, TaskSummary, WorkOrderBoard } from '@/types/production'
import type { JobTimeline, JobTimeSummary as JobTimeSummaryType, ActivityType } from '@/types/index'
import { PiecesMatrix } from '@/components/production/board/PiecesMatrix'
import { AssignTaskDialog } from '@/components/production/board/AssignTaskDialog'
import { InspectionSheetDialog } from '@/components/production/board/InspectionSheetDialog'
import { TASK_CLOSED } from '@/components/production/board/boardUi'
import { usePermissions } from '@/hooks/usePermissions'
import { workTypeOf } from '@/lib/workType'
import { Cpu } from 'lucide-react'
import { useState } from 'react'

const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not load this job card'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  )
}

const ACTIVITY_LABELS: Record<ActivityType, string> = {
  SETUP: 'Setup',
  FIRST_PIECE: 'First piece',
  LOADING: 'Loading',
  CYCLE: 'Cycle',
  UNLOADING: 'Unloading',
  INSPECTION: 'Inspection',
  DEBURRING: 'Deburring',
  TOOL_CHANGE: 'Tool change',
  WAITING: 'Waiting',
  OTHER: 'Other',
}

const ACTIVITY_COLORS: Record<ActivityType, string> = {
  SETUP: 'bg-blue-100 text-blue-800',
  FIRST_PIECE: 'bg-purple-100 text-purple-800',
  LOADING: 'bg-cyan-100 text-cyan-800',
  CYCLE: 'bg-green-100 text-green-800',
  UNLOADING: 'bg-teal-100 text-teal-800',
  INSPECTION: 'bg-indigo-100 text-indigo-800',
  DEBURRING: 'bg-yellow-100 text-yellow-800',
  TOOL_CHANGE: 'bg-orange-100 text-orange-800',
  WAITING: 'bg-red-100 text-red-800',
  OTHER: 'bg-muted text-muted-foreground',
}

function ActivityBadge({ activity }: { activity: ActivityType }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${ACTIVITY_COLORS[activity] ?? 'bg-muted text-muted-foreground'}`}>
      {ACTIVITY_LABELS[activity] ?? activity}
    </span>
  )
}

function fmtSec(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  return formatDuration(seconds / 60)
}

/**
 * Production → job card = one operation (routing step) of a work order. For task-based work orders the real
 * work is in its tasks (machine + operator + set of pieces), shown from the work order board; legacy job cards
 * keep the live machine / piece view.
 */
export default function JobCardDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const qc = useQueryClient()
  const { data: jc, error, isLoading } = useQuery({ queryKey: ['job-card', id], queryFn: () => productionApi.getJobCard(id!), enabled: !!id })
  const woId: string | undefined = jc?.woId
  const [docsOpen, setDocsOpen] = useState(false)
  const { data: board, isError: boardFailed } = useQuery<WorkOrderBoard>({
    queryKey: ['wo-board', woId],
    queryFn: () => productionApi.getBoard(woId!),
    enabled: !!woId,
    refetchInterval: 20_000,
  })
  const { data: timeline } = useQuery<JobTimeline>({
    queryKey: ['job-timeline', id],
    queryFn: () => shopfloorApi.getJobTimeline(id!),
    enabled: !!id && !!jc,
    refetchInterval: 30_000,
  })

  const refreshCard = () => {
    void qc.invalidateQueries({ queryKey: ['job-card', id] })
    void qc.invalidateQueries({ queryKey: ['wo-board', woId] })
    void qc.invalidateQueries({ queryKey: ['job-timeline', id] })
  }

  const op: BoardOperation | undefined = board?.operations.find((o) => o.id === id)
  const taskMode = board?.mode === 'tasks' && !!op
  const legacy = board?.mode === 'legacy' || boardFailed || (!!board && !op)

  const woNo: string | undefined = jc?.workOrder?.woNo || board?.wo.woNo
  const item = jc?.workOrder?.item ?? board?.wo.item
  const opName: string | null = jc?.operation?.name ?? op?.name ?? null
  const opLabel = `Op ${jc?.sequence ?? op?.sequence ?? ''}${opName ? ` ${opName}` : ''}`

  // Derived stats from timeline summary
  const byActivity = timeline?.summary.byActivity ?? {}
  const setupMin = byActivity['SETUP']?.minutes ?? 0
  const cycleMin = byActivity['CYCLE']?.minutes ?? 0
  const toolChangeCount = byActivity['TOOL_CHANGE']?.count ?? 0
  const waitingMin = byActivity['WAITING']?.minutes ?? 0
  const hasTimeline = (timeline?.logs.length ?? 0) > 0

  if (isLoading) return <MachineLoader label="Loading job card..." />
  if (error) {
    return (
      <div className="space-y-4">
        <PageHeader title="Job card" breadcrumbs={[{ label: 'Production' }, { label: 'Job Cards', href: '/production/job-cards' }]} />
        <p className="text-sm text-destructive">{errMsg(error)}</p>
        <Button variant="outline" onClick={() => navigate('/production/job-cards')}><ArrowLeft className="mr-2 h-4 w-4" />Back to job cards</Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={jc ? `${jc.jcNo} · ${opLabel}` : isLoading ? 'Loading…' : 'Job card'}
        description={[woNo, item?.code, item?.name].filter(Boolean).join(' · ') || undefined}
        breadcrumbs={[{ label: 'Production' }, { label: 'Job Cards', href: '/production/job-cards' }, { label: jc?.jcNo || '' }]}
        backHref="/production/job-cards"
        actions={
          <div className="flex flex-wrap gap-2">
            {woId && (
              <Button variant="outline" onClick={() => navigate(`/production/work-orders/${woId}`)}>
                <ExternalLink className="mr-2 h-4 w-4" />Work order
              </Button>
            )}
            {jc?.id && board && workTypeOf(board.operations.find((o) => o.id === jc.id) ?? jc) === 'MACHINE' && (
              <Button variant="outline" onClick={() => navigate(`/quality/setting-approval?jobCardId=${jc.id}`)}>
                <ClipboardCheck className="mr-2 h-4 w-4" />Setting approval
              </Button>
            )}
            {woId && !jc?.isExternal && (
              <Button variant="outline" onClick={() => setDocsOpen(true)}>
                <FileDown className="mr-2 h-4 w-4" />Quality reports
              </Button>
            )}
          </div>
        }
      />

      {woId && <InspectionSheetDialog woId={woId} jobCardId={jc?.id} open={docsOpen} onClose={() => setDocsOpen(false)} />}

      {/* Info cards row */}
      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Operation</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="JC Number"><span className="font-mono font-bold">{jc?.jcNo ?? '—'}</span></Row>
            <Row label="Work Order">
              {woId && woNo
                ? <Link to={`/production/work-orders/${woId}`} className="font-mono font-medium text-primary hover:underline">{woNo}</Link>
                : <span className="font-mono">{woNo || '—'}</span>}
            </Row>
            <Row label="Item">{item ? <><span className="font-mono">{item.code}</span>{item.name ? ` · ${item.name}` : ''}</> : '—'}</Row>
            <Row label="Operation">{opLabel.trim() === 'Op' ? '—' : opLabel}</Row>
            {taskMode ? (
              <>
                <Row label="Done by">{op ? (workTypeOf(op) === 'OUTSIDE' ? 'Outside — vendor' : workTypeOf(op) === 'MANUAL' ? 'In-house — no machine' : 'Machine') : '—'}</Row>
                {op && workTypeOf(op) === 'MACHINE' && <Row label="Machine type">{op.machineType?.replace(/_/g, ' ') || 'Any machine'}</Row>}
                <Row label="Tasks">{op?.tasks.length ?? 0}</Row>
              </>
            ) : (
              <>
                <Row label="Machine">{jc?.machine?.name || '—'}</Row>
                <Row label="Operator">{jc?.operator?.name || '—'}</Row>
              </>
            )}
            <Row label="Status">{jc?.status ? <StatusBadge status={jc.status} /> : '—'}</Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Piece Count</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {taskMode && op ? (
              <>
                <Row label="Planned">{op.totals.planned}</Row>
                <Row label="OK"><span className="text-lg font-bold text-green-600">{op.totals.ok}</span></Row>
                <Row label="Rejected"><span className="text-lg font-bold text-red-600">{op.totals.rejected}</span></Row>
                {op.totals.rework > 0 && <Row label="Rework"><span className="font-medium text-amber-600">{op.totals.rework}</span></Row>}
                <Row label="Ready · waiting">{op.totals.ready} · {op.totals.waiting}</Row>
                <Row label="In process">{op.totals.inProcess}</Row>
                {op.isExternal && <Row label="At vendor">{op.totals.atVendor}</Row>}
              </>
            ) : (
              <>
                <Row label="Planned">{jc?.plannedQty ?? '—'}</Row>
                <Row label="Good"><span className="text-lg font-bold text-green-600">{jc?.goodQty ?? '—'}</span></Row>
                <Row label="Reject"><span className="text-lg font-bold text-red-600">{jc?.rejectQty ?? '—'}</span></Row>
                <Row label="Remaining">{jc?.remainingQty ?? '—'}</Row>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Created">{formatDate(jc?.createdAt)}</Row>
            <Row label="Started">{jc?.startedAt ? formatDateTime(jc.startedAt) : '—'}</Row>
            <Row label="Completed">{jc?.completedAt ? formatDateTime(jc.completedAt) : '—'}</Row>
            {timeline?.summary && (
              <>
                {setupMin > 0 && <Row label="Setup time"><span className="font-medium">{formatDuration(setupMin)}</span></Row>}
                {cycleMin > 0 && <Row label="Run time"><span className="font-medium text-green-700">{formatDuration(cycleMin)}</span></Row>}
                {timeline.summary.actual.runMinPerPiece != null && (
                  <Row label="Cycle / piece"><span className="font-medium">{formatDuration(timeline.summary.actual.runMinPerPiece)}</span></Row>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Activity totals strip — only visible when there is timeline data */}
      {hasTimeline && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile icon={<Cog className="h-4 w-4 text-blue-600" />} label="Setup" value={setupMin > 0 ? formatDuration(setupMin) : '—'} />
          <StatTile icon={<Clock className="h-4 w-4 text-green-600" />} label="Run time" value={cycleMin > 0 ? formatDuration(cycleMin) : '—'} />
          <StatTile icon={<Wrench className="h-4 w-4 text-orange-600" />} label="Tool changes" value={toolChangeCount > 0 ? String(toolChangeCount) : '—'} />
          <StatTile icon={<PauseCircle className="h-4 w-4 text-red-500" />} label="Waiting" value={waitingMin > 0 ? formatDuration(waitingMin) : '—'} />
        </div>
      )}

      {/* Tabs: tasks/legacy + activity timeline */}
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">
            {taskMode ? 'Tasks' : 'Live status'}
          </TabsTrigger>
          <TabsTrigger value="activity" disabled={!hasTimeline}>
            Activity {hasTimeline && <Badge variant="secondary" className="ml-1.5">{timeline!.logs.length}</Badge>}
          </TabsTrigger>
          {toolChangeCount > 0 && (
            <TabsTrigger value="tools">
              Tools <Badge variant="secondary" className="ml-1.5">{toolChangeCount}</Badge>
            </TabsTrigger>
          )}
          {timeline?.summary && (
            <TabsTrigger value="time">Time analysis</TabsTrigger>
          )}
          {woId && board && (
            <TabsTrigger value="flow">Piece flow</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          {taskMode && op && woId && <OperationTasks op={op} woId={woId} woNo={woNo} />}
          {legacy && id && jc && !jc.isExternal && (
            <JobLiveStatus jobCardId={id} woId={jc.woId} machineName={jc.machine ? `${jc.machine.code ?? ''} ${jc.machine.name ?? ''}`.trim() : null} onChanged={refreshCard} />
          )}
          {jc && !board && !boardFailed && <MachineLoader label="Loading tasks..." size="sm" />}
        </TabsContent>

        <TabsContent value="activity" className="mt-4">
          {timeline && <ActivityTimeline logs={timeline.logs} />}
        </TabsContent>

        {toolChangeCount > 0 && (
          <TabsContent value="tools" className="mt-4">
            <ToolChangesTab logs={timeline?.logs ?? []} />
          </TabsContent>
        )}

        {timeline?.summary && (
          <TabsContent value="time" className="mt-4">
            <TimeAnalysisCard summary={timeline.summary} />
          </TabsContent>
        )}

        {woId && board && (
          <TabsContent value="flow" className="mt-4 space-y-6">
            <OperationFlowBanner operations={board.operations} currentId={id} />
            <PiecesMatrix woId={woId} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}

function StatTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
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

function ActivityTimeline({ logs }: { logs: TimelineLog[] }) {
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
                  id: 'startedAt', header: "Started", accessorFn: (log, index) => log?.startedAt, cell: ({ row }) => {
                      const log = row.original;
                      return <div className="text-sm tabular-nums">{formatDateTime(log.startedAt)}</div>;
                  }, meta: { filterType: 'date' }
              },
              {
                  id: 'seconds', header: "Duration", accessorFn: (log, index) => fmtSec(log?.seconds), cell: ({ row }) => {
                      const log = row.original;
                      return <div className="tabular-nums">{log.seconds > 0 ? fmtSec(log.seconds) : '—'}</div>;
                  }, meta: { filterType: 'number' }
              },
              {
                  id: 'serialNo', header: "Piece", accessorFn: (log, index) => log?.serialNo ?? (log?.pieceNo != null ? `#${log?.pieceNo}` : '—'), cell: ({ row }) => {
                      const log = row.original;
                      return <div className="font-mono text-xs">{log.serialNo ?? (log.pieceNo != null ? `#${log.pieceNo}` : '—')}</div>;
                  }
              },
              {
                  id: 'operatorName', header: "Operator", accessorFn: (log, index) => log?.operatorName, cell: ({ row }) => {
                      const log = row.original;
                      return <div className="text-sm">{log.operatorName ?? '—'}</div>;
                  }
              },
              {
                  id: 'endReason', header: "Notes", accessorFn: (log, index) => log?.endReason, cell: ({ row }) => {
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

function ToolChangesTab({ logs }: { logs: TimelineLog[] }) {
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
                id: 'column0', header: "#", accessorFn: (log, index) => { const i = index; return i + 1; }, cell: ({ row }) => {
                    const log = row.original;
                    const i = row.index;
                    return <div className="tabular-nums text-muted-foreground">{i + 1}</div>;
                }
            },
            {
                id: 'startedAt', header: "Time", accessorFn: (log, index) => log?.startedAt, meta: { filterType: 'date' }, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm tabular-nums">{formatDateTime(log.startedAt)}</div>;
                }
            },
            {
                id: 'seconds', header: "Duration", accessorFn: (log, index) => fmtSec(log?.seconds), cell: ({ row }) => {
                    const log = row.original;
                    return <div className="tabular-nums">{log.seconds > 0 ? fmtSec(log.seconds) : '—'}</div>;
                }, meta: { filterType: 'number' }
            },
            {
                id: 'serialNo', header: "Piece at change", accessorFn: (log, index) => log?.serialNo ?? (log?.pieceNo != null ? `#${log?.pieceNo}` : '—'), cell: ({ row }) => {
                    const log = row.original;
                    return <div className="font-mono text-xs">{log.serialNo ?? (log.pieceNo != null ? `#${log.pieceNo}` : '—')}</div>;
                }
            },
            {
                id: 'operatorName', header: "Operator", accessorFn: (log, index) => log?.operatorName, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm">{log.operatorName ?? '—'}</div>;
                }
            },
            {
                id: 'notes', header: "Notes", accessorFn: (log, index) => log?.notes, cell: ({ row }) => {
                    const log = row.original;
                    return <div className="text-sm text-muted-foreground">{log.notes ?? '—'}</div>;
                }
            }
        ]} />
      </CardContent>
    </Card>
  )
}

function TimeAnalysisCard({ summary }: { summary: JobTimeSummaryType }) {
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
function OperationFlowBanner({ operations, currentId }: { operations: BoardOperation[]; currentId: string | undefined }) {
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
                      <span className="text-muted-foreground">Ready</span>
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
function OperationTasks({ op, woId, woNo }: { op: BoardOperation; woId: string; woNo?: string }) {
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
                    id: 'taskNo', header: "Task", accessorFn: (t, index) => [t?.taskNo, t?.lotNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const t = row.original;
                        return <div><span className="font-mono text-sm font-medium">{t.taskNo}</span>{t.lotNo && <span className="block font-mono text-xs text-muted-foreground">{t.lotNo}</span>}</div>;
                    }
                },
                {
                    id: 'column1', header: () => <>{op.isExternal ? 'Vendor' : 'Machine'}</>, accessorFn: (_row, index) => index + 1, cell: ({ row }) => {
                        const t = row.original;
                        const machine = machineLabel(t);
                        return <div className="text-sm">{machine ?? <span className="text-muted-foreground">Not assigned</span>}</div>;
                    }
                },
                {
                    id: 'operator', header: "Operator", accessorFn: (t) => t?.operator, cell: ({ row }) => {
                        const t = row.original;
                        return <div className="text-sm">{t.operator?.name ?? <span className="text-muted-foreground">—</span>}</div>;
                    }
                },
                {
                    id: 'status', header: "Status", accessorFn: (t, index) => t?.status, cell: ({ row }) => {
                        const t = row.original;
                        return <div><TaskStatusBadge status={t.status}/></div>;
                    }
                },
                {
                    id: 'qtyOk', header: "OK / Rejected / Total", accessorFn: (t, index) => t?.qtyOk, cell: ({ row }) => {
                        const t = row.original;
                        const done = t.qtyOk + t.qtyRejected;
                        const pct = t.plannedQty > 0 ? Math.min(100, Math.round((done / t.plannedQty) * 100)) : 0;
                        return <div className="text-right tabular-nums"><span className="font-semibold text-green-700">{t.qtyOk}</span>{' / '}<span className="font-semibold text-red-700">{t.qtyRejected}</span>{' / '}<span>{t.plannedQty}</span>{t.qtyRework > 0 && <span className="block text-xs text-amber-700">{t.qtyRework} rework</span>}<div className="ml-auto mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                                      <div className="h-full bg-green-500" style={{ width: `${pct}%` }}/>
                                    </div></div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'readyQty', header: "Ready · Waiting · In process", accessorFn: (t, index) => [t?.readyQty, t?.waitingQty, t?.inProcessQty, t?.atVendorQty]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const t = row.original;
                        return <div className="text-right text-sm tabular-nums">{t.readyQty}· {t.waitingQty}· {t.inProcessQty}{t.atVendorQty > 0 && <span className="block text-xs text-muted-foreground">{t.atVendorQty} at vendor</span>}</div>;
                    }
                },
                {
                    id: 'firstOffStatus', header: "First-off", accessorFn: (t, index) => t?.firstOffStatus, cell: ({ row }) => {
                        const t = row.original;
                        return <div><FirstOffBadge status={t.firstOffStatus}/></div>;
                    }
                },
                {
                    id: 'change', header: '', enableSorting: false, cell: ({ row }) => {
                        const t = row.original;
                        return mayChange(t) && t.readyQty + t.waitingQty > 0
                          ? <Button variant="outline" size="sm" onClick={() => setChanging(t)}><Cpu className="mr-1.5 h-3.5 w-3.5" />Change machine(s)</Button>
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
