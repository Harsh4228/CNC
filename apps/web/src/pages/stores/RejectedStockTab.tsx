// Stores → Stock → Rejected: pieces / material rejected at goods receipt that are still lying with us. They never count
// as stock (nothing can be issued or dispatched from them); each line goes back from here — to the customer (their
// own material) or the supplier (bought) — on a return challan, partly or all at once.
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { SupplierReturnDialog, type SupplierReturnSource } from '@/components/stores/SupplierReturnDialog'
import { usePermissions } from '@/hooks/usePermissions'
import { storesApi } from '@/lib/api'
import { formatDate, formatQty } from '@/lib/utils'

type Row = {
  kind: 'ITEM' | 'MATERIAL'; lineId: string; code: string; name: string; unit: string | null
  partyName: string | null; toSupplier: boolean; receiptNo: string; challanNo: string | null; receivedAt: string
  reason: string | null; rejected: number; returned: number; pending: number
}

export function RejectedStockTab() {
  const canReturn = usePermissions().can('stores.edit')
  const [showAll, setShowAll] = useState(false)
  const [text, setText] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sending, setSending] = useState<SupplierReturnSource | null>(null)
  const { data = [], isLoading, error, refetch } = useQuery({
    queryKey: ['rejected-stock', showAll],
    queryFn: () => storesApi.getRejectedStock(showAll) as Promise<Row[]>,
  })
  const rows = useMemo(() => data.filter((r) => {
    const day = r.receivedAt.slice(0, 10)
    if (from && day < from) return false
    if (to && day > to) return false
    const q = text.trim().toLowerCase()
    return !q || [r.code, r.name, r.partyName, r.receiptNo, r.challanNo, r.reason].some((v) => v?.toLowerCase().includes(q))
  }), [data, text, from, to])
  const pendingPcs = rows.filter((r) => r.kind === 'ITEM').reduce((s, r) => s + r.pending, 0)
  const toCustomers = rows.filter((r) => !r.toSupplier && r.pending > 0).length
  const toSuppliers = rows.filter((r) => r.toSupplier && r.pending > 0).length

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Rejected when it arrived and still lying with us. Not stock — it cannot be issued or dispatched; it goes back on a return challan.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4 dark:bg-red-950/30"><p className="text-sm font-medium text-red-800 dark:text-red-200">Rejected pieces with us</p><p className="text-3xl font-bold tabular-nums text-red-700 dark:text-red-300">{pendingPcs}</p></div>
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 dark:bg-amber-950/30"><p className="text-sm font-medium text-amber-800 dark:text-amber-200">Lines to go back to customers</p><p className="text-3xl font-bold tabular-nums text-amber-700 dark:text-amber-300">{toCustomers}</p></div>
        <div className="rounded-xl border-2 border-blue-300 bg-blue-50 p-4 dark:bg-blue-950/30"><p className="text-sm font-medium text-blue-800 dark:text-blue-200">Lines to go back to suppliers</p><p className="text-3xl font-bold tabular-nums text-blue-700 dark:text-blue-300">{toSuppliers}</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Item, party, receipt, challan, reason…" className="pl-9" aria-label="Search rejected" />
        </div>
        <Input type="date" aria-label="From date" className="w-[9.5rem]" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-muted-foreground">to</span>
        <Input type="date" aria-label="To date" className="w-[9.5rem]" value={to} onChange={(e) => setTo(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Also show fully returned</label>
      </div>
      {isLoading ? <MachineLoader label="Loading…" /> : error ? (
        <p className="text-sm text-destructive">Could not load. <button className="underline" onClick={() => { void refetch() }}>Try again</button></p>
      ) : !rows.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Nothing rejected is lying with us. Rejections are recorded on Goods Receipt (accepted / rejected per line).</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr><th className="px-3 py-2">Item / material</th><th className="px-3 py-2">From</th><th className="px-3 py-2">Receipt · their challan</th><th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2 text-right">Rejected</th><th className="px-3 py-2 text-right">Returned</th><th className="px-3 py-2 text-right">Still with us</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.kind + r.lineId} className="align-top">
                  <td className="px-3 py-2"><span className="font-mono font-semibold">{r.code}</span> {r.name}{r.kind === 'MATERIAL' && <span className="ml-1 text-xs text-muted-foreground">(material)</span>}</td>
                  <td className="px-3 py-2">{r.partyName ?? '—'}<p className="text-xs text-muted-foreground">{r.toSupplier ? 'Supplier (bought)' : 'Customer (their material)'}</p></td>
                  <td className="px-3 py-2"><span className="font-mono">{r.receiptNo}</span><p className="text-xs text-muted-foreground">{r.challanNo ? `Challan ${r.challanNo} · ` : ''}{formatDate(r.receivedAt)}</p></td>
                  <td className="px-3 py-2 text-xs">{r.reason ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(r.rejected, r.unit ?? undefined)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{formatQty(r.returned, r.unit ?? undefined)}</td>
                  <td className="px-3 py-2 text-right"><span className={`rounded-md px-2 py-1 text-base font-bold tabular-nums ${r.pending > 0 ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200' : 'text-muted-foreground'}`}>{formatQty(r.pending, r.unit ?? undefined)}</span></td>
                  <td className="px-3 py-2 text-right">
                    {canReturn && r.pending > 0 && (
                      <Button size="sm" variant="outline" onClick={() => setSending({
                        kind: r.kind === 'MATERIAL' ? 'grnReject' : 'inwardReject', id: r.lineId, max: r.pending, unit: r.unit, toCustomer: !r.toSupplier,
                        label: `${r.code} rejected on ${r.receiptNo}${r.partyName ? ` · ${r.partyName}` : ''}`,
                      })}>
                        <Undo2 className="mr-1 h-3.5 w-3.5" />{r.toSupplier ? 'Return to supplier' : 'Return to customer'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SupplierReturnDialog source={sending} onClose={() => setSending(null)} />
    </div>
  )
}
