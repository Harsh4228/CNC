// Stores → Stock → an item (/stores/stock/item/:itemId): the item's totals big at the top, then every lot of it —
// received, available, owner, challan — with the batches (production lots of work orders) made from each lot.
import { Link, useParams } from 'react-router-dom'
import { Layers } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { itemRefParts } from '@/components/shared/ItemRefs'
import { storesApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ItemLotsTable } from './ItemStockTab'
import type { ItemStockLine } from './ItemStockByItem'

const TONES = {
  plain: 'border-border bg-muted/40',
  blue: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
  amber: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  green: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
  red: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100',
}
function Tile({ label, value, unit, tone, note }: { label: string; value: number; unit: string | null; tone: keyof typeof TONES; note?: string }) {
  return (
    <div className={cn('rounded-md border px-3 py-2', TONES[tone])}>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-2xl font-bold tabular-nums leading-tight">{(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} <span className="text-xs font-medium">{unit ?? ''}</span></p>
      {note && <p className="text-[11px] opacity-80">{note}</p>}
    </div>
  )
}

export default function ItemStockDetail() {
  const { itemId = '' } = useParams<{ itemId: string }>()
  const { data, isLoading } = useQuery({
    queryKey: ['item-lots', 'by-item', 'one', itemId],
    queryFn: () => storesApi.getItemStockByItem({ itemId, pageSize: 1 }),
    enabled: !!itemId,
  })
  const it: ItemStockLine | undefined = data?.items?.[0]

  return (
    <div className="space-y-4">
      <PageHeader
        title={it?.name ?? 'Item stock'}
        description={it ? [itemRefParts(it).map(([l, v]) => `${l} ${v}`).join(' · '), it.owners].filter(Boolean).join(' — ') : undefined}
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock', href: '/stores/stock' }, { label: it?.code ?? 'Item' }]}
        backHref="/stores/stock"
        actions={<Button asChild variant="outline"><Link to={`/stores/stock/item/${itemId}/batches`}><Layers className="mr-2 h-4 w-4" />All batches</Link></Button>}
      />
      {isLoading ? <MachineLoader label="Loading…" size="sm" /> : it && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
          <Tile label="Received" value={it.received} unit={it.unit} tone="plain" note={`${it.lots} lot${it.lots === 1 ? '' : 's'}`} />
          <Tile label="In store" value={it.inStore} unit={it.unit} tone="blue" note={`${it.openLots} lot${it.openLots === 1 ? '' : 's'} with stock`} />
          <Tile label="In production" value={it.inProduction} unit={it.unit} tone="amber" note={`${it.workOrders} open work order${it.workOrders === 1 ? '' : 's'}`} />
          <Tile label="Made OK" value={it.madeOk} unit={it.unit} tone="green" />
          <Tile label="Rejected" value={it.rejected} unit={it.unit} tone={it.rejected > 0 ? 'red' : 'plain'} />
          <Tile label="Ready to move" value={it.ready} unit={it.unit} tone={it.ready > 0 ? 'amber' : 'plain'} note={it.readyBatches ? `${it.readyBatches} batch${it.readyBatches === 1 ? '' : 'es'} — Move to FG below` : 'done, not in finished goods'} />
          <Tile label="In finished goods" value={it.inFg} unit={it.unit} tone={it.inFg > 0 ? 'green' : 'plain'} note="ready for dispatch" />
          <Tile label="Dispatched" value={it.dispatched} unit={it.unit} tone="plain" note={it.returned ? `${it.returned} returned to customer` : undefined} />
        </div>
      )}
      <h2 className="pt-2 text-sm font-semibold">Lots of this item — and the batches made from each (click a batch for all its details)</h2>
      <ItemLotsTable itemId={itemId} />
    </div>
  )
}
