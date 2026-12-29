// Dispatch → Finished Goods → Ready to move: every batch whose pieces passed their last operation and are not in
// finished goods yet, across all batches, as a normal table. Move one batch (all or some pieces) or everything at once;
// the pieces then show under "In finished goods", ready for a dispatch note.
import { createContext, useContext, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PackageCheck } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'

export type ReadyRow = Awaited<ReturnType<typeof productionApi.getFinishedGoodsReady>>[number]

type Ctx = { canMove: boolean; busy: string | null; qtyText: (r: ReadyRow) => string; setQty: (woId: string, v: string) => void; qtyOf: (r: ReadyRow) => number; move: (rows: ReadyRow[]) => void }
const MoveContext = createContext<Ctx | null>(null)
const useMove = () => { const c = useContext(MoveContext); if (!c) throw new Error('MoveContext missing'); return c }

// Cells read their state from the context, so the columns stay the same between key presses and the inputs keep focus
function QtyCell({ r }: { r: ReadyRow }) {
  const c = useMove()
  if (!c.canMove) return <span className="text-muted-foreground">-</span>
  return (
    <Input
      type="number" min={1} max={r.ready} className="h-9 w-24" aria-label={`Pieces of ${r.batchNo ?? r.woNo} to move`}
      value={c.qtyText(r)} onChange={(e) => c.setQty(r.woId, e.target.value)} onClick={(e) => e.stopPropagation()}
    />
  )
}
function MoveCell({ r }: { r: ReadyRow }) {
  const c = useMove()
  if (!c.canMove) return null
  return <Button size="sm" disabled={!!c.busy || !c.qtyOf(r)} onClick={() => c.move([r])}>{c.busy === r.woId ? 'Moving...' : 'Move'}</Button>
}

const columns: ColumnDef<ReadyRow>[] = [
  {
    id: 'batch', header: 'Batch', accessorFn: (r) => r.batchNo ?? r.woNo,
    cell: ({ row: { original: r } }) => (
      <Link to={`/stores/stock/item/${r.itemId}/batches?batch=${r.woId}`} className="font-mono font-semibold text-primary hover:underline">{r.batchNo ?? r.woNo}</Link>
    ),
  },
  {
    id: 'item', header: 'Item', accessorFn: (r) => `${r.itemCode} ${r.itemName}`,
    cell: ({ row: { original: r } }) => <span><span className="font-medium">{r.itemCode}</span> <span className="text-muted-foreground">{r.itemName}</span></span>,
  },
  { id: 'customer', header: 'Customer · order', accessorFn: (r) => `${r.customerName ?? ''} ${r.soNo ?? ''}`, cell: ({ row: { original: r } }) => <span>{r.customerName ?? '-'}<span className="text-muted-foreground"> · {r.soNo ?? 'no order'}</span></span> },
  { accessorKey: 'lastOperation', header: 'Done at' },
  { id: 'due', header: 'Due', accessorFn: (r) => r.dueDate ?? '', cell: ({ row: { original: r } }) => (r.dueDate ? formatDate(r.dueDate) : '-'), meta: { filterType: 'date' } },
  { accessorKey: 'ready', header: 'Ready', cell: ({ row: { original: r } }) => <span className="text-base font-semibold tabular-nums">{r.ready} <span className="text-xs font-normal text-muted-foreground">pcs</span></span>, meta: { filterType: 'number' } },
  { id: 'qty', header: 'Move how many', enableSorting: false, enableColumnFilter: false, meta: { filterable: false, label: 'Move how many' }, cell: ({ row: { original: r } }) => <QtyCell r={r} /> },
  { id: 'move', header: '', enableSorting: false, enableColumnFilter: false, meta: { filterable: false, label: 'Move' }, cell: ({ row: { original: r } }) => <MoveCell r={r} /> },
]

export function ReadyToMovePanel({ onMoved }: { onMoved?: () => void }) {
  const qc = useQueryClient()
  const canMove = usePermissions().can('production.edit')
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['finished-goods', 'ready'], queryFn: () => productionApi.getFinishedGoodsReady() })
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [location, setLocation] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const rows = useMemo(() => data ?? [], [data])
  const qtyOf = (r: ReadyRow) => Math.min(r.ready, Math.max(0, Math.floor(Number(qtys[r.woId] ?? r.ready) || 0)))
  const allQty = rows.reduce((s, r) => s + qtyOf(r), 0)

  const move = async (list: ReadyRow[]) => {
    setBusy(list.length === 1 ? list[0].woId : 'all')
    let moved = 0
    const failed: string[] = []
    for (const r of list) {
      const n = qtyOf(r)
      if (!n) continue
      try {
        // expectedMoved: what this screen saw: a retry after a lost answer is refused instead of moving twice
        await productionApi.moveToFinishedGoods(r.woId, { qty: n, expectedMoved: r.moved, ...(location.trim() ? { storageLocation: location.trim() } : {}) })
        moved += n
      } catch (e) { failed.push(`${r.batchNo ?? r.woNo}: ${apiMessage(e)}`) }
    }
    for (const k of ['finished-goods', 'item-lots', 'wo-board', 'work-orders', 'dispatch-goods']) void qc.invalidateQueries({ queryKey: [k] })
    setQtys({})
    setBusy(null)
    if (moved) { toast({ title: `${moved} pcs moved to finished goods`, description: 'See them under In finished goods; make the dispatch note from there.' }); onMoved?.() }
    if (failed.length) toast({ title: 'Some were not moved', description: failed.join(' · '), variant: 'destructive' })
  }

  const ctx: Ctx = {
    canMove, busy, qtyOf, move: (l) => { void move(l) },
    qtyText: (r) => qtys[r.woId] ?? String(r.ready), setQty: (woId, v) => setQtys((q) => ({ ...q, [woId]: v })),
  }

  return (
    <MoveContext.Provider value={ctx}>
      <DataTable
        tableId="dispatch-ready-to-move"
        columns={columns} data={rows} isLoading={isLoading}
        error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
        emptyMessage="Nothing is waiting. Pieces done at their last operation in Production show up here."
        searchable searchPlaceholder="Search batch, item, customer..."
        toolbar={canMove && rows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={255} placeholder="Storage location (optional)" className="h-9 w-56" aria-label="Storage location" />
            <Button onClick={() => move(rows)} disabled={!!busy || !allQty}><PackageCheck className="mr-2 h-4 w-4" />{busy === 'all' ? 'Moving...' : `Move all (${allQty} pcs)`}</Button>
          </div>
        ) : undefined}
      />
    </MoveContext.Provider>
  )
}
