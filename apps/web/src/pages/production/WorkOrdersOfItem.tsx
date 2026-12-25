// Batches → an item (/production/work-orders/item/:itemId): every batch of that item, line by line —
// running first, then released / on hold / planned, then finished; newest first in each. A row opens the batch.
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Clock, Factory, PackageOpen, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { itemRefParts } from '@/components/shared/ItemRefs'
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { WoStatus } from '@/types/production'
import { errMsg, toNum, useRefreshProduction } from '@/components/production/board/boardUi'
import { PlanMachinesDialog } from '@/components/production/board/PlanMachinesDialog'
import { ItemWorkOrdersTable, type WORow } from '@/components/production/ItemWorkOrdersTable'
import { MiniStat } from '@/components/shared/MiniStat'

type Chip = WoStatus | 'ALL'
const CHIPS: { value: Chip; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'RELEASED', label: 'Released' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'PLANNED', label: 'Planned' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
]
const OPEN: WoStatus[] = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD']

export default function WorkOrdersOfItem() {
  const { itemId = '' } = useParams<{ itemId: string }>()
  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const canEdit = usePermissions().can('production.edit')
  const [status, setStatus] = useState<Chip>('ALL')
  const [releasing, setReleasing] = useState<WORow | null>(null)
  const [planning, setPlanning] = useState<WORow | null>(null)
  const del = usePermanentDelete<WORow>('work-orders', { document: true })

  // All of the item's batches (the counts above come from them); the chip only narrows the table
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['work-orders', 'of-item', itemId],
    queryFn: () => productionApi.getWorkOrders({ itemId, pageSize: 500 }),
    refetchInterval: 30_000,
    enabled: !!itemId,
  })
  const all: WORow[] = data?.items ?? []
  const shown = status === 'ALL' ? all : all.filter((w) => w.status === status)
  const item = all[0]?.item

  const releaseMutation = useMutation({
    mutationFn: (id: string) => productionApi.releaseWorkOrder(id),
    onSuccess: (r) => {
      refresh()
      toast({ title: `${r?.workOrder?.woNo ?? 'Batch'} released`, description: `${r?.tasks?.length ?? 0} tasks created (one per operation, all ${r?.lot?.qty ?? ''} pcs in lot ${r?.lot?.lotNo ?? ''}).` })
      setReleasing(null)
    },
    onError: (e) => toast({ title: 'Could not release the batch', description: errMsg(e), variant: 'destructive' }),
  })

  const count = (pred: (w: WORow) => boolean) => all.filter(pred).length
  const openWos = all.filter((w) => OPEN.includes(w.status))
  const openQty = openWos.reduce((s, w) => s + toNum(w.qty), 0)
  const openOk = openWos.reduce((s, w) => s + toNum(w.qtyCompleted), 0)

  return (
    <div className="space-y-4">
      <PageHeader
        title={item?.name ?? 'Batches of the item'}
        description={item ? itemRefParts(item).map(([l, v]) => `${l} ${v}`).join(' · ') : undefined}
        breadcrumbs={[{ label: 'Production' }, { label: 'Batches', href: '/production/work-orders' }, { label: item?.code ?? 'Item' }]}
        backHref="/production/work-orders"
        actions={canEdit ? (
          // New WO: the work order as before. New batch: this item, made from one of its stock lots
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => navigate(`/production/work-orders/new?mode=stock&itemId=${itemId}`)}><PackageOpen className="mr-2 h-4 w-4" />New batch</Button>
            <Button onClick={() => navigate('/production/work-orders/new')}><Plus className="mr-2 h-4 w-4" />New WO</Button>
          </div>
        ) : undefined}
      />

      {isLoading ? <MachineLoader label="Loading batches…" /> : error ? (
        <div className="rounded-lg border border-destructive/40 p-6 text-center text-sm">
          <p className="text-destructive">Could not load the batches of this item.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { void refetch() }}>Try again</Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <MiniStat label="In progress" value={count((w) => w.status === 'IN_PROGRESS')} icon={Clock} tone="green" />
            <MiniStat label="Open" value={openWos.length} icon={Factory} tone="blue" />
            <MiniStat label="Overdue" value={count((w) => !!w.isOverdue && OPEN.includes(w.status))} icon={AlertTriangle} tone="red" />
            <MiniStat label="Completed" value={count((w) => w.status === 'COMPLETED')} icon={CheckCircle2} tone="amber" />
          </div>
          {openQty > 0 && (
            <p className="text-sm">Open batches: <b className="tabular-nums text-emerald-700">{openOk}</b> <span className="text-muted-foreground">of</span> <b className="tabular-nums">{openQty}</b> <span className="text-muted-foreground">pcs OK so far</span></p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {CHIPS.map((c) => {
              const n = c.value === 'ALL' ? all.length : count((w) => w.status === c.value)
              if (c.value !== 'ALL' && !n) return null
              return (
                <button key={c.value} type="button" onClick={() => setStatus(c.value)}
                  className={cn('rounded-full border px-3 py-1 text-sm font-medium transition-colors',
                    status === c.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
                  {c.label} <span className="tabular-nums opacity-70">{n}</span>
                </button>
              )
            })}
            <div className="ml-auto">{del.button}</div>
          </div>

          {shown.length === 0 ? (
            <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No batch of this item {status === 'ALL' ? 'yet' : 'in this status'}.</p>
          ) : (
            <ItemWorkOrdersTable wos={shown} canEdit={canEdit}
              selectable={!!del.button} isSelected={(id) => del.selection.isSelected(id)} toggle={(w) => del.selection.toggle(w)}
              onOpen={(w) => navigate(`/production/work-orders/${w.id}`)} onRelease={setReleasing} onPlan={setPlanning} />
          )}
        </>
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
