import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatCurrency } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Mat = {
  id: string; code: string; name: string; unit: string; available: number; held: number; lots: number
  unitCost: number | null; value: number | null; reorderLevel: number | null; reorderQty: number | null; below: boolean; suggest: number
}
type Itm = {
  id: string; code: string; name: string; itemType: string; unit: string
  ownShelf: number; customerShelf: number; held: number; wip: number; rework: number; finished: number; finishedHold: number
  price: number | null; value: number | null; reorderLevel: number | null; reorderQty: number | null; below: boolean; suggest: number
}
type Scrap = { id: string; code: string; name: string; kg: number; ratePerKg: number | null; value: number | null }
type Overview = {
  cards: {
    material: { kg: number; lots: number; value: number; unpriced: number }
    shelf: { own: number; customer: number; held: number; value: number }
    wip: number; rework: number
    finished: { available: number; hold: number }
    rejected: { pieces: number; lines: number }
    scrap: { kg: number; value: number }
    below: number
  }
  totalValue: number
  materials: Mat[]; items: Itm[]; scrap: Scrap[]
}
type Target = { kind: 'ITEM' | 'MATERIAL'; id: string; code: string; unit: string; level: string; qty: string }

const n = (v: number, d = 3) => v.toLocaleString('en-IN', { maximumFractionDigits: d })
const dash = <span className="text-muted-foreground">-</span>

/**
 * Stores → Stock Overview. Everything we hold in one place — raw material, goods on the shelf (ours and the customers'),
 * work in the shop, rework, finished goods, rejected goods waiting and scrap — with the value at cost where a cost is known,
 * and what is below its reorder level. Each kind of stock is moved on its own screen; this one only shows.
 */
export default function StockOverview() {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canSet = can('stores.edit')
  const [onlyBelow, setOnlyBelow] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const { data, isLoading, error, refetch } = useQuery<Overview>({ queryKey: ['stock-overview'], queryFn: storesApi.getStockOverview })

  const save = useMutation({
    mutationFn: (t: Target) => storesApi.setReorderLevel({ kind: t.kind, id: t.id, reorderLevel: t.level, reorderQty: t.qty }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['stock-overview'] }); toast({ title: 'Reorder level saved' }); setTarget(null) },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  const items = useMemo(() => (data?.items ?? []).filter((i) => !onlyBelow || i.below), [data, onlyBelow])
  const mats = useMemo(() => (data?.materials ?? []).filter((m) => !onlyBelow || m.below), [data, onlyBelow])
  const c = data?.cards

  const levelCell = (below: boolean, level: number | null, suggest: number, unit: string) => level === null || level === 0
    ? dash
    : <div><span className={below ? 'font-semibold text-red-700' : ''}>{n(level)}</span>
      {below && <p className="flex items-center gap-1 text-xs text-red-700"><AlertTriangle className="h-3 w-3" />order {n(suggest)} {unit}</p>}</div>

  const itemCols: ColumnDef<Itm>[] = [
    { accessorKey: 'code', header: 'Item', cell: ({ row: { original: r } }) => <div><p className="font-mono font-medium">{r.code}</p><p className="text-xs text-muted-foreground">{r.name}</p></div> },
    { accessorKey: 'ownShelf', header: 'Our stock on shelf', cell: ({ getValue }) => n(getValue() as number), meta: { filterType: 'number' } },
    { accessorKey: 'customerShelf', header: "Customers' material", cell: ({ getValue }) => (getValue() as number) ? n(getValue() as number) : dash, meta: { filterType: 'number' } },
    { accessorKey: 'held', header: 'On hold', cell: ({ getValue }) => (getValue() as number) ? <span className="text-amber-700">{n(getValue() as number)}</span> : dash, meta: { filterType: 'number' } },
    { accessorKey: 'wip', header: 'In the shop', cell: ({ getValue }) => (getValue() as number) || dash, meta: { filterType: 'number' } },
    { accessorKey: 'rework', header: 'In rework', cell: ({ getValue }) => (getValue() as number) ? <span className="font-medium text-amber-700">{getValue() as number}</span> : dash, meta: { filterType: 'number' } },
    { accessorKey: 'finished', header: 'Finished, available', cell: ({ getValue }) => (getValue() as number) ? <span className="font-medium text-emerald-700">{n(getValue() as number)}</span> : dash, meta: { filterType: 'number' } },
    { accessorKey: 'finishedHold', header: 'Finished, on hold', cell: ({ getValue }) => (getValue() as number) ? <span className="text-amber-700">{n(getValue() as number)}</span> : dash, meta: { filterType: 'number' } },
    { id: 'reorder', header: 'Reorder at', accessorFn: (r) => r.reorderLevel ?? 0, cell: ({ row: { original: r } }) => levelCell(r.below, r.reorderLevel, r.suggest, r.unit), meta: { filterType: 'number' } },
    { accessorKey: 'value', header: 'Value at cost', cell: ({ row: { original: r } }) => r.value === null ? <span className="text-xs text-muted-foreground" title="No bought price on this item">no price</span> : formatCurrency(r.value), meta: { filterType: 'number' } },
  ]
  const matCols: ColumnDef<Mat>[] = [
    { accessorKey: 'code', header: 'Material', cell: ({ row: { original: r } }) => <div><p className="font-mono font-medium">{r.code}</p><p className="text-xs text-muted-foreground">{r.name}</p></div> },
    { accessorKey: 'available', header: 'Available', cell: ({ row: { original: r } }) => <span className="font-semibold">{n(r.available)} {r.unit}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'held', header: 'On hold', cell: ({ row: { original: r } }) => r.held ? <span className="text-amber-700">{n(r.held)} {r.unit}</span> : dash, meta: { filterType: 'number' } },
    { accessorKey: 'lots', header: 'Lots', meta: { filterType: 'number' } },
    { id: 'reorder', header: 'Reorder at', accessorFn: (r) => r.reorderLevel ?? 0, cell: ({ row: { original: r } }) => levelCell(r.below, r.reorderLevel, r.suggest, r.unit), meta: { filterType: 'number' } },
    { accessorKey: 'unitCost', header: 'Cost / unit', cell: ({ getValue }) => getValue() === null ? <span className="text-xs text-muted-foreground">not set</span> : formatCurrency(getValue() as number), meta: { filterType: 'number' } },
    { accessorKey: 'value', header: 'Value at cost', cell: ({ getValue }) => getValue() === null ? dash : formatCurrency(getValue() as number), meta: { filterType: 'number' } },
  ]
  const scrapCols: ColumnDef<Scrap>[] = [
    { accessorKey: 'name', header: 'Scrap type', cell: ({ row: { original: r } }) => <div><p className="font-medium">{r.name}</p><p className="font-mono text-xs text-muted-foreground">{r.code}</p></div> },
    { accessorKey: 'kg', header: 'In store', cell: ({ getValue }) => <span className="font-semibold">{n(getValue() as number)} kg</span>, meta: { filterType: 'number' } },
    { accessorKey: 'ratePerKg', header: 'Price / kg', cell: ({ getValue }) => getValue() === null ? <span className="text-xs text-muted-foreground">not set</span> : formatCurrency(getValue() as number), meta: { filterType: 'number' } },
    { accessorKey: 'value', header: 'Value', cell: ({ getValue }) => getValue() === null ? dash : formatCurrency(getValue() as number), meta: { filterType: 'number' } },
  ]

  const edit = (kind: 'ITEM' | 'MATERIAL') => canSet
    ? (r: Itm | Mat) => setTarget({ kind, id: r.id, code: r.code, unit: r.unit, level: r.reorderLevel === null ? '' : String(r.reorderLevel), qty: r.reorderQty === null ? '' : String(r.reorderQty) })
    : undefined

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock Overview"
        description="Everything we hold in one place, with its value at cost where a cost is known, and what is running low"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Overview' }]}
        actions={<Button variant="outline" asChild><Link to="/stores/counts">Physical stock count</Link></Button>}
      />

      {c && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Raw material in store" value={n(c.material.kg, 1)} unit="kg" hint={`${c.material.lots} lots · ${formatCurrency(c.material.value)}${c.material.unpriced ? ` · ${c.material.unpriced} without a cost` : ''}`} />
            <StatTile label="Goods on the shelf (ours)" value={n(c.shelf.own, 0)} unit="pcs" hint={`${n(c.shelf.customer, 0)} customers' · ${n(c.shelf.held, 0)} on hold`} />
            <StatTile label="In the shop" value={c.wip} unit="pcs" hint={c.rework ? `${c.rework} of them in rework` : 'none in rework'} tone={c.rework ? 'warning' : 'neutral'} />
            <StatTile label="Finished goods" value={n(c.finished.available, 0)} unit="pcs" tone="success" hint={c.finished.hold ? `${n(c.finished.hold, 0)} on hold` : undefined} />
            <StatTile label="Rejected, still with us" value={n(c.rejected.pieces, 0)} unit="pcs" tone={c.rejected.lines ? 'danger' : 'neutral'} hint={`${c.rejected.lines} line${c.rejected.lines === 1 ? '' : 's'} to settle in Dispatch`} />
            <StatTile label="Scrap in store" value={n(c.scrap.kg, 1)} unit="kg" hint={formatCurrency(c.scrap.value)} />
            <StatTile label="Stock value at cost" value={formatCurrency(data!.totalValue)} hint="material + goods we bought + scrap. Work in the shop and finished goods are not valued." />
            <StatTile label="Below reorder level" value={c.below} tone={c.below ? 'danger' : 'success'} hint={c.below ? 'see the lines marked red' : 'nothing is running low'} />
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyBelow} onChange={(e) => setOnlyBelow(e.target.checked)} />Only what is below its reorder level</label>
            {canSet && <span className="text-xs text-muted-foreground">Use the pencil on a line to set when it is flagged.</span>}
          </div>
        </>
      )}

      <Tabs defaultValue="items">
        <TabsList>
          <TabsTrigger value="items">Items <Badge variant="outline" className="ml-2">{items.length}</Badge></TabsTrigger>
          <TabsTrigger value="materials">Raw material <Badge variant="outline" className="ml-2">{mats.length}</Badge></TabsTrigger>
          <TabsTrigger value="scrap">Scrap <Badge variant="outline" className="ml-2">{data?.scrap.length ?? 0}</Badge></TabsTrigger>
        </TabsList>
        <TabsContent value="items" className="mt-4">
          <DataTable tableId="pages-stores-overview-items" columns={itemCols} data={items} isLoading={isLoading} error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
            onEdit={edit('ITEM') as ((r: Itm) => void) | undefined} emptyMessage="No item has stock, work in the shop, or a reorder level yet" />
        </TabsContent>
        <TabsContent value="materials" className="mt-4">
          <DataTable tableId="pages-stores-overview-materials" columns={matCols} data={mats} isLoading={isLoading} error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
            onEdit={edit('MATERIAL') as ((r: Mat) => void) | undefined} emptyMessage="No raw material in store" />
        </TabsContent>
        <TabsContent value="scrap" className="mt-4">
          <DataTable tableId="pages-stores-overview-scrap" columns={scrapCols} data={data?.scrap ?? []} isLoading={isLoading} emptyMessage="No scrap types yet" />
        </TabsContent>
      </Tabs>

      <Modal
        open={!!target} onOpenChange={(o) => { if (!o) setTarget(null) }} title={`Reorder level · ${target?.code ?? ''}`}
        footer={<>
          <Button variant="outline" onClick={() => setTarget(null)}>Cancel</Button>
          <Button onClick={() => target && save.mutate(target)} disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        {target && (
          <div className="space-y-4">
            <FormField label={`Flag when stock is below (${target.unit})`} hint={target.kind === 'ITEM' ? 'Counted on our own shelf stock plus finished goods available. Leave empty to stop flagging.' : 'Counted on the available lots. Leave empty to stop flagging.'}>
              <Input type="number" min="0" step="0.001" value={target.level} onChange={(e) => setTarget({ ...target, level: e.target.value })} />
            </FormField>
            <FormField label={`How much to buy or make then (${target.unit})`} hint="Empty: enough to bring the stock back up to the level.">
              <Input type="number" min="0" step="0.001" value={target.qty} onChange={(e) => setTarget({ ...target, qty: e.target.value })} />
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  )
}
