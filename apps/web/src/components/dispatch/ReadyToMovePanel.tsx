// Dispatch → Finished Goods → Ready to move: every batch whose pieces passed their last operation and are not in
// finished goods yet, across all work orders. Move one batch (all or some pieces) or everything at once; the
// pieces then appear in finished goods, ready for a dispatch note.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PackageCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'

export function ReadyToMovePanel() {
  const qc = useQueryClient()
  const canMove = usePermissions().can('production.edit')
  const { data } = useQuery({ queryKey: ['finished-goods', 'ready'], queryFn: () => productionApi.getFinishedGoodsReady() })
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [location, setLocation] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const rows = data ?? []
  if (!rows.length) return null
  const total = rows.reduce((s, r) => s + r.ready, 0)
  const qtyOf = (r: (typeof rows)[number]) => Math.min(r.ready, Math.max(0, Math.floor(Number(qtys[r.woId] ?? r.ready) || 0)))

  const move = async (list: typeof rows) => {
    setBusy(list.length === 1 ? list[0].woId : 'all')
    let moved = 0
    const failed: string[] = []
    for (const r of list) {
      const n = qtyOf(r)
      if (!n) continue
      try {
        // expectedMoved: what this screen saw — a retry after a lost answer is refused instead of moving twice
        await productionApi.moveToFinishedGoods(r.woId, { qty: n, expectedMoved: r.moved, ...(location.trim() ? { storageLocation: location.trim() } : {}) })
        moved += n
      } catch (e) { failed.push(`${r.batchNo ?? r.woNo}: ${apiMessage(e)}`) }
    }
    for (const k of ['finished-goods', 'item-lots', 'wo-board', 'work-orders', 'dispatch-goods']) void qc.invalidateQueries({ queryKey: [k] })
    setQtys({})
    setBusy(null)
    if (moved) toast({ title: `${moved} pcs moved to finished goods`, description: 'They can go on a dispatch note now.' })
    if (failed.length) toast({ title: 'Some were not moved', description: failed.join(' · '), variant: 'destructive' })
  }

  return (
    <section className="rounded-lg border border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
      <header className="flex flex-wrap items-center gap-3 border-b border-amber-200 px-4 py-3 dark:border-amber-900">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Ready to move — {total} pcs in {rows.length} batch{rows.length === 1 ? '' : 'es'}</p>
          <p className="text-xs text-muted-foreground">Done at their last operation, not in finished goods yet. Move them here; then make the dispatch note.</p>
        </div>
        {canMove && (<>
          <Input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={255} placeholder="Storage location (optional)" className="h-9 w-56" aria-label="Storage location" />
          <Button onClick={() => { void move(rows) }} disabled={!!busy}><PackageCheck className="mr-2 h-4 w-4" />{busy === 'all' ? 'Moving…' : `Move all (${rows.reduce((s, r) => s + qtyOf(r), 0)} pcs)`}</Button>
        </>)}
      </header>
      <ul className="divide-y divide-amber-200 dark:divide-amber-900">
        {rows.map((r) => (
          <li key={r.woId} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p>
                <Link to={`/stores/stock/item/${r.itemId}/batches?batch=${r.woId}`} className="font-mono font-semibold text-primary hover:underline">{r.batchNo ?? r.woNo}</Link>
                <span className="ml-2 font-medium">{r.itemCode}</span> <span className="text-muted-foreground">{r.itemName}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                <Link to={`/production/work-orders/${r.woId}`} className="hover:underline">{r.woNo}</Link>
                {r.customerName ? ` · ${r.customerName}` : ''}{r.soNo ? ` · ${r.soNo}` : ' · no order'} · done at {r.lastOperation}{r.dueDate ? ` · due ${formatDate(r.dueDate)}` : ''}
              </p>
            </div>
            <span className="rounded bg-amber-200/70 px-2 py-0.5 text-base font-bold tabular-nums text-amber-950 dark:bg-amber-900/60 dark:text-amber-100">{r.ready} ready</span>
            {canMove && (<>
              <Input type="number" min={1} max={r.ready} aria-label={`Pieces of ${r.batchNo ?? r.woNo} to move`} className="h-9 w-20"
                value={qtys[r.woId] ?? String(r.ready)} onChange={(e) => setQtys((q) => ({ ...q, [r.woId]: e.target.value }))} />
              <Button size="sm" variant="outline" disabled={!!busy || !qtyOf(r)} onClick={() => { void move([r]) }}>{busy === r.woId ? 'Moving…' : 'Move'}</Button>
            </>)}
          </li>
        ))}
      </ul>
    </section>
  )
}
