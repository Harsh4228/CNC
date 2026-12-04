// PO page: what happens after a PO is sent.
//   ClosePoDialog — the vendor will not send the rest (or it is not needed): close the pending lines short, with why.
//   AmendPoDialog — more is needed, or a rate changes: change quantity / rate / GST of the lines (Rev 1, 2 …).
// New lines on a sent PO are added through the PO's own Add item form (it asks for the reason there).
import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatQty } from '@/lib/utils'

export interface PoLine {
  id: string; qty: string; qtyReceived: string; qtyShortClosed?: string; pendingQty: number; unitPrice: string; taxPct: string | null; description: string | null
  material?: { name: string; code: string; unit: string | null } | null
  item?: { name: string; code: string; unit: string | null } | null
}
const what = (l: PoLine) => {
  const m = l.material ?? l.item
  return m ? `${m.code} · ${m.name}` : (l.description ?? '—')
}
const unitOf = (l: PoLine) => (l.material ?? l.item)?.unit ?? undefined

const REASONS = ['Vendor cannot supply the rest', 'No longer needed', 'Ordered elsewhere', 'Price / terms not agreed']

export function ClosePoDialog({ poId, poNo, lines, onClose }: { poId: string; poNo: string; lines: PoLine[]; onClose: () => void }) {
  const qc = useQueryClient()
  const open = lines.filter((l) => Number(l.pendingQty) > 0)
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.map((l) => l.id)))
  const [reason, setReason] = useState('')
  const whole = picked.size === open.length
  const save = useMutation({
    // Every pending line picked = the whole PO is closed; else only the picked lines
    mutationFn: () => procurementApi.closePO(poId, { reason: reason.trim() || undefined, poItemIds: whole ? undefined : [...picked] }),
    onSuccess: () => {
      for (const k of ['po', 'purchase-orders']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: whole ? `PO ${poNo} closed` : `${picked.size} line${picked.size === 1 ? '' : 's'} closed`, description: 'The rest will not come; nothing is pending on them any more.' })
      onClose()
    },
    onError: (e) => toast({ title: 'Not closed', description: apiMessage(e), variant: 'destructive' }),
  })
  const needReason = open.length > 0
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Close PO ${poNo}`} size="lg"
      description={open.length ? 'The vendor will not send the rest, or it is not needed any more. What was received stays; the pending quantity is closed.' : 'Everything has come — close the PO as finished.'}
      footer={<>
        <Button variant="outline" onClick={onClose}>Back</Button>
        <Button disabled={save.isPending || (needReason && (!reason.trim() || picked.size === 0))} onClick={() => save.mutate()}>
          {save.isPending ? 'Closing…' : whole ? 'Close the PO' : `Close ${picked.size} line${picked.size === 1 ? '' : 's'}`}
        </Button>
      </>}>
      <div className="space-y-4">
        {open.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 p-2" /><th className="p-2">Line</th><th className="p-2 text-right">Ordered</th><th className="p-2 text-right">Received</th><th className="p-2 text-right">Not to come</th>
              </tr></thead>
              <tbody className="divide-y">
                {open.map((l) => (
                  <tr key={l.id}>
                    <td className="p-2"><Checkbox checked={picked.has(l.id)} aria-label={`Close ${what(l)}`}
                      onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(l.id); else n.delete(l.id); return n })} /></td>
                    <td className="p-2">{what(l)}</td>
                    <td className="p-2 text-right tabular-nums">{formatQty(l.qty, unitOf(l))}</td>
                    <td className="p-2 text-right tabular-nums">{formatQty(l.qtyReceived, unitOf(l))}</td>
                    <td className="p-2 text-right font-medium tabular-nums text-orange-700">{formatQty(l.pendingQty, unitOf(l))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {needReason && (
          <FormField label="Why will the rest not come?" required>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${reason === r ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}>{r}</button>)}
            </div>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Vendor's mill stopped this grade" />
          </FormField>
        )}
      </div>
    </Modal>
  )
}

export function AmendPoDialog({ poId, poNo, amendmentNo, lines, onClose }: { poId: string; poNo: string; amendmentNo: number; lines: PoLine[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [edit, setEdit] = useState<Record<string, { qty: string; unitPrice: string; taxPct: string }>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, { qty: String(Number(l.qty)), unitPrice: String(Number(l.unitPrice)), taxPct: String(Number(l.taxPct ?? 18)) }])))
  const [reason, setReason] = useState('')
  // Only what changed is sent; a quantity may not go below what already came / was closed
  const changed = useMemo(() => lines.flatMap((l) => {
    const e = edit[l.id]
    const c: { poItemId: string; qty?: number; unitPrice?: number; taxPct?: number } = { poItemId: l.id }
    if (Number(e.qty) !== Number(l.qty)) c.qty = Number(e.qty)
    if (Number(e.unitPrice) !== Number(l.unitPrice)) c.unitPrice = Number(e.unitPrice)
    if (Number(e.taxPct) !== Number(l.taxPct ?? 18)) c.taxPct = Number(e.taxPct)
    return Object.keys(c).length > 1 ? [c] : []
  }), [edit, lines])
  const tooLow = lines.filter((l) => Number(edit[l.id].qty) < Number(l.qtyReceived) + Number(l.qtyShortClosed ?? 0))
  const save = useMutation({
    mutationFn: () => procurementApi.amendPO(poId, { reason: reason.trim(), lines: changed }),
    onSuccess: (r: { amendmentNo: number }) => {
      for (const k of ['po', 'purchase-orders']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `PO ${poNo} amended — Rev ${r.amendmentNo}`, description: 'Print it again and send it to the vendor.' })
      onClose()
    },
    onError: (e) => toast({ title: 'Not amended', description: apiMessage(e), variant: 'destructive' }),
  })
  const set = (id: string, f: 'qty' | 'unitPrice' | 'taxPct', v: string) => setEdit((s) => ({ ...s, [id]: { ...s[id], [f]: v } }))
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Amend PO ${poNo} — Rev ${amendmentNo + 1}`} size="xl"
      description="More quantity, a new rate or GST after the PO was sent. Every change is kept with its reason; print the PO again for the vendor. New lines: Add item."
      footer={<>
        <Button variant="outline" onClick={onClose}>Back</Button>
        <Button disabled={save.isPending || !changed.length || !reason.trim() || tooLow.length > 0} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : `Save Rev ${amendmentNo + 1}`}</Button>
      </>}>
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="p-2">Line</th><th className="p-2 text-right">Received</th><th className="p-2">Quantity</th><th className="p-2">Rate (₹)</th><th className="p-2">GST %</th>
            </tr></thead>
            <tbody className="divide-y">
              {lines.map((l) => {
                const low = tooLow.includes(l)
                return (
                  <tr key={l.id}>
                    <td className="p-2">{what(l)}</td>
                    <td className="p-2 text-right tabular-nums text-muted-foreground">{formatQty(l.qtyReceived, unitOf(l))}</td>
                    <td className="p-2"><Input type="number" min={0} step="any" className={`h-9 w-28 ${low ? 'border-destructive' : ''}`} value={edit[l.id].qty} onChange={(e) => set(l.id, 'qty', e.target.value)} aria-label={`Quantity of ${what(l)}`} />
                      {low && <p className="mt-0.5 text-xs text-destructive">Not below {Number(l.qtyReceived) + Number(l.qtyShortClosed ?? 0)} (came / closed)</p>}</td>
                    <td className="p-2"><Input type="number" min={0} step="any" className="h-9 w-28" value={edit[l.id].unitPrice} onChange={(e) => set(l.id, 'unitPrice', e.target.value)} aria-label={`Rate of ${what(l)}`} /></td>
                    <td className="p-2"><Input type="number" min={0} max={100} step="any" className="h-9 w-20" value={edit[l.id].taxPct} onChange={(e) => set(l.id, 'taxPct', e.target.value)} aria-label={`GST of ${what(l)}`} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <FormField label="Why is the PO changed?" required>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer increased the order, vendor's new rate from 1 Jan" />
        </FormField>
      </div>
    </Modal>
  )
}
