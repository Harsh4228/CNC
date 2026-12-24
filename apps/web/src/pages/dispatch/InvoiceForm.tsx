import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { Section } from '@/components/sales/DocBlocks'
import { FormField } from '@/components/shared/FormField'
import { linesTable } from '@/components/shared/FormSection'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { cn, formatQty } from '@/lib/utils'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type NoteRow = { id: string; dnNo: string; status: string; customer?: { name?: string } | null; salesOrder?: { soNo?: string } | null }
type NoteDetail = { items?: { id?: string; qty: string | number; item?: { code?: string; name?: string } | null }[] }

const today = () => todayISO()

/** New invoice (/dispatch/invoices/new): from a dispatched note that has no invoice yet. Prices come from the sales order. */
export default function InvoiceForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Opened from a dispatch note (Invoice button there): that note is picked
  const [dnId, setDnId] = useState(() => new URLSearchParams(window.location.search).get('dnId') ?? '')
  // Blank GST rate = the company's default (Admin → Settings → Company rules → Invoicing)
  const [form, setForm] = useState({ invoiceDate: today(), dueDate: '', taxPct: '', discountAmount: '', notes: '' })
  const [error, setError] = useState<string | null>(null)

  const { data: notes } = useQuery({
    queryKey: ['invoice-notes'],
    queryFn: async () => {
      const [dn, inv] = await Promise.all([dispatchApi.getDispatchNotes({ pageSize: 200 }), dispatchApi.getInvoices({ pageSize: 500 })])
      const billed = new Set(((inv?.items ?? []) as { dnId?: string; status: string }[]).filter((i) => i.status !== 'CANCELLED').map((i) => i.dnId))
      return ((dn?.items ?? []) as NoteRow[]).filter((n) => ['DISPATCHED', 'DELIVERED'].includes(n.status) && !billed.has(n.id))
    },
  })
  const { data: note } = useQuery<NoteDetail>({
    queryKey: ['invoice-note', dnId],
    enabled: !!dnId,
    queryFn: () => dispatchApi.getDispatchNote(dnId),
  })

  const create = useMutation({
    mutationFn: () => {
      if (!dnId) throw new Error('Pick the dispatch note')
      return dispatchApi.createInvoice({
        dnId,
        invoiceDate: form.invoiceDate,
        // Blank = the customer's credit terms
        dueDate: form.dueDate || undefined,
        taxPct: form.taxPct === '' ? undefined : form.taxPct,
        discountAmount: form.discountAmount || 0,
        notes: form.notes || undefined,
      })
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['invoices'] }); toast({ title: 'Invoice created' }); navigate('/dispatch/invoices') },
    onError: (e: Error & { response?: { data?: { message?: string } } }) => setError(e?.response?.data?.message ?? e.message),
  })
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  return (
    <FormPage
      title="New invoice"
      description="Prices come from the sales order."
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Invoices', href: '/dispatch/invoices' }, { label: 'New' }]}
      backTo="/dispatch/invoices"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Create invoice"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
      <Section title="1. What are you billing?" hint="Pick a dispatch note that has gone out and has no invoice yet.">
      <div className="grid grid-cols-1 gap-4">
        <FormField label="Dispatch note" required hint={notes && !notes.length ? 'Nothing to invoice: dispatch the goods first.' : undefined}>
          <Select value={dnId || undefined} onValueChange={setDnId}>
            <SelectTrigger aria-label="Dispatch Note"><SelectValue placeholder="Pick the dispatch note" /></SelectTrigger>
            <SelectContent>
              {(notes ?? []).map((n) => <SelectItem key={n.id} value={n.id}>{n.dnNo} · {n.customer?.name ?? ''}{n.salesOrder?.soNo ? ` · ${n.salesOrder.soNo}` : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        {!!note?.items?.length && (
          <div className={linesTable.wrap}>
            <table className={linesTable.table}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={linesTable.th}>Item</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {note.items.map((l, i) => (
                  <tr key={l.id ?? i}>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-2"><span className="font-mono text-xs">{l.item?.code}</span> {l.item?.name}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatQty(l.qty, 'pcs')}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className={linesTable.footRow}>
                  <td className="px-3 py-2.5" />
                  <td className={linesTable.ft}>
                    Total
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{note.items.length} line{note.items.length === 1 ? '' : 's'}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{formatQty(note.items.reduce((s, l) => s + (Number(l.qty) || 0), 0), 'pcs')}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
      </Section>
      <Section title="2. Dates, tax and discount" hint="Leave a field blank to use your company default.">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Invoice date" required><DateInput value={form.invoiceDate} onChange={set('invoiceDate')} /></FormField>
        <FormField label="Due date" hint="Blank = the customer's credit terms"><DateInput value={form.dueDate} onChange={set('dueDate')} /></FormField>
        <FormField label="GST rate (%)" hint="Blank = your company's default rate"><Input type="number" min="0" max="100" step="0.01" value={form.taxPct} onChange={set('taxPct')} placeholder="Company default" /></FormField>
        <FormField label="Discount (₹)"><Input type="number" min="0" step="0.01" value={form.discountAmount} onChange={set('discountAmount')} placeholder="0" /></FormField>
        <FormField label="Notes" className="md:col-span-2" hint="Printed on the invoice"><Input value={form.notes} onChange={set('notes')} /></FormField>
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
      </div>
      </Section>
      </div>
    </FormPage>
  )
}
