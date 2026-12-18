import { DataTable } from '@/components/shared/DataTable'
import { ItemRefs, itemRefsText } from '@/components/shared/ItemRefs'
import { useState } from 'react'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, PackageCheck, Pause, Play, X, AlertTriangle, Layers, Grid3x3, Timer, FileDown, Undo2, MoreHorizontal } from 'lucide-react'
import { InspectionSheetDialog } from '@/components/production/board/InspectionSheetDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatDate } from '@/lib/utils'
import type { WorkOrderBoard } from '@/types/production'
import { WorkOrderLotsAnalysis } from '@/components/production/WorkOrderLotsAnalysis'
import { OperationsBoard } from '@/components/production/board/OperationsBoard'
import { PiecesMatrix } from '@/components/production/board/PiecesMatrix'
import { WorkOrderIssuedPanel } from '@/components/production/board/WorkOrderIssuedPanel'
import { CancelWorkOrderDialog, FinishedGoodsDialog } from '@/components/production/board/WorkOrderDialogs'
import { ReturnChallansList, ReturnToCustomerDialog } from '@/components/production/board/ReturnToCustomerDialog'
import { planWoActions, type WoActionKey, type WoActionPlan } from '@/components/production/board/woActions'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PriorityBadge, QtyBar, WoStatusBadge, errMsg, isWoOverdue, toNum, useRefreshProduction } from '@/components/production/board/boardUi'

/**
 * Batch board: header (quantities, progress, due, status, hold / resume / cancel / finished goods), then the
 * operations in routing order with their task cards, the pieces matrix and the time & cost analysis.
 * Batches released before tasks existed (mode 'legacy') keep the older job-card view.
 */
export default function WorkOrderDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const { data: board, isLoading, isError, error } = useQuery<WorkOrderBoard>({
    queryKey: ['wo-board', id],
    queryFn: () => productionApi.getBoard(id),
    enabled: !!id,
    refetchInterval: 15_000,
  })

  if (isLoading) return <MachineLoader label="Loading batch..." />
  if (isError || !board) {
    return (
      <div className="space-y-4">
        <PageHeader title="Batch" breadcrumbs={[{ label: 'Production' }, { label: 'Batches', href: '/production/work-orders' }]} />
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">Could not load the batch: {errMsg(error)}</div>
      </div>
    )
  }
  if (board.mode === 'legacy') return <LegacyWorkOrder id={id} />
  return <Board board={board} />
}

const ACTION_UI: Record<WoActionKey, { label: (fg: number) => string; icon: typeof Play; danger?: boolean }> = {
  release: { label: () => 'Release', icon: Play },
  resume: { label: () => 'Resume', icon: Play },
  reports: { label: () => 'Quality reports', icon: FileDown },
  finishedGoods: { label: (fg) => `Move to finished goods (${fg})`, icon: PackageCheck },
  return: { label: () => 'Send to customer as it is', icon: Undo2 },
  hold: { label: () => 'Hold', icon: Pause },
  cancel: { label: () => 'Cancel batch', icon: X, danger: true },
}

/** One primary button for the batch's state; the other actions sit in the "More" menu. */
function WoActions({ plan, fgAvailable, run }: { plan: WoActionPlan; fgAvailable: number; run: (k: WoActionKey) => void }) {
  const P = plan.primary ? ACTION_UI[plan.primary] : null
  return (
    <>
      {plan.primary && P && <Button onClick={() => run(plan.primary!)}><P.icon className="mr-2 h-4 w-4" />{P.label(fgAvailable)}</Button>}
      {plan.more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline"><MoreHorizontal className="mr-2 h-4 w-4" />More</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {plan.more.map((k) => { const u = ACTION_UI[k]; return (
              <DropdownMenuItem key={k} onSelect={() => run(k)} className={cn('min-h-10 gap-2', u.danger && 'text-red-600 focus:text-red-700')}><u.icon className="h-4 w-4" />{u.label(fgAvailable)}</DropdownMenuItem>
            ) })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}

function Stat({ label, value, cls }: { label: string; value: React.ReactNode; cls?: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-muted/30 px-3 py-2">
      <p className="truncate text-xs text-muted-foreground" title={label}>{label}</p>
      <p className={cn('text-2xl font-bold tabular-nums', cls)}>{value}</p>
    </div>
  )
}

function Board({ board }: { board: WorkOrderBoard }) {
  const refresh = useRefreshProduction()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'operations'
  const [confirm, setConfirm] = useState<'release' | 'hold' | 'resume' | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [fgOpen, setFgOpen] = useState(false)
  const [returnOpen, setReturnOpen] = useState(false)
  const [sheetsOpen, setSheetsOpen] = useState(false)

  const wo = board.wo
  const qty = toNum(wo.qty)
  const ok = toNum(wo.qtyCompleted)
  const rejected = toNum(wo.qtyRejected)
  const overdue = isWoOverdue(wo.dueDate, wo.status)
  const fg = board.finishedGoods
  const taskCount = board.operations.reduce((s, o) => s + o.tasks.filter((t) => t.status !== 'CANCELLED').length, 0)

  const act = useMutation({
    mutationFn: (kind: 'release' | 'hold' | 'resume') =>
      kind === 'release' ? productionApi.releaseWorkOrder(wo.id) : kind === 'hold' ? productionApi.holdWorkOrder(wo.id) : productionApi.resumeWorkOrder(wo.id),
    onSuccess: (_r, kind) => {
      toast({
        title: kind === 'release' ? `${wo.woNo} released` : kind === 'hold' ? `${wo.woNo} is on hold` : `${wo.woNo} resumed`,
        description: kind === 'release' ? 'One task per operation was created with all pieces. Assign machines or split tasks below.' : undefined,
      })
      refresh()
      setConfirm(null)
    },
    onError: (e) => toast({ title: 'Action failed', description: errMsg(e), variant: 'destructive' }),
  })


  return (
    <div className="space-y-6">
      <PageHeader
        title={wo.woNo}
        description={[wo.item.name, itemRefsText(wo.item)].filter(Boolean).join(' — ')}
        breadcrumbs={[{ label: 'Production' }, { label: 'Batches', href: '/production/work-orders' },
          ...(wo.item?.id ? [{ label: wo.item.code ?? wo.item.name ?? 'Item', href: `/production/work-orders/item/${wo.item.id}` }] : []), { label: wo.woNo }]}
        // Back to the item's batches (where it was opened from), else the list
        backHref={wo.item?.id ? `/production/work-orders/item/${wo.item.id}` : '/production/work-orders'}
        actions={<WoActions plan={planWoActions({ status: wo.status, canEdit, fgAvailable: fg?.available ?? 0 })} fgAvailable={fg?.available ?? 0}
          run={(k) => { if (k === 'release' || k === 'hold' || k === 'resume') setConfirm(k); else if (k === 'cancel') setCancelOpen(true); else if (k === 'finishedGoods') setFgOpen(true); else if (k === 'return') setReturnOpen(true); else setSheetsOpen(true) }} />}
      />

      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <WoStatusBadge status={wo.status} className="px-3 py-1 text-sm" />
            <PriorityBadge priority={wo.priority} className="px-3 py-1 text-sm" />
            <span className="text-sm text-muted-foreground">Item</span>
            <Link to={`/master/items/${wo.item.id}`} className="text-sm font-medium text-primary hover:underline">{wo.item.name ?? 'Item'}</Link>
            <ItemRefs item={wo.item} />
            {wo.salesOrder && (<>
              <span className="text-sm text-muted-foreground">· SO</span>
              <Link to={`/sales/orders/${wo.salesOrder.id}`} className="text-sm font-medium text-primary hover:underline">{wo.salesOrder.soNo ?? 'Sales Order'}</Link>
            </>)}
            <span className="text-sm text-muted-foreground">· {wo.customer?.name ?? 'Stock (no customer)'}</span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Stat label="Quantity" value={qty} />
            <Stat label="OK pieces" value={ok} cls="text-green-700" />
            <Stat label="Rejected" value={rejected} cls={rejected ? 'text-red-600' : 'text-muted-foreground'} />
            <Stat label="Open pieces" value={board.pieces.open} cls="text-blue-700" />
            {board.pieces.returned > 0 && <Stat label="Returned part-way" value={board.pieces.returned} cls="text-violet-700" />}
            <div className="min-w-0 rounded-lg border bg-muted/30 px-3 py-2">
              <p className="text-xs text-muted-foreground">Due date</p>
              <p className={cn('flex items-center gap-1 text-lg font-semibold', overdue && 'text-red-600')}>
                <CalendarClock className="h-4 w-4" />{wo.dueDate ? formatDate(wo.dueDate) : '—'}
              </p>
              {overdue && <p className="flex items-center gap-1 text-xs font-medium text-red-600"><AlertTriangle className="h-3 w-3" />Overdue</p>}
              {wo.startDate && <p className="text-xs text-muted-foreground">Start {formatDate(wo.startDate)}</p>}
            </div>
            <div className="min-w-0 rounded-lg border bg-muted/30 px-3 py-2">
              <p className="text-xs text-muted-foreground">Finished goods</p>
              <p className="text-lg font-semibold tabular-nums">{fg ? fg.moved : '—'}</p>
              {fg && fg.available > 0 && <p className="text-xs text-green-700">{fg.available} ready to move</p>}
            </div>
          </div>

          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span className="font-medium">{wo.progressPct}% done</span>
              <span className="text-muted-foreground">{ok} OK · {rejected} rejected · {qty} pcs</span>
            </div>
            <QtyBar ok={ok} rejected={rejected} total={qty} className="h-3" />
          </div>

          {board.lots.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Batch no.: <b className="font-mono text-foreground">{board.lots.map((l) => `${l.lotNo} (${l.qty} pcs)`).join(' · ')}</b>
            </p>
          )}
          {wo.notes && <p className="whitespace-pre-line rounded-md bg-muted/50 p-2 text-xs">{wo.notes}</p>}
          <ReturnChallansList woId={wo.id} />
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => setParams((p) => { p.set('tab', v); return p }, { replace: true })}>
        <TabsList className="h-auto min-h-11 flex-wrap justify-start">
          <TabsTrigger value="operations" className="gap-1.5 px-4"><Layers className="h-4 w-4" />Operations{taskCount ? ` (${taskCount} tasks)` : ''}</TabsTrigger>
          <TabsTrigger value="pieces" className="gap-1.5 px-4"><Grid3x3 className="h-4 w-4" />Pieces{board.pieces.total ? ` (${board.pieces.total})` : ''}</TabsTrigger>
          <TabsTrigger value="issued" className="gap-1.5 px-4"><Layers className="h-4 w-4" />Issued vs made</TabsTrigger>
          <TabsTrigger value="time" className="gap-1.5 px-4"><Timer className="h-4 w-4" />Time &amp; cost</TabsTrigger>
        </TabsList>
        <TabsContent value="operations" className="mt-4">
          <OperationsBoard woId={wo.id} operations={board.operations} woStatus={wo.status} canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="pieces" className="mt-4">
          {wo.status === 'PLANNED' && !board.pieces.total
            ? <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Release the batch to create its pieces (serial numbers).</div>
            : <PiecesMatrix woId={wo.id} />}
        </TabsContent>
        <TabsContent value="issued" className="mt-4">
          <WorkOrderIssuedPanel woId={wo.id} woStatus={wo.status} itemId={wo.item?.id} />
        </TabsContent>
        <TabsContent value="time" className="mt-4 space-y-6">
          <WorkOrderLotsAnalysis woId={wo.id} woQty={qty} woStatus={wo.status} />
        </TabsContent>
      </Tabs>

      <InspectionSheetDialog woId={wo.id} open={sheetsOpen} onClose={() => setSheetsOpen(false)} />
      <ConfirmDialog
        open={confirm === 'release'}
        onOpenChange={(o) => { if (!o) setConfirm(null) }}
        title={`Release ${wo.woNo}?`}
        description={`This creates the operations from the item's routing, one lot with all ${qty} pieces (serial numbers) and one task per operation. You can then assign machines, split tasks and plan the machine queues.`}
        onConfirm={() => act.mutate('release')}
        isLoading={act.isPending}
        confirmLabel="Release"
        variant="default"
      />
      <ConfirmDialog
        open={confirm === 'hold'}
        onOpenChange={(o) => { if (!o) setConfirm(null) }}
        title={`Put ${wo.woNo} on hold?`}
        description="Operators cannot start or record pieces on its tasks until you resume it."
        onConfirm={() => act.mutate('hold')}
        isLoading={act.isPending}
        confirmLabel="Hold"
        variant="default"
      />
      <ConfirmDialog
        open={confirm === 'resume'}
        onOpenChange={(o) => { if (!o) setConfirm(null) }}
        title={`Resume ${wo.woNo}?`}
        description="Its tasks become available on the shop floor again."
        onConfirm={() => act.mutate('resume')}
        isLoading={act.isPending}
        confirmLabel="Resume"
        variant="default"
      />
      <CancelWorkOrderDialog open={cancelOpen} woId={wo.id} woNo={wo.woNo} onClose={() => setCancelOpen(false)} />
      <ReturnToCustomerDialog open={returnOpen} woId={wo.id} woNo={wo.woNo} onClose={() => setReturnOpen(false)} />
      {fg && <FinishedGoodsDialog open={fgOpen} woId={wo.id} woNo={wo.woNo} available={fg.available} moved={fg.moved} onClose={() => setFgOpen(false)} />}
    </div>
  )
}

/** Batches released before tasks existed: job cards (older screens) */
function LegacyWorkOrder({ id }: { id: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmCancel, setConfirmCancel] = useState(false)

  const { data: wo , error: tableReadError0, refetch: retryReadTable0 } = useQuery({ queryKey: ['work-order', id], queryFn: () => productionApi.getWorkOrder(id) })

  const cancelMutation = useMutation({
    mutationFn: () => productionApi.cancelWorkOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work-order', id] })
      qc.invalidateQueries({ queryKey: ['wo-board', id] })
      toast({ title: 'Batch cancelled' })
      setConfirmCancel(false)
    },
    onError: (e) => toast({ title: 'Could not cancel the batch', description: errMsg(e), variant: 'destructive' }),
  })

  // Completed qty and progress are derived from job cards by the API
  const progress = Number(wo?.progressPct ?? 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title={`WO: ${wo?.woNo || ''}`}
        description={wo?.item?.name}
        breadcrumbs={[{ label: 'Production' }, { label: 'Batches', href: '/production/work-orders' },
          ...(wo?.item?.id ? [{ label: wo.item.code ?? wo.item.name ?? 'Item', href: `/production/work-orders/item/${wo.item.id}` }] : []), { label: wo?.woNo || '' }]}
        backHref={wo?.item?.id ? `/production/work-orders/item/${wo.item.id}` : '/production/work-orders'}
        actions={
          ['PLANNED', 'RELEASED'].includes(wo?.status || '') ? (
            <Button variant="destructive" onClick={() => setConfirmCancel(true)}><X className="mr-2 h-4 w-4" />Cancel</Button>
          ) : undefined
        }
      />

      <p className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">
        This batch was released before tasks existed — it is run on its job cards.
      </p>

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Batch Details</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Item</span><span className="font-medium">{wo?.item?.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Planned Qty</span><span>{wo?.qty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Completed</span><span className="text-green-600">{wo?.qtyCompleted}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Rejected</span><span className="text-red-600">{wo?.qtyRejected}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Priority</span><StatusBadge status={wo?.priority || ''} /></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={wo?.status || ''} /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Start Date</span><span>{formatDate(wo?.startDate)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Due Date</span><span>{formatDate(wo?.dueDate)}</span></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Progress</CardTitle></CardHeader>
          <CardContent>
            <div className="mb-4 text-center">
              <span className="text-4xl font-bold">{progress}%</span>
            </div>
            <Progress value={progress} className="h-4" />
            <p className="mt-2 text-center text-sm text-muted-foreground">{Number(wo?.qtyCompleted ?? 0)} / {Number(wo?.qty ?? 0)} pcs</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Job Cards</CardTitle></CardHeader>
        <CardContent>
          <DataTable<NonNullable<NonNullable<typeof wo>['jobCards']>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} onRowClick={(jc) => { ; navigate(`/production/job-cards/${jc.id}`) }} tableId="pages-production-work-order-detail-detail-1" data={(wo?.jobCards || []) ?? []} columns={[
              {
                  id: 'jcNo', header: "JC#", accessorFn: (jc) => jc?.jcNo, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2 font-mono">{jc.jcNo}</div>;
                  }
              },
              {
                  id: 'operation', header: "Operation", accessorFn: (jc) => jc?.operation?.name, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2">{jc.operation?.name}</div>;
                  }
              },
              {
                  id: 'sequence', header: "Seq", accessorFn: (jc) => jc?.sequence, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2">{jc.sequence}</div>;
                  }
              },
              {
                  id: 'machine', header: "Machine", accessorFn: (jc) => jc?.machine?.name, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2">{jc.machine?.name || '-'}</div>;
                  }
              },
              {
                  id: 'operator', header: "Operator", accessorFn: (jc) => jc?.operator?.name, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2">{jc.operator?.name || '-'}</div>;
                  }
              },
              {
                  id: 'goodQty', header: "Good", accessorFn: (jc) => jc?.goodQty, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2 text-right text-green-600">{jc.goodQty}</div>;
                  }, meta: { filterType: 'number' }
              },
              {
                  id: 'rejectQty', header: "Reject", accessorFn: (jc) => jc?.rejectQty, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2 text-right text-red-600">{jc.rejectQty}</div>;
                  }, meta: { filterType: 'number' }
              },
              {
                  id: 'status', header: "Status", accessorFn: (jc) => jc?.status, cell: ({ row }) => {
                      const jc = row.original;
                      return <div className="py-2"><StatusBadge status={jc.status}/></div>;
                  }
              }
          ]} />
        </CardContent>
      </Card>

      {/* Lots (pieces numbered 1…n) and actual time vs plan */}
      {wo && <WorkOrderLotsAnalysis woId={id} woQty={Number(wo.qty ?? 0)} woStatus={wo.status} />}

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel Batch"
        description="Are you sure you want to cancel this batch?"
        onConfirm={() => cancelMutation.mutate()}
        isLoading={cancelMutation.isPending}
        confirmLabel="Cancel WO"
      />
    </div>
  )
}
