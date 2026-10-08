import { Link, useParams, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ClipboardCheck, ExternalLink } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { productionApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import { JobLiveStatus } from '@/components/production/JobLiveStatus'
import { FirstOffBadge, TaskStatusBadge } from '@/components/quality/first-off/badges'
import type { BoardOperation, TaskSummary, WorkOrderBoard } from '@/types/production'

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
  const { data: board, isError: boardFailed } = useQuery<WorkOrderBoard>({
    queryKey: ['wo-board', woId],
    queryFn: () => productionApi.getBoard(woId!),
    enabled: !!woId,
    refetchInterval: 20_000,
  })
  const refreshCard = () => {
    void qc.invalidateQueries({ queryKey: ['job-card', id] })
    void qc.invalidateQueries({ queryKey: ['wo-board', woId] })
  }

  const op: BoardOperation | undefined = board?.operations.find((o) => o.id === id)
  const taskMode = board?.mode === 'tasks' && !!op
  const legacy = board?.mode === 'legacy' || boardFailed || (!!board && !op)

  const woNo: string | undefined = jc?.workOrder?.woNo || board?.wo.woNo
  const item = jc?.workOrder?.item ?? board?.wo.item
  const opName: string | null = jc?.operation?.name ?? op?.name ?? null
  const opLabel = `Op ${jc?.sequence ?? op?.sequence ?? ''}${opName ? ` ${opName}` : ''}`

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
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => navigate('/production/job-cards')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
            {woId && (
              <Button variant="outline" onClick={() => navigate(`/production/work-orders/${woId}`)}>
                <ExternalLink className="mr-2 h-4 w-4" />Work order
              </Button>
            )}
            {/* Setting approval before production: filled from this job card's routing step, machine and operator */}
            {jc?.id && !jc?.isExternal && (
              <Button variant="outline" onClick={() => navigate(`/quality/setting-approval?jobCardId=${jc.id}`)}>
                <ClipboardCheck className="mr-2 h-4 w-4" />Setting approval
              </Button>
            )}
          </div>
        }
      />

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
                <Row label="Machine type">{op?.machineType?.replace(/_/g, ' ') || (op?.isExternal ? 'Outsourced' : '—')}</Row>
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
          </CardContent>
        </Card>
      </div>

      {taskMode && op && woId && <OperationTasks op={op} woId={woId} woNo={woNo} />}

      {/* Legacy job cards: piece and activity on the machine, piece states at this operation */}
      {legacy && id && jc && !jc.isExternal && (
        <JobLiveStatus jobCardId={id} woId={jc.woId} machineName={jc.machine ? `${jc.machine.code ?? ''} ${jc.machine.name ?? ''}`.trim() : null} onChanged={refreshCard} />
      )}

      {jc && !board && !boardFailed && <p className="text-sm text-muted-foreground">Loading tasks…</p>}
    </div>
  )
}

function machineLabel(t: TaskSummary) {
  if (t.isExternal) return t.vendor?.name ? `Vendor · ${t.vendor.name}` : 'Outsourced'
  if (!t.machine) return null
  return [t.machine.code, t.machine.name].filter(Boolean).join(' · ')
}

/** The tasks of this operation (from the work order board) */
function OperationTasks({ op, woId, woNo }: { op: BoardOperation; woId: string; woNo?: string }) {
  const tasks = op.tasks
  const waitingQc = tasks.some((t) => t.firstOffStatus === 'REQUESTED')
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Tasks</CardTitle>
          <CardDescription>
            Each task is a set of pieces on one machine with one operator. Assign, split or move pieces on the{' '}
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Task</TableHead>
                  <TableHead>{op.isExternal ? 'Vendor' : 'Machine'}</TableHead>
                  <TableHead>Operator</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">OK / Rejected / Total</TableHead>
                  <TableHead className="text-right">Ready · Waiting · In process</TableHead>
                  <TableHead>First-off</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tasks.map((t) => {
                  const done = t.qtyOk + t.qtyRejected
                  const pct = t.plannedQty > 0 ? Math.min(100, Math.round((done / t.plannedQty) * 100)) : 0
                  const machine = machineLabel(t)
                  return (
                    <TableRow key={t.id}>
                      <TableCell>
                        <span className="font-mono text-sm font-medium">{t.taskNo}</span>
                        {t.lotNo && <span className="block font-mono text-xs text-muted-foreground">{t.lotNo}</span>}
                      </TableCell>
                      <TableCell className="text-sm">{machine ?? <span className="text-muted-foreground">Not assigned</span>}</TableCell>
                      <TableCell className="text-sm">{t.operator?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell><TaskStatusBadge status={t.status} /></TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span className="font-semibold text-green-700">{t.qtyOk}</span>
                        {' / '}<span className="font-semibold text-red-700">{t.qtyRejected}</span>
                        {' / '}<span>{t.plannedQty}</span>
                        {t.qtyRework > 0 && <span className="block text-xs text-amber-700">{t.qtyRework} rework</span>}
                        <div className="ml-auto mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-green-500" style={{ width: `${pct}%` }} />
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-sm tabular-nums">
                        {t.readyQty} · {t.waitingQty} · {t.inProcessQty}
                        {t.atVendorQty > 0 && <span className="block text-xs text-muted-foreground">{t.atVendorQty} at vendor</span>}
                      </TableCell>
                      <TableCell><FirstOffBadge status={t.firstOffStatus} /></TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
