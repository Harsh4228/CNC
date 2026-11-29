// Master → Outside work → Vendor rates: one item, every setup — what it costs in the shop (the ideal item), what each
// vendor asks for it (₹ per piece, days for a lot), and the default for new lots (shop, or the usual vendor). The lot
// planner uses these rates; the item's routing and Piece Cost stay ideal (all in the shop).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Truck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { masterApi, salesApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatCurrency } from '@/lib/utils'

const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message ?? 'Try again'

interface Rate { id: string; vendorId: string; vendorName: string; ratePerPiece: string; leadDays: number | null; notes: string | null }

/** The vendors of one setup and a line to add one */
function StepRates({ stepId, shopPerPiece, mayEdit, seeCost }: { stepId: string; shopPerPiece: number | null; mayEdit: boolean; seeCost: boolean }) {
  const qc = useQueryClient()
  const { data: rates = [] } = useQuery<Rate[]>({ queryKey: ['outside-rates', stepId], queryFn: () => masterApi.outsideRates(stepId) })
  const [vendorId, setVendorId] = useState('')
  const [rate, setRate] = useState('')
  const [days, setDays] = useState('')
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['outside-rates', stepId] }); void qc.invalidateQueries({ queryKey: ['outside-plan'] }) }
  const save = useMutation({
    mutationFn: () => masterApi.saveOutsideRate(stepId, { vendorId, ratePerPiece: Number(rate), leadDays: days === '' ? null : Number(days) }),
    onSuccess: () => { setVendorId(''); setRate(''); setDays(''); refresh() },
    onError: (e) => toast({ title: 'Could not save the rate', description: errMsg(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: (id: string) => masterApi.removeOutsideRate(id),
    onSuccess: refresh,
    onError: (e) => toast({ title: 'Could not remove it', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <div className="space-y-1.5">
      {rates.map(r => {
        const diff = shopPerPiece !== null ? shopPerPiece - Number(r.ratePerPiece) : null
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-background px-2 py-1 text-sm">
            <Truck className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="min-w-[8rem] flex-1 truncate font-medium">{r.vendorName}</span>
            {seeCost && <span className="tabular-nums">{formatCurrency(Number(r.ratePerPiece))}/pc</span>}
            <span className="text-xs text-muted-foreground">{r.leadDays != null ? `${r.leadDays} d` : 'days —'}</span>
            {seeCost && diff !== null && <span className={cn('text-xs font-semibold', diff >= 0 ? 'text-emerald-700' : 'text-red-600')}>{diff >= 0 ? `saves ${formatCurrency(diff)}` : `+${formatCurrency(-diff)}`}/pc</span>}
            {mayEdit && (
              <button type="button" aria-label={`Remove ${r.vendorName}`} className="text-muted-foreground hover:text-destructive" disabled={remove.isPending} onClick={() => remove.mutate(r.id)}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )
      })}
      {mayEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-52"><VendorCombobox addNew value={vendorId} onChange={setVendorId} placeholder="Add a vendor…" /></div>
          <Input type="number" min="0" step="0.01" value={rate} onChange={e => setRate(e.target.value)} placeholder="₹ / pc" className="h-9 w-24 text-right" />
          <Input type="number" min="0" step="1" value={days} onChange={e => setDays(e.target.value)} placeholder="days" className="h-9 w-20 text-right" />
          <Button size="sm" variant="outline" className="h-9" disabled={!vendorId || rate === '' || save.isPending} onClick={() => save.mutate()}><Plus className="mr-1 h-4 w-4" />Add</Button>
        </div>
      )}
      {!mayEdit && !rates.length && <p className="text-xs text-muted-foreground">No vendor rate yet.</p>}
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
  const q = Math.max(Number(qty) || 1, 1)
  const { data: cost } = useQuery({
    queryKey: ['item-cost', itemId, q, 'outside'],
    queryFn: () => salesApi.itemCost(itemId, { qty: q }),
    enabled: seeCost,
  })
  // Default for new lots: the routing step's own "sent outside" and its usual vendor
  const setDefault = useMutation({
    mutationFn: (v: { opId: string; outside: boolean; vendorId?: string | null; costPerPiece?: number | null }) =>
      masterApi.setStepOutside(routing!.id, v.opId, { outside: v.outside, vendorId: v.vendorId ?? null, costPerPiece: v.costPerPiece ?? null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['routing-full-bulk'] }) },
    onError: (e) => toast({ title: 'Could not save', description: errMsg(e), variant: 'destructive' }),
  })

  if (isLoading) return <LoadingSpinner />
  const ops: any[] = [...(routing?.operations ?? [])].sort((a, b) => a.sequence - b.sequence)
  if (!ops.length) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">This item has no setups yet — add them on its Routing tab first.</p>
  const lines: any[] = cost?.breakdown?.operations ?? []
  const shopPerPiece = (opId: string): number | null => {
    const l = lines.find((x) => x.routingOperationId === opId)
    return l && !l.isExternal ? l.setupCost + l.cycleCost + l.toolingCost + (l.otherCost ?? 0) : null
  }

  return (
    <Card>
      <CardHeader className="space-y-1 pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Truck className="h-4 w-4" />Vendor rates per setup
          {seeCost && (
            <label className="ml-auto flex items-center gap-2 text-xs font-normal text-muted-foreground">Shop cost for
              <Input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} className="h-8 w-20 text-right" />pcs
            </label>
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          What each vendor asks for a setup (₹ per piece, days for a lot), next to what it costs in your shop. The lot planner compares them when a lot comes.
          "New lots" is where the setup goes by default; each lot can still be changed in Plan a lot.
        </p>
      </CardHeader>
      <CardContent className="space-y-2">
        {ops.map(o => {
          const shop = shopPerPiece(o.id)
          const outsideOnly = o.workType === 'OUTSIDE'
          const byVendor = !!o.isExternal
          return (
            <div key={o.id} className="grid gap-3 rounded-lg border p-3 md:grid-cols-[14rem_9rem_1fr_12rem]">
              <div>
                <p className="font-semibold">Op {o.sequence} · {o.operation?.name ?? '—'}</p>
                <p className="text-xs text-muted-foreground">{outsideOnly ? 'Outside-only operation' : o.machineType ? `${o.machineType} machine` : o.workType === 'MANUAL' ? 'In-house hand work' : 'Machine'}</p>
              </div>
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">Shop cost / pc</p>
                <p className="font-semibold tabular-nums">{!seeCost ? '—' : shop !== null ? formatCurrency(shop) : '—'}</p>
              </div>
              <StepRates stepId={o.id} shopPerPiece={seeCost ? shop : null} mayEdit={mayEdit} seeCost={seeCost} />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">New lots</p>
                <label className="mt-1 flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4" checked={byVendor || outsideOnly} disabled={outsideOnly || !mayEdit || setDefault.isPending}
                    onChange={(e) => setDefault.mutate({ opId: o.id, outside: e.target.checked, vendorId: o.vendorId, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                  <span className={cn('text-xs font-semibold', byVendor || outsideOnly ? 'text-amber-800' : 'text-muted-foreground')}>{byVendor || outsideOnly ? 'Vendor' : 'Shop'}</span>
                </label>
                {(byVendor || outsideOnly) && (
                  <div className="mt-1">
                    <VendorCombobox addNew value={o.vendorId ?? ''} disabled={outsideOnly || !mayEdit || setDefault.isPending}
                      onChange={(v: string) => setDefault.mutate({ opId: o.id, outside: true, vendorId: v || null, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
