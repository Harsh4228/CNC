import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Plus, Eye, Play, AlertTriangle, MoreHorizontal, Factory, Clipboard, Clock, Search, ChevronLeft, ChevronRight, CalendarDays, Building2, Cpu } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate, cn } from '@/lib/utils'
import type { WoStatus } from '@/types/production'
import { PriorityBadge, QtyBar, WoStatusBadge, errMsg, toNum, useRefreshProduction } from '@/components/production/board/boardUi'
import { PlanMachinesDialog } from '@/components/production/board/PlanMachinesDialog'

interface WORow {
  id: string
  woNo: string
  /** Production lot number (the planner's, or the generated one after release) */
  lotNo?: string | null
  qty: string
  qtyCompleted: string
  qtyRejected: string
  dueDate: string | null
  priority: string
  status: WoStatus
  item?: { name: string; code: string } | null
  progressPct?: number
  isOverdue?: boolean
  customer?: { name: string } | null
  salesOrder?: { soNo: string } | null
}

type Chip = WoStatus | 'ALL'
const CHIPS: { value: Chip; label: string }[] = [
  { value: 'PLANNED', label: 'Planned' },
  { value: 'RELEASED', label: 'Released' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'ALL', label: 'All' },
]

export default function WorkOrders() {
  const tableQuery = useTableQuery('pages-production-work-orders')


  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [status, setStatus] = useState<Chip>('ALL')
  const [releasing, setReleasing] = useState<WORow | null>(null)
  const [planning, setPlanning] = useState<WORow | null>(null)
  const del = usePermanentDelete<WORow>('work-orders', { document: true })

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['work-orders', status, ...tableQuery.queryKey],
    queryFn: () => productionApi.getWorkOrders({ status: status === 'ALL' ? undefined : status, ...tableQuery.params }),
    refetchInterval: 30_000,
  })

  const releaseMutation = useMutation({
    mutationFn: (id: string) => productionApi.releaseWorkOrder(id),
    onSuccess: (r) => {
      refresh()
      toast({ title: `${r?.workOrder?.woNo ?? 'Work order'} released`, description: `${r?.tasks?.length ?? 0} tasks created (one per operation, all ${r?.lot?.qty ?? ''} pcs in lot ${r?.lot?.lotNo ?? ''}).` })
      setReleasing(null)
    },
    onError: (e) => toast({ title: 'Could not release the work order', description: errMsg(e), variant: 'destructive' }),
  })

  const allWOs: WORow[] = data?.items || []
  // KPI counts cover every matching WO and are computed by the API
  const openWOs: number = data?.summary?.open ?? 0
  const inProgressWOs: number = data?.summary?.inProgress ?? 0
  const dueThisWeek: number = data?.summary?.dueThisWeek ?? 0
  const overdueWOs: number = data?.summary?.overdue ?? 0

  // Search typed here reaches the server after a short pause; a new search starts again at page 1
  const query = tableQuery.tableProps.serverQuery
  const [search, setSearch] = useState(query.search)
  useEffect(() => {
    if (search === query.search) return
    const t = setTimeout(() => tableQuery.tableProps.onQueryChange({ ...query, search, page: 1 }), 300)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  const page = data?.page ?? 1
  const pageSize = data?.pageSize ?? query.pageSize
  const total: number = data?.total ?? 0
  const totalPages: number = data?.totalPages ?? Math.max(1, Math.ceil(total / (pageSize || 20)))
  const goTo = (p: number) => tableQuery.tableProps.onQueryChange({ ...query, page: p })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Work Orders"
        description="Plan and follow production: open a work order to see its operations, tasks and pieces"
        breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders' }]}
        actions={canEdit ? <Button onClick={() => navigate('/production/work-orders/new')}><Plus className="mr-2 h-4 w-4" />New WO</Button> : undefined}
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KPICard title="Total Open" value={openWOs} icon={Factory} color="blue" />
        <KPICard title="In Progress" value={inProgressWOs} icon={Clock} color="green" />
        <KPICard title="Due This Week" value={dueThisWeek} icon={Clipboard} color="yellow" />
        <KPICard title="Overdue" value={overdueWOs} icon={AlertTriangle} color="red" />
      </div>

      <div className="flex flex-wrap gap-2">
        {CHIPS.map((c) => (
          <button key={c.value} type="button" onClick={() => { setStatus(c.value); tableQuery.resetPage() }}
            className={cn('rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
              status === c.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
            {c.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search WO no., item code or name…" className="pl-9" aria-label="Search work orders" />
        </div>
        {del.button}
      </div>

      {isLoading && !data ? (
        <MachineLoader label="Loading work orders..." />
      ) : tableError0 ? (
        <div className="rounded-lg border border-destructive/40 p-6 text-center text-sm">
          <p className="text-destructive">Could not load the work orders.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { void retryTable0() }}>Try again</Button>
        </div>
      ) : allWOs.length === 0 ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {status === 'ALL' && !query.search ? 'No work orders yet. Click "New WO" to plan one.' : 'No work order matches.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {allWOs.map((wo) => {
            const card = (
              <WorkOrderCard
                key={wo.id}
                wo={wo}
                onOpen={() => navigate(`/production/work-orders/${wo.id}`)}
                onRelease={canEdit && wo.status === 'PLANNED' ? () => setReleasing(wo) : undefined}
                onPlan={canEdit && ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'].includes(wo.status) ? () => setPlanning(wo) : undefined}
              />
            )
            return del.button ? (
              <div key={wo.id} className="flex items-start gap-2">
                <input type="checkbox" className="mt-4 h-4 w-4 shrink-0" aria-label={`Select ${wo.woNo}`}
                  checked={del.selection.isSelected(wo.id)} onChange={() => del.selection.toggle(wo)} />
                <div className="min-w-0 flex-1">{card}</div>
              </div>
            ) : card
          })}
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => goTo(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
            <span className="tabular-nums">Page {page} of {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => goTo(page + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
          </div>
        </div>
      )}

      {del.dialog}
      <PlanMachinesDialog woId={planning?.id ?? null} open={!!planning} onClose={() => setPlanning(null)} />

      <ConfirmDialog
        open={!!releasing}
        onOpenChange={(o) => { if (!o) setReleasing(null) }}
        title={`Release ${releasing?.woNo ?? ''}?`}
        description={`This creates the operations from the item's routing, one lot with all ${toNum(releasing?.qty)} pieces (serial numbers) and one task per operation. The tasks then appear in the machine queues for planning.`}
        onConfirm={() => releasing && releaseMutation.mutate(releasing.id)}
        isLoading={releaseMutation.isPending}
        confirmLabel="Release"
        variant="default"
      />
    </div>
  )
}

/** One work order as a card: what, for whom, how far, by when. The whole card opens the board. */
function WorkOrderCard({ wo, onOpen, onRelease, onPlan }: { wo: WORow; onOpen: () => void; onRelease?: () => void; onPlan?: () => void }) {
  const qty = toNum(wo.qty)
  const ok = toNum(wo.qtyCompleted)
  const rejected = toNum(wo.qtyRejected)
  const pct = wo.progressPct ?? 0
  const closed = wo.status === 'CANCELLED' || wo.status === 'COMPLETED'
  const overdue = !!wo.isOverdue && !closed
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}
      aria-label={`Open ${wo.woNo}`}
      className={cn(
        'flex cursor-pointer flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        overdue && 'border-l-4 border-l-red-500',
        wo.status === 'CANCELLED' && 'opacity-70',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-base font-bold">{wo.woNo}</p>
          <p className="text-xs text-muted-foreground">{wo.salesOrder?.soNo ?? 'For stock'}{wo.lotNo && <> · Lot <span className="font-mono font-semibold text-foreground">{wo.lotNo}</span></>}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <WoStatusBadge status={wo.status} />
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${wo.woNo}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={onOpen}><Eye className="mr-2 h-4 w-4" />Open board</DropdownMenuItem>
                {onRelease && <DropdownMenuItem onClick={onRelease}><Play className="mr-2 h-4 w-4" />Release…</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <div className="min-w-0">
        <p className="line-clamp-2 font-semibold leading-snug" title={wo.item?.name ?? undefined}>{wo.item?.name || '—'}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="font-mono">{wo.item?.code}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1"><Building2 className="h-3 w-3" />{wo.customer?.name ?? 'Stock'}</span>
        </p>
      </div>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-sm">
          <span>
            <b className="tabular-nums text-green-700">{ok}</b>
            <span className="text-muted-foreground"> of {qty} pcs OK</span>
            {rejected > 0 && <span className="ml-2 font-semibold text-red-600">{rejected} rejected</span>}
          </span>
          <span className="font-semibold tabular-nums">{pct}%</span>
        </div>
        <QtyBar ok={ok} rejected={rejected} total={qty} />
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3 text-sm">
        <span className={cn('inline-flex items-center gap-1.5', overdue ? 'font-semibold text-red-600' : 'text-muted-foreground')}>
          <CalendarDays className="h-4 w-4" />
          {wo.dueDate ? formatDate(wo.dueDate) : 'No due date'}
          {overdue && <span className="inline-flex items-center gap-0.5 text-xs"><AlertTriangle className="h-3 w-3" />Overdue</span>}
        </span>
        <div className="flex items-center gap-2">
          <PriorityBadge priority={wo.priority} />
          {onPlan && (
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
              onClick={(e) => { e.stopPropagation(); onPlan() }} onKeyDown={(e) => e.stopPropagation()}>
              <Cpu className="mr-1 h-3.5 w-3.5" />Plan machines
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
