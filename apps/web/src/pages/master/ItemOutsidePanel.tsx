// Item → Outside: every setup of the routing in one list. Tick a setup to send it to a vendor, pick the vendor and the
// vendor's cost per piece; it saves at once. The vendor cost is charged in Piece Cost ("Outsourced processes") and in
// quotes, so it comes off the margin. How long the vendor takes depends on the lot size: set when the lot is made.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'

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
        className="h-9 w-32 pl-6 text-right tabular-nums" />
    </div>
  )
}

export function ItemOutsidePanel({ itemId }: { itemId: string }) {
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const mayEdit = canEdit('master/routings')
  const { data: routing, isLoading } = useQuery({
    queryKey: ['routing-full-bulk', 'item-outside', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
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
    return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No setups yet — add them on the Routing tab first.</p>
  }
  const outside = ops.filter((o) => o.isExternal || o.workType === 'OUTSIDE')
  const total = outside.reduce((s, o) => s + (Number(o.externalRate) || 0), 0)

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Truck className="h-4 w-4" />Outside work
          <span className="text-sm font-normal text-muted-foreground">
            {outside.length ? `${outside.length} of ${ops.length} setups at a vendor · ₹${Math.round(total * 100) / 100} per piece` : 'All setups done in the shop'}
          </span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Tick a setup to send it to a vendor and enter the vendor's cost per piece — it saves at once. The vendor cost is part of the
          Piece Cost (Outsourced processes) and quotes, so it comes off your margin. How long the vendor takes is set when the lot is made.
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-24 px-3 py-2 font-medium">Outside</th>
                <th className="px-3 py-2 font-medium">Setup</th>
                <th className="px-3 py-2 font-medium">Vendor</th>
                <th className="px-3 py-2 text-right font-medium">Vendor cost / piece</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {ops.map((o) => {
                const isOut = !!(o.isExternal || o.workType === 'OUTSIDE')
                const busy = save.isPending && save.variables?.opId === o.id
                return (
                  <tr key={o.id} className={cn(isOut && 'bg-amber-50/50')}>
                    <td className="px-3 py-2">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" className="h-4 w-4" checked={isOut} disabled={!mayEdit || busy}
                          onChange={(e) => save.mutate({ opId: o.id, outside: e.target.checked, vendorId: o.vendorId, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                        <span className={cn('text-xs font-semibold', isOut ? 'text-amber-800' : 'text-muted-foreground')}>{isOut ? 'Vendor' : 'Shop'}</span>
                      </label>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-semibold">Op {o.sequence}</span> · {o.operation?.name ?? '—'}
                      {!isOut && o.machineType && <span className="ml-1 text-xs text-muted-foreground">({o.machineType})</span>}
                    </td>
                    <td className="px-3 py-2">
                      {isOut ? (
                        <div className="w-64 max-w-full">
                          <VendorCombobox addNew value={o.vendorId ?? ''} disabled={!mayEdit || busy}
                            onChange={(v: string) => save.mutate({ opId: o.id, outside: true, vendorId: v || null, costPerPiece: o.externalRate == null ? null : Number(o.externalRate) })} />
                        </div>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {isOut ? (
                        <div className="flex justify-end">
                          <CostInput value={o.externalRate} disabled={!mayEdit || busy}
                            onSave={(v) => save.mutate({ opId: o.id, outside: true, vendorId: o.vendorId, costPerPiece: v })} />
                        </div>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
