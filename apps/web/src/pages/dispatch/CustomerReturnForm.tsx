// Receive a customer return (/dispatch/customer-returns/new): pick the dispatch note the goods went out on, then
// how many of each line came back and why. The decision (stock / rework / scrap, replace / credit) comes after
// inspection, on the return's own page.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

interface NoteOption { id: string; dnNo: string; status: string; dispatchDate: string | null; customer?: { name?: string } | null }
interface Returnable {
  dispatchNote: { dnNo: string; customerName: string }
  complaints: { id: string; complaintNo: string; description: string }[]
  lines: { id: string; itemCode: string; itemName: string; unit: string | null; qty: number; returnedQty: number }[]
}
const NONE = 'NONE'
const today = () => new Date().toISOString().slice(0, 10)

export default function CustomerReturnForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [dnId, setDnId] = useState('')
  const [complaintId, setComplaintId] = useState('')
  const [receivedAt, setReceivedAt] = useState(today())
  const [customerRef, setCustomerRef] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [notes, setNotes] = useState('')
  const [qty, setQty] = useState<Record<string, string>>({})
  const [reason, setReason] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  const { data: dnOptions } = useQuery({
    queryKey: ['return-dispatch-notes'],
    queryFn: async () => ((await dispatchApi.getDispatchNotes({ pageSize: 300 }))?.items ?? []) as NoteOption[],
    select: (rows) => rows.filter(n => n.status === 'DISPATCHED' || n.status === 'DELIVERED'),
  })
  const { data: returnable, isLoading } = useQuery<Returnable>({
    queryKey: ['returnable-lines', dnId],
    enabled: !!dnId,
    queryFn: () => dispatchApi.getReturnableLines(dnId),
  })
  const lines = useMemo(() => returnable?.lines ?? [], [returnable])
  const entered = lines.filter(l => Number(qty[l.id]) > 0)

  const create = useMutation({
    mutationFn: () => {
      if (!dnId) throw new Error('Pick the dispatch note')
      if (!entered.length) throw new Error('Enter how many pieces came back')
      return dispatchApi.createCustomerReturn({
        dnId, complaintId: complaintId || null, receivedAt, customerRef: customerRef || null, vehicleNo: vehicleNo || null, notes: notes || null,
        lines: entered.map(l => ({ dispatchItemId: l.id, qty: Number(qty[l.id]), reason: reason[l.id] || null })),
      })
    },
    onSuccess: (r: { id: string; returnNo: string }) => {
      qc.invalidateQueries({ queryKey: ['customer-returns'] })
      toast({ title: `Return ${r.returnNo} received`, description: 'Inspect the pieces, then decide here.' })
      navigate(`/dispatch/customer-returns/${r.id}`)
    },
    onError: (e) => setError(serverMessage(e)),
  })

  return (
    <FormPage
      title="Receive Customer Return"
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Customer Returns', href: '/dispatch/customer-returns' }, { label: 'Receive' }]}
      backTo="/dispatch/customer-returns"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Receive"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Dispatch note the goods went out on" required className="md:col-span-2">
          <Select value={dnId || undefined} onValueChange={(v) => { setDnId(v); setQty({}); setReason({}); setComplaintId('') }}>
            <SelectTrigger aria-label="Dispatch note"><SelectValue placeholder="Pick the dispatch note" /></SelectTrigger>
            <SelectContent>
              {(dnOptions ?? []).map(n => <SelectItem key={n.id} value={n.id}>{n.dnNo} · {n.customer?.name ?? ''}{n.dispatchDate ? ` · ${formatDate(n.dispatchDate)}` : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Received on" required><Input type="date" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} /></FormField>
        <FormField label="Customer's rejection note / challan no."><Input value={customerRef} maxLength={100} onChange={(e) => setCustomerRef(e.target.value)} /></FormField>
        <FormField label="Vehicle no."><Input value={vehicleNo} maxLength={50} onChange={(e) => setVehicleNo(e.target.value)} /></FormField>
        <FormField label="Complaint" hint="Optional: the customer complaint this return answers">
          <Select value={complaintId || NONE} onValueChange={(v) => setComplaintId(v === NONE ? '' : v)} disabled={!returnable?.complaints.length}>
            <SelectTrigger aria-label="Complaint"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No complaint</SelectItem>
              {(returnable?.complaints ?? []).map(c => <SelectItem key={c.id} value={c.id}>{c.complaintNo} · {c.description.slice(0, 60)}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>

        {dnId && (
          <div className="md:col-span-2">
            {isLoading && <MachineLoader label="Loading the dispatch note…" size="sm" />}
            {!!lines.length && (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[620px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="p-2">Item</th><th className="p-2 text-right">Dispatched</th><th className="p-2 text-right">Back already</th>
                      <th className="p-2">Came back now</th><th className="p-2">Why (customer's words)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {lines.map(l => {
                      const left = Math.max(0, l.qty - l.returnedQty)
                      const label = `${l.itemCode} ${l.itemName}`
                      return (
                        <tr key={l.id}>
                          <td className="p-2"><span className="font-mono text-xs">{l.itemCode}</span> {l.itemName}</td>
                          <td className="p-2 text-right tabular-nums">{l.qty} {l.unit ?? ''}</td>
                          <td className="p-2 text-right tabular-nums">{l.returnedQty || '—'}</td>
                          <td className="p-2"><Input type="number" min={0} max={left} step="any" className="h-9 w-24" disabled={!left} value={qty[l.id] ?? ''} placeholder="0"
                            onChange={(e) => setQty(q => ({ ...q, [l.id]: e.target.value }))} aria-label={`Pieces of ${label} back`} /></td>
                          <td className="p-2"><Input className="h-9 min-w-48" maxLength={1000} value={reason[l.id] ?? ''} placeholder="e.g. bore 20.06, oversize"
                            onChange={(e) => setReason(r => ({ ...r, [l.id]: e.target.value }))} aria-label={`Reason for ${label}`} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <FormField label="Notes" className="md:col-span-2"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></FormField>
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
      </div>
    </FormPage>
  )
}
