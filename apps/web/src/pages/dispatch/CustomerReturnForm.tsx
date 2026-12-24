// Receive a customer return (/dispatch/customer-returns/new): pick the dispatch note the goods went out on, then
// how many of each line came back and why. The decision (stock / rework / scrap, replace / credit) comes after
// inspection, on the return's own page.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, linesTable } from '@/components/shared/FormSection'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { cn, formatDate, formatQty } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

interface NoteOption { id: string; dnNo: string; status: string; dispatchDate: string | null; customer?: { name?: string } | null }
interface Returnable {
  dispatchNote: { dnNo: string; customerName: string }
  complaints: { id: string; complaintNo: string; description: string }[]
  lines: { id: string; itemCode: string; itemName: string; unit: string | null; qty: number; returnedQty: number }[]
}
const NONE = 'NONE'
const today = () => todayISO()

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
      description="Pick the dispatch note the goods went out on, then how many of each came back and why."
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Customer Returns', href: '/dispatch/customer-returns' }, { label: 'Receive' }]}
      backTo="/dispatch/customer-returns"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Receive"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="Return details">
          <FormSectionPart className="lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)_minmax(0,2fr)]">
            <FormField label="Dispatch note the goods went out on" required>
              <Select value={dnId || undefined} onValueChange={(v) => { setDnId(v); setQty({}); setReason({}); setComplaintId('') }}>
                <SelectTrigger aria-label="Dispatch note"><SelectValue placeholder="Pick the dispatch note" /></SelectTrigger>
                <SelectContent>
                  {(dnOptions ?? []).map(n => <SelectItem key={n.id} value={n.id}>{n.dnNo} · {n.customer?.name ?? ''}{n.dispatchDate ? ` · ${formatDate(n.dispatchDate)}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Received on" required><DateInput value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} /></FormField>
            <FormField label="Complaint" hint="Optional: the customer complaint this return answers">
              <Select value={complaintId || NONE} onValueChange={(v) => setComplaintId(v === NONE ? '' : v)} disabled={!returnable?.complaints.length}>
                <SelectTrigger aria-label="Complaint"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No complaint</SelectItem>
                  {(returnable?.complaints ?? []).map(c => <SelectItem key={c.id} value={c.id}>{c.complaintNo} · {c.description.slice(0, 60)}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          </FormSectionPart>
          <FormSectionPart title="How it came" className="lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,3fr)]">
            <FormField label="Customer's rejection note / challan no."><Input value={customerRef} maxLength={100} className="font-mono" onChange={(e) => setCustomerRef(e.target.value)} /></FormField>
            <FormField label="Vehicle no."><Input value={vehicleNo} maxLength={50} placeholder="GJ-03-AB-1234" className="font-mono" onChange={(e) => setVehicleNo(e.target.value)} /></FormField>
            <FormField label="Notes"><Input value={notes} maxLength={2000} placeholder="Anything the store should know about this return…" onChange={(e) => setNotes(e.target.value)} /></FormField>
          </FormSectionPart>
        </FormSection>

        {dnId && (
          <section aria-label="What came back" className="space-y-2">
            <LinesHeader title="What came back" hint="Enter the pieces that came back now. What happens to them is decided after inspection." />
            {isLoading && <MachineLoader label="Loading the dispatch note…" size="sm" />}
            {!isLoading && !lines.length && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">This dispatch note has no lines.</p>}
            {!!lines.length && (
              <div className={linesTable.wrap}>
                <table className={cn(linesTable.table, 'min-w-[720px]')}>
                  <thead>
                    <tr className={linesTable.headRow}>
                      <th className="w-10 px-3 py-2 font-medium">#</th>
                      <th className={linesTable.th}>Item</th>
                      <th className={cn(linesTable.th, 'w-28 text-right')}>Dispatched</th>
                      <th className={cn(linesTable.th, 'w-28 text-right')}>Back already</th>
                      <th className={cn(linesTable.th, 'w-32 text-right')}>Came back now</th>
                      <th className={linesTable.th}>Why (customer's words)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {lines.map((l, i) => {
                      const left = Math.max(0, l.qty - l.returnedQty)
                      const label = `${l.itemCode} ${l.itemName}`
                      return (
                        <tr key={l.id}>
                          <td className="px-3 py-2 align-top text-xs text-muted-foreground"><span className="inline-block pt-2.5">{i + 1}</span></td>
                          <td className={linesTable.td}><span className="inline-block pt-2"><span className="font-mono text-xs">{l.itemCode}</span> {l.itemName}</span></td>
                          <td className={cn(linesTable.td, 'text-right tabular-nums')}><span className="inline-block pt-2">{l.qty} {l.unit ?? ''}</span></td>
                          <td className={cn(linesTable.td, 'text-right tabular-nums')}><span className="inline-block pt-2">{l.returnedQty || '—'}</span></td>
                          <td className={linesTable.td}><Input type="number" min={0} max={left} step="any" className="h-9 text-right tabular-nums" disabled={!left} value={qty[l.id] ?? ''} placeholder="0"
                            onChange={(e) => setQty(q => ({ ...q, [l.id]: e.target.value }))} aria-label={`Pieces of ${label} back`} /></td>
                          <td className={linesTable.td}><Input className="h-9 min-w-48" maxLength={1000} value={reason[l.id] ?? ''} placeholder="e.g. bore 20.06, oversize"
                            onChange={(e) => setReason(r => ({ ...r, [l.id]: e.target.value }))} aria-label={`Reason for ${label}`} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {(() => {
                    // Per unit (pieces and kg are never added together)
                    const byUnit = new Map<string, { sent: number; back: number; now: number }>()
                    lines.forEach(l => {
                      const u = l.unit ?? 'pcs'
                      const t = byUnit.get(u) ?? { sent: 0, back: 0, now: 0 }
                      t.sent += l.qty; t.back += l.returnedQty; t.now += Number(qty[l.id]) || 0
                      byUnit.set(u, t)
                    })
                    const totals = [...byUnit.entries()]
                    const cell = (pick: (t: { sent: number; back: number; now: number }) => number, tone = '') =>
                      <div className="space-y-0.5">{totals.map(([u, t]) => <div key={u} className={cn('tabular-nums', tone)}>{formatQty(pick(t), u)}</div>)}</div>
                    return (
                      <tfoot>
                        <tr className={linesTable.footRow}>
                          <td className="px-3 py-2.5" />
                          <td className={linesTable.ft}>
                            Total
                            <span className="ml-2 text-xs font-normal text-muted-foreground">{entered.length} of {lines.length} line{lines.length === 1 ? '' : 's'} coming back</span>
                          </td>
                          <td className={cn(linesTable.ft, 'text-right')}>{cell(t => t.sent)}</td>
                          <td className={cn(linesTable.ft, 'text-right')}>{cell(t => t.back, 'text-muted-foreground')}</td>
                          <td className={cn(linesTable.ft, 'text-right')}>{cell(t => t.now, 'text-red-700 dark:text-red-400')}</td>
                          <td />
                        </tr>
                      </tfoot>
                    )
                  })()}
                </table>
              </div>
            )}
          </section>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </FormPage>
  )
}
