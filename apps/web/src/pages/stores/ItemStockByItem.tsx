// Stores → Stock → Items: one line per item — pieces received, in the store, in production, made OK, rejected, and
// whose they are. Click an item for its lots and the batches made from each (ItemStockDetail).
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ItemRefs } from '@/components/shared/ItemRefs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { storesApi } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'

export interface ItemStockLine {
  itemId: string; code: string; name: string; unit: string | null; customerPartNo: string | null; drawingNo: string | null
  lots: number; openLots: number; received: number; inStore: number; inProduction: number; madeOk: number; rejected: number
  workOrders: number; owners: string | null; lastIn: string
  /** Finished at the last operation, not yet in finished goods; in finished goods; dispatched */
  ready: number; readyBatches: number; inFg: number; dispatched: number
  /** Sent back to the customer on return challans (part-way or unworked) */
  returned: number
}

const n = (v: number) => (Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })
/** One number of an item line: label small, number big, coloured */
export function StockFigure({ label, value, unit, tone }: { label: string; value: number; unit?: string | null; tone: 'plain' | 'blue' | 'green' | 'amber' | 'red' }) {
  const colour = { plain: 'text-foreground', blue: 'text-blue-700 dark:text-blue-300', green: 'text-emerald-700 dark:text-emerald-300', amber: 'text-amber-700 dark:text-amber-300', red: 'text-red-600 dark:text-red-400' }[tone]
  return (
    <div className="min-w-[88px]">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-bold tabular-nums leading-tight', colour)}>{n(value)} <span className="text-xs font-medium text-muted-foreground">{unit ?? ''}</span></p>
    </div>
  )
}

export function ItemStockByItem() {
  const navigate = useNavigate()
  const [owner, setOwner] = useState<'ALL' | 'OWN' | 'CUSTOMER'>('ALL')
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => { const t = setTimeout(() => { setSearch(text.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [text])

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['item-lots', 'by-item', owner, search, page],
    queryFn: () => storesApi.getItemStockByItem({ owner: owner === 'ALL' ? undefined : owner, search: search || undefined, page, pageSize: 25 }),
  })
  const rows: ItemStockLine[] = data?.items ?? []
  const totalPages: number = data?.totalPages ?? 1

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search item, part code, customer part code or lot…" className="pl-9" aria-label="Search items" />
        </div>
        <Select value={owner} onValueChange={(v) => { setOwner(v as typeof owner); setPage(1) }}>
          <SelectTrigger className="ml-auto w-44" aria-label="Owner"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All owners</SelectItem>
            <SelectItem value="OWN">Own</SelectItem>
            <SelectItem value="CUSTOMER">Customers'</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? <MachineLoader label="Loading item stock…" /> : error ? (
        <div className="rounded-lg border border-destructive/40 p-6 text-center text-sm">
          <p className="text-destructive">Could not load the item stock.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { void refetch() }}>Try again</Button>
        </div>
      ) : !rows.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {search || owner !== 'ALL' ? 'No item matches.' : 'No items in stock yet. Items come in through Goods Receipt or Item Inward.'}
        </p>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {rows.map((r) => (
            <button key={r.itemId} type="button" onClick={() => navigate(`/stores/stock/item/${r.itemId}`)}
              className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-left hover:bg-muted/50">
              <div className="min-w-0 flex-1 basis-60">
                <p className="truncate font-semibold" title={r.name}>{r.name}</p>
                <ItemRefs item={r} />
                <p className="mt-0.5 text-xs text-muted-foreground">{r.owners ?? 'Own'} · {r.lots} lot{r.lots === 1 ? '' : 's'}{r.openLots !== r.lots ? ` (${r.openLots} with stock)` : ''} · last in {formatDate(r.lastIn)}</p>
              </div>
              <StockFigure label="Received" value={r.received} unit={r.unit} tone="plain" />
              <StockFigure label="In store" value={r.inStore} unit={r.unit} tone="blue" />
              <StockFigure label={`In production${r.workOrders ? ` (${r.workOrders} WO)` : ''}`} value={r.inProduction} unit={r.unit} tone="amber" />
              <StockFigure label="Made OK" value={r.madeOk} unit={r.unit} tone="green" />
              <StockFigure label="Rejected" value={r.rejected} unit={r.unit} tone={r.rejected > 0 ? 'red' : 'plain'} />
              <StockFigure label={`Ready to move${r.readyBatches ? ` (${r.readyBatches} batch${r.readyBatches === 1 ? '' : 'es'})` : ''}`} value={r.ready} unit={r.unit} tone={r.ready > 0 ? 'amber' : 'plain'} />
              <StockFigure label="In FG" value={r.inFg} unit={r.unit} tone={r.inFg > 0 ? 'green' : 'plain'} />
              <StockFigure label="Dispatched" value={r.dispatched} unit={r.unit} tone="plain" />
              {r.returned > 0 && <StockFigure label="Returned" value={r.returned} unit={r.unit} tone="plain" />}
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
          <span className="tabular-nums">Page {page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
        </div>
      )}
    </div>
  )
}
