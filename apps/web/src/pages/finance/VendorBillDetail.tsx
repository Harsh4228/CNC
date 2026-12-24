// One vendor bill (/finance/ap/:id): what it was for, what we paid, what debit notes and the vendor's credit took off,
// and what we still owe. Record a payment here; cancel a bill entered by mistake (only while nothing is on it).
// Debit notes are made in Purchase → Debit notes, picking this bill.
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { financeApi, type PaymentMode } from '@/lib/api/dispatch'
import { errorText } from '@/lib/errors'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import { PAYMENT_MODES, todayInput } from '@/components/finance/money'
import { VendorCreditDialog } from '@/components/finance/VendorCreditDialog'
import { DateInput } from '@/components/ui/date-input'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

function Tile({ label, value, tone }: { label: string; value: string; tone: 'slate' | 'green' | 'amber' | 'red' | 'emerald' }) {
  const tones = {
    slate: 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-100',
    green: 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300',
    amber: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
    red: 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  }
  return (
    <div className={cn('rounded-lg border p-3', tones[tone])}>
      <p className="text-xs font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
    </div>
  )
}

export default function VendorBillDetail() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('finance.edit')
  const { data: bill, isLoading, error, refetch } = useQuery({ queryKey: ['vendor-bill', id], queryFn: () => financeApi.getVendorBill(id), enabled: !!id })
  const [payOpen, setPayOpen] = useState(false)
  const [pay, setPay] = useState({ amount: '', paymentDate: todayInput(), paymentMode: 'NEFT' as PaymentMode, referenceNo: '', notes: '' })
  const [cancelOpen, setCancelOpen] = useState(false)
  const [creditOf, setCreditOf] = useState<string | null>(null)

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['vendor-bill', id] })
    void qc.invalidateQueries({ queryKey: ['payables'] })
    void qc.invalidateQueries({ queryKey: ['vendor-credits'] })
  }
  const payIt = useMutation({
    mutationFn: () => financeApi.payVendorBill(id, {
      amount: Number(pay.amount), paymentDate: pay.paymentDate, paymentMode: pay.paymentMode,
      referenceNo: pay.referenceNo.trim() || undefined, notes: pay.notes.trim() || undefined,
    }),
    onSuccess: () => { toast({ title: 'Payment recorded' }); setPayOpen(false); refresh() },
    onError: (e) => toast({ title: 'Not recorded', description: errorText(e), variant: 'destructive' }),
  })
  const cancelIt = useMutation({
    mutationFn: () => financeApi.cancelVendorBill(id),
    onSuccess: () => { toast({ title: 'Vendor bill cancelled' }); setCancelOpen(false); refresh() },
    onError: (e) => toast({ title: 'Not cancelled', description: errorText(e), variant: 'destructive' }),
  })

  if (isLoading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
  if (error || !bill) {
    return (
      <div role="alert" className="space-y-2 py-12 text-center text-sm text-destructive">
        <p>{error ? errorText(error) ?? 'Could not load the bill' : 'Vendor bill not found'}</p>
        <Button variant="outline" size="sm" onClick={() => { void refetch() }}>Try again</Button>
      </div>
    )
  }

  const open = bill.status === 'OPEN' || bill.status === 'PARTIALLY_PAID'
  const paid = Number(bill.paidAmount), debited = Number(bill.debitedAmount), adjusted = Number(bill.adjustedAmount)
  const canCancel = bill.status !== 'CANCELLED' && paid === 0 && debited === 0 && adjusted === 0 && bill.creditMoves.length === 0
  const openPay = () => { setPay(p => ({ ...p, amount: String(Math.max(0, bill.balanceDue)), paymentDate: todayInput(), referenceNo: '', notes: '' })); setPayOpen(true) }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Bill ${bill.vendorBillNo}`}
        description={`${bill.vendorName} · our no. ${bill.billNo}`}
        breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Payable', href: '/finance/ap' }, { label: bill.vendorBillNo }]}
        backHref="/finance/ap"
        actions={canEdit ? (
          <>
            {open && bill.balanceDue > 0 && <Button onClick={openPay}>Record payment</Button>}
            {bill.balanceDue < 0 && <Button variant="outline" onClick={() => setCreditOf(bill.vendorId)}>Use or receive what they owe</Button>}
            {canCancel && <Button variant="outline" onClick={() => setCancelOpen(true)}>Cancel bill</Button>}
          </>
        ) : undefined}
      />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge status={bill.status} />
        <span>Bill date {formatDate(bill.billDate)}</span>
        <span className={cn(bill.isOverdue && 'font-medium text-red-600')}>Due {bill.dueDate ? formatDate(bill.dueDate) : '—'}{bill.isOverdue ? ' (late)' : ''}</span>
        {bill.poNo && <span>PO {bill.poNo}</span>}
        {bill.grnNo && <span>Receipt {bill.grnNo}</span>}
        {bill.vendorGstNumber && <span className="font-mono text-xs text-muted-foreground">GSTIN {bill.vendorGstNumber}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Bill total" value={formatCurrency(Number(bill.totalAmount))} tone="slate" />
        <Tile label="Paid" value={formatCurrency(paid)} tone="green" />
        <Tile label="Debit notes" value={formatCurrency(debited)} tone="amber" />
        <Tile label={adjusted >= 0 ? 'Their credit used' : 'Credit moved / received'} value={formatCurrency(Math.abs(adjusted))} tone="amber" />
        {bill.status === 'CANCELLED' ? <Tile label="Cancelled" value="—" tone="slate" />
          : bill.balanceDue < 0 ? <Tile label="They owe us" value={formatCurrency(-bill.balanceDue)} tone="emerald" />
          : <Tile label="We still owe" value={formatCurrency(bill.balanceDue)} tone={bill.balanceDue > 0 ? 'red' : 'green'} />}
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Lines</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              <th className="p-2">#</th><th className="p-2">Description</th><th className="p-2">HSN</th><th className="p-2 text-right">Qty</th>
              <th className="p-2 text-right">Rate</th><th className="p-2 text-right">GST %</th><th className="p-2 text-right">Amount</th>
            </tr></thead>
            <tbody className="divide-y">
              {bill.items.map(l => (
                <tr key={l.id}>
                  <td className="p-2 text-muted-foreground">{l.lineNo}</td><td className="p-2">{l.description}</td><td className="p-2">{l.hsnCode ?? '—'}</td>
                  <td className="p-2 text-right tabular-nums">{Number(l.qty)} {l.unit ?? ''}</td>
                  <td className="p-2 text-right tabular-nums">{formatCurrency(Number(l.unitPrice))}</td>
                  <td className="p-2 text-right">{Number(l.taxPct)}</td>
                  <td className="p-2 text-right tabular-nums">{formatCurrency(Number(l.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-right text-sm text-muted-foreground">
          Taxable {formatCurrency(Number(bill.subtotal))}
          {Number(bill.igstAmount) > 0 ? ` + IGST ${formatCurrency(Number(bill.igstAmount))}` : ` + CGST ${formatCurrency(Number(bill.cgstAmount))} + SGST ${formatCurrency(Number(bill.sgstAmount))}`}
          {Number(bill.roundOff) !== 0 && ` ${Number(bill.roundOff) > 0 ? '+' : '−'} round off ${formatCurrency(Math.abs(Number(bill.roundOff)))}`}
          {' = '}<b className="text-foreground">{formatCurrency(Number(bill.totalAmount))}</b>
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Payments</h2>
          {bill.payments.length === 0 ? <p className="text-sm text-muted-foreground">Nothing paid yet{canEdit && open ? ' — use "Record payment" above.' : '.'}</p> : (
            <ul className="divide-y rounded-lg border text-sm">
              {bill.payments.map(p => (
                <li key={p.id} className="flex items-center justify-between gap-2 p-2.5">
                  <span>{formatDate(p.paymentDate)} · {p.paymentMode}{p.referenceNo ? ` · ${p.referenceNo}` : ''}</span>
                  <b className="tabular-nums text-green-700">{formatCurrency(Number(p.amount))}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Debit notes and credit</h2>
          {bill.debitNotes.length === 0 && bill.creditMoves.length === 0
            ? <p className="text-sm text-muted-foreground">None. A debit note is made in Purchase → Debit notes, picking this bill; once issued it lowers what we owe here.</p>
            : (
              <ul className="divide-y rounded-lg border text-sm">
                {bill.debitNotes.map(d => (
                  <li key={d.id} className="flex items-center justify-between gap-2 p-2.5">
                    <span className={cn(d.status === 'CANCELLED' && 'text-muted-foreground line-through')}>
                      {d.noteNo} · {formatDate(d.noteDate)} · {d.reason.replace(/_/g, ' ').toLowerCase()} <StatusBadge status={d.status} />
                    </span>
                    <b className="tabular-nums">{formatCurrency(Number(d.totalAmount))}</b>
                  </li>
                ))}
                {bill.creditMoves.map(m => (
                  <li key={m.id} className="flex items-center justify-between gap-2 p-2.5">
                    <span>{formatDate(m.moveDate)} · {m.direction === 'IN' ? `credit from bill ${m.fromNo} used here` : m.kind === 'REFUNDED' ? 'paid back to us by the vendor' : `credit used on bill ${m.toNo}`}</span>
                    <b className="tabular-nums">{formatCurrency(Number(m.amount))}</b>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>
      {bill.notes && <p className="whitespace-pre-line rounded-lg border bg-muted/30 p-3 text-sm">{bill.notes}</p>}

      <Modal open={payOpen} onOpenChange={setPayOpen} title={`Pay bill ${bill.vendorBillNo}`}
        description={`${bill.vendorName} · we still owe ${formatCurrency(bill.balanceDue)}`}
        footer={<>
          <Button variant="outline" onClick={() => setPayOpen(false)}>Close</Button>
          <Button disabled={!(Number(pay.amount) > 0) || !pay.paymentDate || payIt.isPending} onClick={() => payIt.mutate()}>{payIt.isPending ? 'Saving…' : 'Save payment'}</Button>
        </>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Amount (₹)" required hint={`At most ${formatCurrency(bill.balanceDue)}`}>
            <Input type="number" step="0.01" min="0.01" value={pay.amount} onChange={e => setPay(p => ({ ...p, amount: e.target.value }))} />
          </FormField>
          <FormField label="Date" required><DateInput value={pay.paymentDate} onChange={e => setPay(p => ({ ...p, paymentDate: e.target.value }))} /></FormField>
          <FormField label="Paid by" required>
            <select className={sel} value={pay.paymentMode} onChange={e => setPay(p => ({ ...p, paymentMode: e.target.value as PaymentMode }))}>
              {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </FormField>
          <FormField label="Reference / UTR / cheque no."><Input value={pay.referenceNo} maxLength={100} onChange={e => setPay(p => ({ ...p, referenceNo: e.target.value }))} /></FormField>
          <div className="sm:col-span-2"><FormField label="Notes"><Input value={pay.notes} maxLength={1000} onChange={e => setPay(p => ({ ...p, notes: e.target.value }))} /></FormField></div>
        </div>
      </Modal>
      <ConfirmDialog open={cancelOpen} onOpenChange={setCancelOpen} title="Cancel this bill?"
        description={`Bill ${bill.vendorBillNo} of ${bill.vendorName} (${formatCurrency(Number(bill.totalAmount))}) stops counting in what we owe and is left out of the Tally export. Use this only for a bill entered by mistake.`}
        confirmLabel="Cancel bill" isLoading={cancelIt.isPending} onConfirm={() => cancelIt.mutate()} />
      <VendorCreditDialog vendorId={creditOf} onClose={() => setCreditOf(null)} canEdit={canEdit} />
    </div>
  )
}
