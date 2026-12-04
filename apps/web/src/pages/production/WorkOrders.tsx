// Work Orders: a small strip of counts, then the ITEMS that have work orders (running first). Open an item to see its
// work orders line by line — running first, then released / on hold / planned, then finished; newest first in each.
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { ItemRefs } from '@/components/shared/ItemRefs'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Plus, Play, AlertTriangle, Search, ChevronLeft, ChevronRight, ChevronDown, CalendarDays, Cpu, type LucideIcon, Factory, Clock, Clipboard } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

interface ItemGroup {
  itemId: string; name: string; code: string; customerPartNo: string | null; drawingNo: string | null; drawingRev: string | null
  total: number; running: number; open: number; completed: number; overdue: number
  openQty: string; openDone: string; nextDue: string | null; lastAt: string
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

const STAT_TONE = {
  blue: 'border-l-blue-500 text-blue-700 dark:text-blue-300',
  green: 'border-l-emerald-500 text-emerald-700 dark:text-emerald-300',
  amber: 'border-l-amber-500 text-amber-700 dark:text-amber-300',
  red: 'border-l-red-500 text-red-700 dark:text-red-300',
}
/** A small count: label and number on one line */
function MiniStat({ label, value, icon: Icon, tone }: { label: string; value: number; icon: LucideIcon; tone: keyof typeof STAT_TONE }) {
  return (
    <div className={cn('flex items-center justify-between gap-2 rounded-lg border border-l-4 bg-card px-3 py-2', STAT_TONE[tone])}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="h-3.5 w-3.5" />{label}</span>
      <span className="text-lg font-bold tabular-nums">{value}</span>
    </div>
  )
}

export default function WorkOrders() {
  const tableQuery = useTableQuery('pages-production-work-orders')
  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [status, setStatus] = useState<Chip>('ALL')
  const [releasing, setReleasing] = useState<WORow | null>(null)
  const [planning, setPlanning] = useState<WORow | null>(null)
  const [openItem, setOpenItem] = useState<string | null>(null)
  const del = usePermanentDelete<WORow>('work-orders', { document: true })

  // Search typed here reaches the server after a short pause; a new search starts again at page 1
  const query = tableQuery.tableProps.serverQuery
  const [search, setSearch] = useState(query.search)
  useEffect(() => {
    if (search === query.search) return
    const t = setTimeout(() => tableQuery.tableProps.onQueryChange({ ...query, search, page: 1 }), 300)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  const filters = { status: status === 'ALL' ? undefined : status, search: query.search || undefined }

  // Counts over every matching work order (the list call's summary)
  const summary = useQuery({
    queryKey: ['work-orders', 'summary', filters],
    queryFn: () => productionApi.getWorkOrders({ ...filters, pageSize: 1 }),
    refetchInterval: 30_000,
  })
  const groups = useQuery({
    queryKey: ['work-orders', 'by-item', filters, query.page, query.pageSize],
    queryFn: () => productionApi.getWorkOrdersByItem({ ...filters, page: query.page, pageSize: query.pageSize }),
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

  const s = summary.data?.summary ?? {}
  const rows: ItemGroup[] = groups.data?.items ?? []
  const page = groups.data?.page ?? 1
  const pageSize = groups.data?.pageSize ?? query.pageSize
  const total: number = groups.data?.total ?? 0
  const totalPages: number = groups.data?.totalPages ?? 1
  const goTo = (p: number) => tableQuery.tableProps.onQueryChange({ ...query, page: p })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Work Orders"
        description="Items with work orders — open an item to see its work orders, running first"
        breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders' }]}
        actions={canEdit ? <Button onClick={() => navigate('/production/work-orders/new')}><Plus className="mr-2 h-4 w-4" />New WO</Button> : undefined}
      />

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <MiniStat label="Open" value={s.open ?? 0} icon={Factory} tone="blue" />
        <MiniStat label="In progress" value={s.inProgress ?? 0} icon={Clock} tone="green" />
        <MiniStat label="Due this week" value={s.dueThisWeek ?? 0} icon={Clipboard} tone="amber" />
        <MiniStat label="Overdue" value={s.overdue ?? 0} icon={AlertTriangle} tone="red" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {CHIPS.map((c) => (
          <button key={c.value} type="button" onClick={() => { setStatus(c.value); tableQuery.resetPage() }}
            className={cn('rounded-full border px-3 py-1 text-sm font-medium transition-colors',
              status === c.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
            {c.label}
          </button>
        ))}
        <div className="relative ml-auto w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search WO no., lot, part code, customer part code or name…" className="pl-9" aria-label="Search work orders" />
        </div>
        {del.button}
      </div>

      {groups.isLoading && !groups.data ? (
        <MachineLoader label="Loading work orders..." />
      ) : groups.error ? (
        <div className="rounded-lg border border-destructive/40 p-6 text-center text-sm">
          <p className="text-destructive">Could not load the work orders.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { void groups.refetch() }}>Try again</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {status === 'ALL' && !query.search ? 'No work orders yet. Click "New WO" to plan one.' : 'No work order matches.'}
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {rows.map((g) => {
            const isOpen = openItem === g.itemId
            const openQty = toNum(g.openQty)
            const openDone = toNum(g.openDone)
            return (
              <div key={g.itemId}>
                <button type="button" onClick={() => setOpenItem(isOpen ? null : g.itemId)} aria-expanded={isOpen}
                  className={cn('flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-muted/50', isOpen && 'bg-muted/40')}>
                  <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', !isOpen && '-rotate-90')} />
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="truncate font-semibold" title={g.name}>{g.name}</p>
                    <ItemRefs item={g} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {g.running > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{g.running} running</span>}
                    {g.open - g.running > 0 && <span className="rounded-full bg-blue-100 px-2 py-0.5 font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-200">{g.open - g.running} open</span>}
                    {g.overdue > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">{g.overdue} overdue</span>}
                    <span className="rounded-full border px-2 py-0.5 text-muted-foreground">{g.total} WO{g.total === 1 ? '' : 's'}</span>
                  </div>
                  <div className="w-40 text-xs">
                    {openQty > 0 ? (
                      <>
                        <p><b className="tabular-nums text-emerald-700">{openDone}</b> <span className="text-muted-foreground">of {openQty} pcs OK</span></p>
                        <QtyBar ok={openDone} total={openQty} className="mt-1" />
                      </>
                    ) : <p className="text-muted-foreground">Nothing open</p>}
                  </div>
                  <div className="w-28 text-xs text-muted-foreground">
                    <CalendarDays className="mr-1 inline h-3.5 w-3.5" />{g.nextDue ? formatDate(g.nextDue) : 'No due date'}
                  </div>
                </button>
                {isOpen && (
                  <ItemWorkOrders itemId={g.itemId} status={filters.status} canEdit={canEdit}
                    selectable={!!del.button} isSelected={(id) => del.selection.isSelected(id)} toggle={(w) => del.selection.toggle(w)}
                    onOpen={(w) => navigate(`/production/work-orders/${w.id}`)} onRelease={setReleasing} onPlan={setPlanning} />
                )}
              </div>
            )
          })}
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">Items {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</p>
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

/** One item's work orders, line by line: running first, then open, then finished; newest first in each (API order) */
function ItemWorkOrders({ itemId, status, canEdit, selectable, isSelected, toggle, onOpen, onRelease, onPlan }: {
  itemId: string; status?: WoStatus; canEdit: boolean
  selectable: boolean; isSelected: (id: string) => boolean; toggle: (w: WORow) => void
  onOpen: (w: WORow) => void; onRelease: (w: WORow) => void; onPlan: (w: WORow) => void
}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['work-orders', 'of-item', itemId, status],
    queryFn: () => productionApi.getWorkOrders({ itemId, status, pageSize: 200 }),
    refetchInterval: 30_000,
  })
  const wos: WORow[] = data?.items ?? []
  if (isLoading) return <div className="px-4 py-3"><MachineLoader label="Loading…" size="sm" /></div>
  if (error) return <p className="px-4 py-3 text-sm text-destructive">Could not load the work orders of this item.</p>
  return (
    <div className="overflow-x-auto border-t bg-muted/20">
      <table className="w-full min-w-[820px] text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            {selectable && <th className="w-8 px-3 py-2" />}
            <th className="px-3 py-2">Work order</th><th className="px-3 py-2">For</th><th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Pieces</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Priority</th><th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {wos.map((w) => {
            const qty = toNum(w.qty)
            const ok = toNum(w.qtyCompleted)
            const rej = toNum(w.qtyRejected)
            const closed = w.status === 'CANCELLED' || w.status === 'COMPLETED'
            const overdue = !!w.isOverdue && !closed
            return (
              <tr key={w.id} onClick={() => onOpen(w)} className={cn('cursor-pointer hover:bg-background', w.status === 'IN_PROGRESS' && 'bg-emerald-50/60 dark:bg-emerald-950/20', closed && 'text-muted-foreground')}>
                {selectable && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" className="h-4 w-4" aria-label={`Select ${w.woNo}`} checked={isSelected(w.id)} onChange={() => toggle(w)} />
                  </td>
                )}
                <td className="px-3 py-2">
                  <p className="font-mono font-semibold">{w.woNo}</p>
                  {w.lotNo && <p className="font-mono text-xs text-muted-foreground">Lot {w.lotNo}</p>}
                </td>
                <td className="px-3 py-2 text-xs">{w.salesOrder?.soNo ?? 'Stock'}{w.customer?.name && <p className="text-muted-foreground">{w.customer.name}</p>}</td>
                <td className="px-3 py-2"><WoStatusBadge status={w.status} /></td>
                <td className="w-48 px-3 py-2">
                  <p className="text-xs"><b className="tabular-nums text-emerald-700">{ok}</b> of {qty} OK{rej > 0 && <span className="ml-1 font-semibold text-red-600">· {rej} rej</span>}<span className="float-right font-semibold tabular-nums">{w.progressPct ?? 0}%</span></p>
                  <QtyBar ok={ok} rejected={rej} total={qty} className="mt-1" />
                </td>
                <td className={cn('px-3 py-2 text-xs', overdue && 'font-semibold text-red-600')}>
                  {w.dueDate ? formatDate(w.dueDate) : '—'}{overdue && <p className="flex items-center gap-0.5"><AlertTriangle className="h-3 w-3" />Overdue</p>}
                </td>
                <td className="px-3 py-2"><PriorityBadge priority={w.priority} /></td>
                <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                  {canEdit && w.status === 'PLANNED' && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onRelease(w)}><Play className="mr-1 h-3.5 w-3.5" />Release</Button>}
                  {canEdit && ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'].includes(w.status) && (
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onPlan(w)}><Cpu className="mr-1 h-3.5 w-3.5" />Plan machines</Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
