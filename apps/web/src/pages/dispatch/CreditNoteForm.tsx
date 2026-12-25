// New credit note (/dispatch/credit-notes/new?invoiceId=…): pick the invoice, the reason and, per invoice line,
// how many pieces and how much credit per piece. Goods reasons default to the invoice rate; a rate difference
// starts empty (type the reduction). The server re-checks every limit.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, linesTable } from '@/components/shared/FormSection'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { cn, formatCurrency } from '@/lib/utils'
import { CREDIT_REASONS, isGoodsReason, serverMessage, type CreditReason } from '@/lib/gstNotes'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

interface InvoiceOption { id: string; invNo: string; status: string; customer?: { name?: string } | null; totalAmount: string }
interface CreditLine {
  id: string; itemCode: string | null; itemName: string | null; unit: string | null; hsnCode: string | null
  qty: string; unitPrice: string; taxPct: number; amount: string; creditedQty: number; creditedAmount: number
}
interface Creditable { invoice: { id: string; invNo: string; customerName: string; interState: boolean }; lines: CreditLine[] }
interface Draft { on: boolean; qty: string; rate: string }

const today = () => todayISO()
const n = (v: unknown) => Number(v) || 0
const round2 = (v: number) => Math.round(v * 100) / 100

export default function CreditNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [invoiceId, setInvoiceId] = useState(params.get('invoiceId') ?? '')
  // Made from a customer return: only that return's pieces that are not replaced can be credited (checked on the server)
  const returnId = params.get('returnId')
  const [reason, setReason] = useState<CreditReason>('GOODS_RETURNED')
  const [noteDate, setNoteDate] = useState(today())
  const [notes, setNotes] = useState('')
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [error, setError] = useState<string | null>(null)

  const { data: invoiceOptions } = useQuery({
    queryKey: ['credit-note-invoices'],
    queryFn: async () => ((await dispatchApi.getInvoices({ pageSize: 500 }))?.items ?? []) as InvoiceOption[],
    select: (rows) => rows.filter(i => i.status !== 'DRAFT' && i.status !== 'CANCELLED'),
  })
  const { data: creditable, isLoading: linesLoading, error: linesError } = useQuery<Creditable>({
    queryKey: ['credit-note-lines', invoiceId],
    enabled: !!invoiceId,
    queryFn: () => dispatchApi.getCreditableLines(invoiceId),
  })

  // A new invoice or reason → fresh suggestions
  useEffect(() => { setDrafts({}) }, [invoiceId, reason])

  const goods = isGoodsReason(reason)
  const lines = useMemo(() => creditable?.lines ?? [], [creditable])
  const draftOf = (l: CreditLine): Draft => drafts[l.id] ?? {
    on: false,
    qty: goods ? String(Math.max(0, n(l.qty) - l.creditedQty)) : String(n(l.qty)),
    rate: goods ? String(n(l.unitPrice)) : '',
  }
  const setDraft = (l: CreditLine, patch: Partial<Draft>) => setDrafts(d => ({ ...d, [l.id]: { ...draftOf(l), ...patch } }))

  const chosen = lines.filter(l => draftOf(l).on)
  const subtotal = round2(chosen.reduce((s, l) => s + round2(n(draftOf(l).qty) * n(draftOf(l).rate)), 0))
  const tax = round2(chosen.reduce((s, l) => s + round2(n(draftOf(l).qty) * n(draftOf(l).rate)) * l.taxPct / 100, 0))

  const create = useMutation({
    mutationFn: () => {
      if (!invoiceId) throw new Error('Pick the invoice')
      if (!chosen.length) throw new Error('Tick at least one line to credit')
      return dispatchApi.createCreditNote({
        invoiceId, reason, noteDate, notes: notes || null, customerReturnId: returnId,
        lines: chosen.map(l => ({ invoiceItemId: l.id, qty: n(draftOf(l).qty), unitPrice: n(draftOf(l).rate) })),
      })
    },
    onSuccess: (r: { noteNo: string }) => {
      qc.invalidateQueries({ queryKey: ['credit-notes'] })
      toast({ title: `Credit note ${r.noteNo} saved as a draft`, description: 'Check it, then press Issue in the list.' })
      navigate('/dispatch/credit-notes')
    },
    onError: (e) => setError(serverMessage(e)),
  })

  return (
    <FormPage
      title="New Credit Note"
      description="Pick the invoice and the reason, then tick the lines to credit. Saved as a draft; issue it from the list."
      breadcrumbs={[{ label: 'Dispatch' }, { label: 'Credit Notes', href: '/dispatch/credit-notes' }, { label: 'New' }]}
      backTo="/dispatch/credit-notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Save draft"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="Credit note details">
          <FormSectionPart className="lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,1fr)]">
            <FormField label="Invoice" required hint={returnId ? 'The invoice of the returned goods' : 'Sent, part-paid or paid invoices'}>
              <Select value={invoiceId || undefined} onValueChange={setInvoiceId} disabled={!!returnId}>
                <SelectTrigger aria-label="Invoice"><SelectValue placeholder="Pick the invoice" /></SelectTrigger>
                <SelectContent>
                  {(invoiceOptions ?? []).map(i => (
                    <SelectItem key={i.id} value={i.id}>{i.invNo} · {i.customer?.name ?? ''} · {formatCurrency(n(i.totalAmount))}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Reason" required>
              <Select value={reason} onValueChange={(v) => setReason(v as CreditReason)}>
                <SelectTrigger aria-label="Reason"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(CREDIT_REASONS) as CreditReason[]).map(r => <SelectItem key={r} value={r}>{CREDIT_REASONS[r]}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Credit note date" required><DateInput value={noteDate} onChange={(e) => setNoteDate(e.target.value)} /></FormField>
            <FormField label="Notes" className="sm:col-span-2 lg:col-span-3"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. 12 pcs returned on LR 4471, bore oversize" /></FormField>
          </FormSectionPart>
        </FormSection>

        {invoiceId && (
          <section aria-label="Invoice lines to credit" className="space-y-2">
            <LinesHeader title="What is credited" hint={goods ? 'Tick each line to credit. The rate starts at the invoice rate.' : 'Tick each line and type the reduction per piece.'} />
            {linesLoading && <MachineLoader label="Loading invoice lines…" size="sm" />}
            {linesError && <p role="alert" className="text-sm text-destructive">{serverMessage(linesError)}</p>}
            {!linesLoading && !linesError && !lines.length && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">This invoice has no lines left to credit.</p>}
            {!!lines.length && (
              <div className={linesTable.wrap}>
                <table className={cn(linesTable.table, 'min-w-[760px]')}>
                  <thead>
                    <tr className={linesTable.headRow}>
                      <th className="w-10 px-3 py-2"><span className="sr-only">Credit this line</span></th>
                      <th className={linesTable.th}>Item</th>
                      <th className={cn(linesTable.th, 'text-right')}>Invoiced</th>
                      <th className={cn(linesTable.th, 'text-right')}>Already credited</th>
                      <th className={cn(linesTable.th, 'w-28 text-right')}>Qty</th>
                      <th className={cn(linesTable.th, 'w-32 text-right')}>{goods ? 'Rate (₹/pc)' : 'Credit per piece (₹)'}</th>
                      <th className={cn(linesTable.th, 'w-32 text-right')}>Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {lines.map(l => {
                      const d = draftOf(l)
                      const label = `${l.itemCode ?? ''} ${l.itemName ?? ''}`.trim()
                      return (
                        <tr key={l.id} className={d.on ? 'bg-primary/5' : undefined}>
                          <td className="px-3 py-2 align-top"><span className="inline-block pt-2"><Checkbox checked={d.on} onCheckedChange={(v) => setDraft(l, { on: v === true })} aria-label={`Credit ${label}`} /></span></td>
                          <td className={linesTable.td}><span className="font-mono text-xs">{l.itemCode}</span> {l.itemName}<p className="text-xs text-muted-foreground">GST {l.taxPct}%</p></td>
                          <td className={cn(linesTable.td, 'text-right tabular-nums')}>{n(l.qty)} × {formatCurrency(n(l.unitPrice))}</td>
                          <td className={cn(linesTable.td, 'text-right tabular-nums text-xs')}>{l.creditedQty ? `${l.creditedQty} pcs · ` : ''}{formatCurrency(l.creditedAmount)}</td>
                          <td className={linesTable.td}><Input type="number" min={0} step="any" className="h-9 text-right tabular-nums" disabled={!d.on} value={d.qty} onChange={(e) => setDraft(l, { qty: e.target.value })} aria-label={`Quantity of ${label}`} /></td>
                          <td className={linesTable.td}><Input type="number" min={0} step="0.01" className="h-9 text-right tabular-nums" disabled={!d.on} value={d.rate} placeholder={goods ? '' : 'e.g. 5'} onChange={(e) => setDraft(l, { rate: e.target.value })} aria-label={`Credit per piece of ${label}`} /></td>
                          <td className={cn(linesTable.td, 'text-right tabular-nums')}><span className="inline-block pt-2">{d.on ? formatCurrency(round2(n(d.qty) * n(d.rate))) : '—'}</span></td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr className={linesTable.footRow}>
                      <td className="px-3 py-2.5" />
                      <td className={linesTable.ft}>
                        Total
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{chosen.length} of {lines.length} line{lines.length === 1 ? '' : 's'} ticked</span>
                      </td>
                      <td colSpan={4} className={cn(linesTable.ft, 'text-right text-xs font-normal text-muted-foreground')}>
                        Taxable <span className="tabular-nums text-foreground">{formatCurrency(subtotal)}</span> + {creditable?.invoice.interState ? 'IGST' : 'CGST + SGST'} <span className="tabular-nums text-foreground">{formatCurrency(tax)}</span>
                      </td>
                      <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{formatCurrency(round2(subtotal + tax))}</td>
                    </tr>
                  </tfoot>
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
