import { Link, useParams, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ClipboardCheck, ExternalLink, Clock, Wrench, PauseCircle, Cog, FileDown } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { productionApi, shopfloorApi } from '@/lib/api'
import { formatDate, formatDateTime, formatDuration } from '@/lib/utils'
import { JobLiveStatus } from '@/components/production/JobLiveStatus'
import type { BoardOperation, WorkOrderBoard } from '@/types/production'
import type { JobTimeline } from '@/types/index'
import { PiecesMatrix } from '@/components/production/board/PiecesMatrix'
import { InspectionSheetDialog } from '@/components/production/board/InspectionSheetDialog'
import { workTypeOf } from '@/lib/workType'
import { useState } from 'react'
import { Row, errMsg } from './jobCard/jobCardUi'
import { ActivityTimeline, OperationFlowBanner, OperationTasks, StatTile, TimeAnalysisCard, ToolChangesTab } from './jobCard/JobCardPanels'

/**
 * Production → job card = one operation (routing step) of a work order. For task-based work orders the real
 * work is in its tasks (machine + operator + set of pieces), shown from the work order board; legacy job cards
 * keep the live machine / piece view.
 */
export default function JobCardDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const qc = useQueryClient()
  const { data: jc, error, isLoading } = useQuery({ queryKey: ['job-card', id], queryFn: () => productionApi.getJobCard(id), enabled: !!id })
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
    queryFn: () => shopfloorApi.getJobTimeline(id),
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
                <Row label="Ready to work · waiting">{op.totals.ready} · {op.totals.waiting}</Row>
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
