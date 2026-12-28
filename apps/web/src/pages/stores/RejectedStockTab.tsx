// Dispatch → Rejects & Returns (Stores → Stock → Rejected shows the same list, read-only): pieces / material rejected at goods receipt that are still lying with us. They never count
// as stock (nothing can be issued or dispatched from them). Each line is settled from here:
// - bought from a supplier (case 1): send it back (return challan → debit note) OR keep it as our scrap (the vendor
//   pays us back with a debit note, or we bear the loss);
// - the customer's own material, their defect (case 2): back to the customer on a return challan;
// - a batch's pieces we spoilt in our process (case 3): our scrap — "Pay customer back" opens the credit note.
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { ReturnHeaderFields, emptyReturnHeader, returnHeaderBody, type ReturnHeaderState } from '@/components/production/board/ReturnToCustomerDialog'
import { apiMessage } from '@/lib/errors'
import { Search, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { SupplierReturnDialog, type SupplierReturnSource } from '@/components/stores/SupplierReturnDialog'
import { KeepAsScrapDialog, type KeepAsScrapSource } from '@/components/stores/KeepAsScrapDialog'
import { Recycle, Wallet } from 'lucide-react'
import { usePermissions } from '@/hooks/usePermissions'
import { productionApi, storesApi } from '@/lib/api'
import { formatDate, formatQty } from '@/lib/utils'
import { DateInput } from '@/components/ui/date-input'

type Row = {
  kind: 'ITEM' | 'MATERIAL' | 'BATCH' | 'OWN_BATCH'; lineId: string; code: string; name: string; unit: string | null
  partyName: string | null; toSupplier: boolean; receiptNo: string; challanNo: string | null; receivedAt: string
  reason: string | null; rejected: number; returned: number; pending: number; rejMaterial?: number; rejOther?: number
  /** Kept as our scrap (case 1), and the help to fill the weight / scrap type */
  scrapped?: number; kgPerUnit?: number | null; scrapTypeId?: string | null
}
const keyOf = (r: Row) => r.kind + r.lineId

/** Send every picked line back in full: one challan per line (receipt line / GRN line / batch) */
const sendBack = async (r: Row, header: ReturnType<typeof returnHeaderBody>) => {
  if (r.kind === 'BATCH') {
    const lines = [{ stage: 'REJECTED_MATERIAL', qty: r.rejMaterial ?? 0 }, { stage: 'REJECTED_OTHER', qty: r.rejOther ?? 0 }].filter((l) => l.qty > 0)
    return productionApi.returnToCustomer(r.lineId, { ...header, lines })
  }
  return r.kind === 'MATERIAL' ? storesApi.returnGrnRejects(r.lineId, { ...header, qty: r.pending }) : storesApi.returnInwardRejects(r.lineId, { ...header, qty: r.pending })
}

/** readOnly: the list only (Stores); the actions are in Dispatch → Rejects & Returns */
export function RejectedStockTab({ readOnly = false }: { readOnly?: boolean }) {
  const { can } = usePermissions()
  const canReturn = !readOnly && (can('stores.edit') || can('dispatch.edit'))
  const canPayBack = !readOnly && can('finance.edit')
  const [keeping, setKeeping] = useState<KeepAsScrapSource | null>(null)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [showAll, setShowAll] = useState(false)
  // Opened from an item's Rejected figure: that item's rejected pieces
  const [text, setText] = useState(params.get('item') ?? '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)
  const [head, setHead] = useState<ReturnHeaderState>(emptyReturnHeader)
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
  // Our own machining rejects have nobody to go back to: nothing to pick
  const settleable = (r: Row) => r.pending > 0 && r.kind !== 'OWN_BATCH'
  const chosen = rows.filter((r) => picked.has(keyOf(r)) && settleable(r))
  // One return trip goes to one party in one direction
  const mixed = new Set(chosen.map((r) => `${r.partyName}|${r.toSupplier}`)).size > 1
  const bulk = useMutation({
    mutationFn: async () => {
      const header = returnHeaderBody(head)
      const done: string[] = []
      for (const r of chosen) { const x = await sendBack(r, header) as { returnNo?: string }; if (x?.returnNo) done.push(x.returnNo) }
      return done
    },
    onSuccess: (nos) => {
      for (const k of ['rejected-stock', 'material-returns', 'item-lots', 'item-receipts', 'grn']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${nos.length} return challan${nos.length === 1 ? '' : 's'} made`, description: nos.join(', ') })
      setPicked(new Set()); setBulkOpen(false); setHead(emptyReturnHeader())
      navigate('/dispatch/return-challans')
    },
    onError: (e: unknown) => { void qc.invalidateQueries({ queryKey: ['rejected-stock'] }); toast({ title: 'Could not send everything back', description: apiMessage(e), variant: 'destructive' }) },
  })
  const pendingPcs = rows.filter((r) => r.kind === 'ITEM').reduce((s, r) => s + r.pending, 0)
  const toCustomers = rows.filter((r) => !r.toSupplier && settleable(r)).length
  const toSuppliers = rows.filter((r) => r.toSupplier && settleable(r)).length

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Rejected and still lying with us — not stock. The customer's material goes back on a return challan; goods we bought go back to the supplier or are kept as our scrap.</p>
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
        <DateInput aria-label="From date" className="w-[9.5rem]" value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-muted-foreground">to</span>
        <DateInput aria-label="To date" className="w-[9.5rem]" value={to} onChange={(e) => setTo(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Also show fully returned</label>
      </div>
      {/* Several at once: tick batches / receipt lines (or Select all for the whole item) and send them back on one trip */}
      {canReturn && rows.some(settleable) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(rows.filter(settleable).map(keyOf)))}>Select all shown</Button>
          {picked.size > 0 && <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>}
          <span className="text-muted-foreground">{chosen.length ? `${chosen.length} picked · ${chosen.reduce((s, r) => s + r.pending, 0)} going back` : 'Tick lines to send several back together'}</span>
          {mixed && <span className="font-medium text-amber-700">Pick lines of one party only (one challan trip)</span>}
          <Button size="sm" className="ml-auto" disabled={!chosen.length || mixed} onClick={() => setBulkOpen(true)}>
            <Undo2 className="mr-1 h-3.5 w-3.5" />Return selected ({chosen.length})
          </Button>
        </div>
      )}
      {isLoading ? <MachineLoader label="Loading…" /> : error ? (
        <p className="text-sm text-destructive">Could not load. <button className="underline" onClick={() => { void refetch() }}>Try again</button></p>
      ) : !rows.length ? (
        <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">Nothing rejected is lying with us. Rejections are recorded on Goods Receipt (accepted / rejected per line).</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr><th className="w-8 px-3 py-2" /><th className="px-3 py-2">Item / material</th><th className="px-3 py-2">From</th><th className="px-3 py-2">Receipt · their challan</th><th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2 text-right">Rejected</th><th className="px-3 py-2 text-right">Returned</th><th className="px-3 py-2 text-right">Still with us</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={keyOf(r)} className="align-top">
                  <td className="px-3 py-2">{canReturn && settleable(r) && (
                    <input type="checkbox" aria-label={`Pick ${r.code} ${r.receiptNo}`} checked={picked.has(keyOf(r))}
                      onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(keyOf(r)); else n.delete(keyOf(r)); return n })} />
                  )}</td>
                  <td className="px-3 py-2"><span className="font-mono font-semibold">{r.code}</span> {r.name}{r.kind === 'MATERIAL' && <span className="ml-1 text-xs text-muted-foreground">(material)</span>}
                    {r.kind === 'OWN_BATCH' && <p className="text-xs text-muted-foreground">Our material: {r.pending > 0 ? 'its scrap is booked when the batch completes' : 'scrap booked'}</p>}
                    {r.kind === 'BATCH' && <p className="text-xs text-muted-foreground">In batch: {r.rejMaterial ? `${r.rejMaterial} material defect` : ''}{r.rejMaterial && r.rejOther ? ' · ' : ''}{r.rejOther ? `${r.rejOther} in machining` : ''}</p>}</td>
                  <td className="px-3 py-2">{r.partyName ?? '—'}<p className="text-xs text-muted-foreground">{r.kind === 'OWN_BATCH' ? 'Our own scrap' : r.toSupplier ? 'Supplier (bought)' : 'Customer (their material)'}</p></td>
                  <td className="px-3 py-2">{r.kind === 'BATCH' || r.kind === 'OWN_BATCH' ? <span className="text-xs text-muted-foreground">Batch </span> : null}<span className="font-mono">{r.receiptNo}</span><p className="text-xs text-muted-foreground">{r.challanNo ? `Challan ${r.challanNo} · ` : ''}{formatDate(r.receivedAt)}</p></td>
                  <td className="px-3 py-2 text-xs">{r.reason ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(r.rejected, r.unit ?? undefined)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{formatQty(r.returned, r.unit ?? undefined)}
                    {!!r.scrapped && <p className="text-xs text-muted-foreground">+ {formatQty(r.scrapped, r.unit ?? undefined)} kept as scrap</p>}</td>
                  <td className="px-3 py-2 text-right"><span className={`rounded-md px-2 py-1 text-base font-bold tabular-nums ${r.pending > 0 ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200' : 'text-muted-foreground'}`}>{formatQty(r.pending, r.unit ?? undefined)}</span></td>
                  <td className="px-3 py-2 text-right">
                    {canReturn && r.pending > 0 && r.kind === 'BATCH' && (
                      <Button size="sm" variant="outline" onClick={() => { setPicked(new Set([keyOf(r)])); setBulkOpen(true) }}>
                        <Undo2 className="mr-1 h-3.5 w-3.5" />Return to customer
                      </Button>
                    )}
                    {/* Case 3: pieces of their material we spoilt — we pay them back with a credit note */}
                    {canPayBack && r.kind === 'BATCH' && !!r.rejOther && (
                      <Button size="sm" variant="ghost" className="mt-1" title={`${r.rejOther} of their pieces were spoilt in our process: credit them the material value`}
                        onClick={() => navigate(`/dispatch/credit-notes/new?lossWoId=${r.lineId}`)}>
                        <Wallet className="mr-1 h-3.5 w-3.5" />Pay customer back
                      </Button>
                    )}
                    {/* Case 1: goods we bought — keep them as our scrap instead of sending them back */}
                    {canReturn && r.pending > 0 && r.toSupplier && r.kind !== 'BATCH' && r.kind !== 'OWN_BATCH' && (
                      <Button size="sm" variant="ghost" className="mt-1" onClick={() => setKeeping({
                        kind: r.kind as 'MATERIAL' | 'ITEM', lineId: r.lineId, label: `${r.code} rejected on ${r.receiptNo}`, partyName: r.partyName,
                        max: r.pending, unit: r.unit, kgPerUnit: r.kgPerUnit ?? null, scrapTypeId: r.scrapTypeId ?? null,
                      })}>
                        <Recycle className="mr-1 h-3.5 w-3.5" />Keep as our scrap
                      </Button>
                    )}
                    {canReturn && r.pending > 0 && r.kind !== 'BATCH' && r.kind !== 'OWN_BATCH' && (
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
      <KeepAsScrapDialog source={keeping} onClose={() => setKeeping(null)} />
      <Modal open={bulkOpen} onOpenChange={setBulkOpen} title={`Return ${chosen.reduce((s, r) => s + r.pending, 0)} rejected to ${chosen[0]?.toSupplier ? 'the supplier' : 'the customer'}`}
        description={chosen[0] ? `${chosen[0].partyName ?? ''} · one challan per line, all on this trip` : ''}
        footer={<>
          <Button variant="outline" onClick={() => setBulkOpen(false)}>Cancel</Button>
          <Button disabled={bulk.isPending || !chosen.length || mixed || head.reason.trim().length < 3} onClick={() => bulk.mutate()}>{bulk.isPending ? 'Making challans…' : 'Make return challans'}</Button>
        </>}>
        <div className="space-y-3 text-sm">
          <ul className="list-disc pl-5">
            {chosen.map((r) => <li key={keyOf(r)}><b>{r.pending}</b> {r.code} — {r.kind === 'BATCH' ? `batch ${r.receiptNo}` : r.receiptNo}</li>)}
          </ul>
          <ReturnHeaderFields value={head} onChange={setHead} />
        </div>
      </Modal>
    </div>
  )
}
