// Return to supplier (purchase return) for raw material: from a lot of accepted stock (stock goes down) or the quantity
// a GRN rejected (it never entered stock). Makes the return challan and opens it to print.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { ReturnHeaderFields, emptyReturnHeader, returnHeaderBody, type ReturnHeaderState } from '@/components/production/board/ReturnToCustomerDialog'
import { storesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatQty } from '@/lib/utils'

/** lot: a raw material lot · grnReject: material rejected on a GRN · inwardReject: items rejected on an inward / GRN item line
 *  (`toCustomer`: the customer's own items go back to them) */
export type SupplierReturnSource = { kind: 'lot' | 'grnReject' | 'inwardReject'; id: string; label: string; max: number; unit?: string | null; toCustomer?: boolean }

export function SupplierReturnDialog({ source, onClose }: { source: SupplierReturnSource | null; onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [qty, setQty] = useState('')
  const [head, setHead] = useState<ReturnHeaderState>(emptyReturnHeader)
  const send = useMutation({
    mutationFn: () => {
      const body = { ...returnHeaderBody(head), qty: Number(qty) }
      return source!.kind === 'lot' ? storesApi.returnMaterialLotToSupplier(source!.id, body)
        : source!.kind === 'inwardReject' ? storesApi.returnInwardRejects(source!.id, body)
        : storesApi.returnGrnRejects(source!.id, body)
    },
    onSuccess: (r: { id: string; returnNo: string; qty: number }) => {
      for (const k of ['material-lots', 'grn', 'goods-receipts', 'material-returns', 'stock-ledger', 'rejected-stock', 'item-receipts']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.qty} go back to the ${source?.toCustomer ? 'customer' : 'supplier'} on ${r.returnNo}`, description: 'Opening the challan to print.' })
      setQty(''); setHead(emptyReturnHeader()); onClose()
      navigate(`/dispatch/return-challans/${r.id}/print`)
    },
    onError: (e: unknown) => toast({ title: 'Could not make the return challan', description: apiMessage(e), variant: 'destructive' }),
  })
  const max = source?.max ?? 0
  return (
    <Modal open={!!source} onOpenChange={(o) => { if (!o) onClose() }} title={source?.toCustomer ? 'Return rejected to customer' : 'Return to supplier (purchase return)'}
      description={source ? `${source.label} · ${formatQty(max, source.unit ?? undefined)} can go back` : ''}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => send.mutate()} disabled={send.isPending || !(Number(qty) > 0) || Number(qty) > max || head.reason.trim().length < 3}>
          {send.isPending ? 'Making challan…' : 'Make return challan'}
        </Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Quantity going back" required hint={source?.kind === 'lot' ? 'Leaves our stock now' : 'Rejected at the gate: it never entered stock'}>
          <div className="flex gap-2">
            <Input type="number" min={0} max={max} value={qty} onChange={(e) => setQty(e.target.value)} className="h-10 w-40 text-lg font-semibold" />
            <Button type="button" variant="ghost" onClick={() => setQty(String(max))}>All</Button>
          </div>
        </FormField>
        <ReturnHeaderFields value={head} onChange={setHead} />
      </div>
    </Modal>
  )
}
