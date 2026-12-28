// Batches: a small strip of counts, then the ITEMS that have batches (running first). Open an item to see its
// batches on its own page (WorkOrdersOfItem) — running first, then released / on hold / planned, then finished.
import { ItemRefs } from '@/components/shared/ItemRefs'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Plus, PackageOpen, AlertTriangle, Search, ChevronLeft, ChevronRight, CalendarDays, Factory, Clock, Clipboard } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate, cn } from '@/lib/utils'
import type { WoStatus } from '@/types/production'
import { QtyBar, toNum } from '@/components/production/board/boardUi'
import { MiniStat } from '@/components/shared/MiniStat'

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

export default function WorkOrders() {
  const tableQuery = useTableQuery('pages-production-work-orders')
  const navigate = useNavigate()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [status, setStatus] = useState<Chip>('ALL')

  // Search typed here reaches the server after a short pause; a new search starts again at page 1
  const query = tableQuery.tableProps.serverQuery
  const [search, setSearch] = useState(query.search)
  useEffect(() => {
    if (search === query.search) return
    const t = setTimeout(() => tableQuery.tableProps.onQueryChange({ ...query, search, page: 1 }), 300)
    return () => clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  const filters = { status: status === 'ALL' ? undefined : status, search: query.search || undefined }

  // Counts over every matching batch (the list call's summary)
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
        title="Batches"
        description="Items with batches — open an item to see its batches, running first"
        breadcrumbs={[{ label: 'Production' }, { label: 'Batches' }]}
        actions={canEdit ? (
          // Plan batch: planned first, material issued later. New batch: made from a stock lot (as Stores → Stock → Items → Make batch)
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => navigate('/production/work-orders/new?mode=stock')}><PackageOpen className="mr-2 h-4 w-4" />New batch</Button>
            <Button onClick={() => navigate('/production/work-orders/new')}><Plus className="mr-2 h-4 w-4" />Plan batch</Button>
          </div>
        ) : undefined}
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
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search batch no., lot, part code, customer part code or name…" className="pl-9" aria-label="Search batches" />
        </div>
      </div>

      {groups.isLoading && !groups.data ? (
        <MachineLoader label="Loading batches..." />
      ) : groups.error ? (
        <div className="rounded-lg border border-destructive/40 p-6 text-center text-sm">
          <p className="text-destructive">Could not load the batches.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { void groups.refetch() }}>Try again</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {status === 'ALL' && !query.search ? 'No batches yet. Press "Plan batch" to plan one, or "New batch" to make one from stock.' : 'No batch matches.'}
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {rows.map((g) => {
            const openQty = toNum(g.openQty)
            const openDone = toNum(g.openDone)
            return (
              <div key={g.itemId}>
                {/* Opens the item's own page with its batches */}
                <button type="button" onClick={() => navigate(`/production/work-orders/item/${g.itemId}`)}
                  className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-muted/50">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="truncate font-semibold" title={g.name}>{g.name}</p>
                    <ItemRefs item={g} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {g.running > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{g.running} running</span>}
                    {g.open - g.running > 0 && <span className="rounded-full bg-blue-100 px-2 py-0.5 font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-200">{g.open - g.running} open</span>}
                    {g.overdue > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">{g.overdue} overdue</span>}
                    <span className="rounded-full border px-2 py-0.5 text-muted-foreground">{g.total} batch{g.total === 1 ? '' : 'es'}</span>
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
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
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

    </div>
  )
}

