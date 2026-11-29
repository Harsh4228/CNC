// Master → Outside work, one item: every setup with what it costs in the shop (the ideal item, from Piece Cost) and,
// when sent to a vendor for now, the vendor and the vendor's cost per piece. Tick a setup to send it out; it saves at
// once. The ideal item and its piece cost stay as they are (every setup costed in the shop): this screen only decides
// where the work goes now and shows what that costs. How long the vendor takes is set when the lot is made.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { masterApi, salesApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatCurrency } from '@/lib/utils'

const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message ?? 'Try again'

function CostInput({ value, disabled, onSave }: { value: unknown; disabled: boolean; onSave: (v: number | null) => void }) {
  const shown = value == null || value === '' ? '' : String(Number(value))
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    if (draft === shown) return
    onSave(draft.trim() === '' ? null : Number(draft))
  }
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
      <Input type="number" min="0" step="0.01" value={draft} disabled={disabled} placeholder="per piece"
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        className="h-9 w-28 pl-6 text-right tabular-nums" />
    </div>
  )
}

export function ItemOutsidePanel({ itemId }: { itemId: string }) {
  const qc = useQueryClient()
  const { canEdit, can } = usePermissions()
  const mayEdit = canEdit('master/routings')
  const seeCost = can('costing.view')
  const [qty, setQty] = useState('100')
  const { data: routing, isLoading } = useQuery({
    queryKey: ['routing-full-bulk', 'item-outside', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
  })
  // Each setup's cost in the shop: the ideal item's piece cost, per step
  const q = Math.max(Number(qty) || 1, 1)
  const { data: cost } = useQuery({
    queryKey: ['item-cost', itemId, q, 'outside'],
    queryFn: () => salesApi.itemCost(itemId, { qty: q }),
    enabled: seeCost,
  })
  const save = useMutation({
    mutationFn: (v: { opId: string; outside: boolean; vendorId?: string | null; costPerPiece?: number | null }) =>
      masterApi.setStepOutside(routing!.id, v.opId, { outside: v.outside, vendorId: v.vendorId ?? null, costPerPiece: v.costPerPiece ?? null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      void qc.invalidateQueries({ queryKey: ['item-cost', itemId] })
    },
    onError: (e) => toast({ title: 'Could not save', description: errMsg(e), variant: 'destructive' }),
  })

  if (isLoading) return <LoadingSpinner />
  const ops: any[] = [...(routing?.operations ?? [])].sort((a, b) => a.sequence - b.sequence)
  if (!ops.length) {
    return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">This item has no setups yet — add them on its Routing tab first.</p>
  }
  const lines: any[] = cost?.breakdown?.operations ?? []
  const shopCost = (opId: string): number | null => {
    const l = lines.find((x) => x.routingOperationId === opId)
    if (!l) return null
    return l.isExternal ? null : l.setupCost + l.cycleCost + l.toolingCost + (l.otherCost ?? 0)
  }
  const isOut = (o: any) => !!o.isExternal && o.workType !== 'OUTSIDE'
  const outsideOnly = (o: any) => o.workType === 'OUTSIDE'
  const vendorOf = (o: any) => (Number(o.externalRate) || 0)
  // The steps' cost: all in the shop (ideal) and with today's choices
  const ideal = ops.reduce((s, o) => s + (outsideOnly(o) ? vendorOf(o) : shopCost(o.id) ?? 0), 0)
  const now = ops.reduce((s, o) => s + (outsideOnly(o) || isOut(o) ? vendorOf(o) : shopCost(o.id) ?? 0), 0)
  const sent = ops.filter(isOut)

  return (
    <Card>
      <CardHeader className="space-y-2 pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Truck className="h-4 w-4" />Where each setup is done
          <span className="text-sm font-normal text-muted-foreground">
            {sent.length ? `${sent.length} of ${ops.length} setups at a vendor now` : 'All setups in the shop'}
          </span>
          {seeCost && (
            <label className="ml-auto flex items-center gap-2 text-xs font-normal text-muted-foreground">Costed for
              <Input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} className="h-8 w-20 text-right" />pcs
            </label>
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          The item's routing and its Piece Cost stay ideal — every setup costed in your shop. Here you choose which setups a vendor does now and
          at what price per piece; compare it with the shop cost to agree the vendor's price. Saved at once. How long the vendor takes is set when the lot is made.
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Setup</th>
                {seeCost && <th className="px-3 py-2 text-right font-medium" title="What this setup costs per piece in your shop: machine time (with setup) + tools + other cost">Shop cost / pc</th>}
                <th className="w-24 px-3 py-2 font-medium">Vendor now</th>
                <th className="px-3 py-2 font-medium">Vendor</th>
                <th className="px-3 py-2 text-right font-medium">Vendor cost / pc</th>
                {seeCost && <th className="px-3 py-2 text-right font-medium" title="Shop cost − vendor cost: what sending it out saves (red = costs more)">Difference</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {ops.map((o) => {
                const fixed = outsideOnly(o)
                const out = fixed || isOut(o)
                const busy = save.isPending && save.variables?.opId === o.id
                const shop = shopCost(o.id)
                const diff = out && shop !== null && o.externalRate != null ? shop - vendorOf(o) : null
                return (
                  <tr key={o.id} className={cn(out && 'bg-amber-50/50')}>
                    <td className="px-3 py-2">
                      <span className="font-semibold">Op {o.sequence}</span> · {o.operation?.name ?? '—'}
                      <span className="ml-1 text-xs text-muted-foreground">{fixed ? '(outside-only operation)' : o.machineType ? `(${o.machineType})` : o.workType === 'MANUAL' ? '(in-house)' : ''}</span>
                    </td>
                    {seeCost && <td className="px-3 py-2 text-right tabular-nums">{shop !== null ? formatCurrency(shop) : <span className="text-muted-foreground">—</span>}</td>}
                    <td className="px-3 py-2">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" className="h-4 w-4" checked={out} disabled={fixed || !mayEdit || busy}
                          onChange={(e) => save.mutate({ opId: o.id, outside: e.target.checked, vendorId: o.vendorId, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                        <span className={cn('text-xs font-semibold', out ? 'text-amber-800' : 'text-muted-foreground')}>{out ? 'Vendor' : 'Shop'}</span>
                      </label>
                    </td>
                    <td className="px-3 py-2">
                      {out ? (
                        <div className="w-60 max-w-full">
                          <VendorCombobox addNew value={o.vendorId ?? ''} disabled={fixed || !mayEdit || busy}
                            onChange={(v: string) => save.mutate({ opId: o.id, outside: true, vendorId: v || null, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                        </div>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {out ? (
                        <div className="flex justify-end">
                          <CostInput value={o.externalRate} disabled={fixed || !mayEdit || busy}
                            onSave={(v) => save.mutate({ opId: o.id, outside: true, vendorId: o.vendorId, costPerPiece: v })} />
                        </div>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </td>
                    {seeCost && (
                      <td className={cn('px-3 py-2 text-right tabular-nums', diff === null ? 'text-muted-foreground' : diff >= 0 ? 'text-emerald-700' : 'text-red-600')}>
                        {diff === null ? '—' : `${diff >= 0 ? 'saves ' : 'costs '}${formatCurrency(Math.abs(diff))}`}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
            {seeCost && cost && (
              <tfoot className="border-t-2 bg-muted/30 text-sm font-semibold">
                <tr>
                  <td className="px-3 py-2">Setups per piece</td>
                  <td className="px-3 py-2 text-right tabular-nums" title="Ideal: every setup in the shop">{formatCurrency(ideal)}</td>
                  <td className="px-3 py-2 text-xs font-normal text-muted-foreground" colSpan={2}>ideal (all in shop) → with today's vendors</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(now)}</td>
                  <td className={cn('px-3 py-2 text-right tabular-nums', ideal - now >= 0 ? 'text-emerald-700' : 'text-red-600')}>
                    {sent.length ? `${ideal - now >= 0 ? 'saves ' : 'costs '}${formatCurrency(Math.abs(ideal - now))}` : '—'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {seeCost && cost && <p className="px-3 py-2 text-xs text-muted-foreground">Material, scrap and margin are the same either way (see the item's Piece Cost).</p>}
      </CardContent>
    </Card>
  )
}
