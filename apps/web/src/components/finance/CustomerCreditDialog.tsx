// Credit one customer has with us (a credit note issued after they had paid): where it sits, use it on one of their
// open invoices, or refund it; and the history, where a use or refund can be undone. The server checks every amount
// (Finance → Receivables, customerCredit.controller.ts).
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { financeApi, type CustomerCreditMove, type PaymentMode } from '@/lib/api/dispatch'
import { errorText } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/utils'
import { DateInput } from '@/components/ui/date-input'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
const MODES: [PaymentMode, string][] = [['NEFT', 'NEFT'], ['RTGS', 'RTGS'], ['UPI', 'UPI'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash']]
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/** Rupees to two decimals, as the server stores them */
const r2 = (n: number) => Math.round(n * 100) / 100

/** The rows of one action (credit taken from several invoices) shown as one line */
interface Batch { batchId: string; kind: CustomerCreditMove['kind']; amount: number; moveDate: string; from: string[]; to: string | null; mode: string | null; reference: string | null; undone: boolean }
const batchesOf = (moves: CustomerCreditMove[]): Batch[] => {
  const map = new Map<string, Batch>()
  for (const m of moves) {
    const b = map.get(m.batchId) ?? { batchId: m.batchId, kind: m.kind, amount: 0, moveDate: m.moveDate, from: [], to: m.toInvNo, mode: m.paymentMode, reference: m.referenceNo, undone: !!m.cancelledAt }
    b.amount = r2(b.amount + Number(m.amount))
    if (!b.from.includes(m.fromInvNo)) b.from.push(m.fromInvNo)
    map.set(m.batchId, b)
  }
  return [...map.values()]
}

export function CustomerCreditDialog({ customerId, onClose, canEdit }: { customerId: string | null; onClose: () => void; canEdit: boolean }) {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customer-credit', customerId],
    queryFn: () => financeApi.getCustomerCredit(customerId ?? ''),
    enabled: !!customerId,
  })
  const [tab, setTab] = useState<'use' | 'refund' | 'history'>('use')
  const [toInvoiceId, setToInvoiceId] = useState('')
  const [useAmount, setUseAmount] = useState('')
  const [refund, setRefund] = useState({ amount: '', moveDate: today(), paymentMode: 'NEFT' as PaymentMode, referenceNo: '', notes: '' })
  const [undo, setUndo] = useState<Batch | null>(null)

  const target = data?.openInvoices.find(i => i.id === toInvoiceId)
  // Suggested amounts: all the credit, but no more than the chosen invoice still owes
  useEffect(() => { if (target && data) setUseAmount(String(r2(Math.min(data.credit, target.balanceDue)))) }, [target, data])
  useEffect(() => { if (data) setRefund(r => ({ ...r, amount: r.amount || String(data.credit) })) }, [data])
  useEffect(() => { if (!customerId) { setTab('use'); setToInvoiceId(''); setUseAmount(''); setRefund({ amount: '', moveDate: today(), paymentMode: 'NEFT', referenceNo: '', notes: '' }) } }, [customerId])

  const done = (title: string) => {
    toast({ title })
    void qc.invalidateQueries({ queryKey: ['customer-credit'] })
    void qc.invalidateQueries({ queryKey: ['customer-credits'] })
    void qc.invalidateQueries({ queryKey: ['ar-invoices'] })
    void qc.invalidateQueries({ queryKey: ['invoices'] })
  }
  const fail = (e: unknown) => toast({ title: 'Not done', description: errorText(e), variant: 'destructive' })
  const use = useMutation({
    mutationFn: () => financeApi.applyCustomerCredit({ customerId: customerId ?? '', toInvoiceId, amount: Number(useAmount) }),
    onSuccess: () => { done(`Credit used on ${target?.invNo ?? 'the invoice'}`); setToInvoiceId(''); setUseAmount('') },
    onError: fail,
  })
  const pay = useMutation({
    mutationFn: () => financeApi.refundCustomerCredit({
      customerId: customerId ?? '', amount: Number(refund.amount), moveDate: refund.moveDate, paymentMode: refund.paymentMode,
      referenceNo: refund.referenceNo.trim() || undefined, notes: refund.notes.trim() || undefined,
    }),
    onSuccess: () => { done('Refund recorded'); setRefund(r => ({ ...r, amount: '', referenceNo: '', notes: '' })) },
    onError: fail,
  })
  const undoIt = useMutation({
    mutationFn: (b: Batch) => financeApi.undoCustomerCredit(b.batchId),
    onSuccess: () => { done('Undone: the credit is back'); setUndo(null) },
    onError: fail,
  })

  const batches = useMemo(() => batchesOf(data?.moves ?? []), [data])
  const useOk = !!target && Number(useAmount) > 0
  const refundOk = Number(refund.amount) > 0 && !!refund.moveDate

  return (
    <Modal open={!!customerId} onOpenChange={(o) => { if (!o) onClose() }} size="lg"
      title={data ? `Credit of ${data.customerName}` : 'Customer credit'}
      description="Credit notes issued after the customer had already paid. Use the credit on their next invoice, or pay it back."
      footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>}
      {error && <div role="alert" className="space-y-2 py-6 text-center text-sm text-destructive"><p>{errorText(error)}</p><Button variant="outline" size="sm" onClick={() => { void refetch() }}>Try again</Button></div>}
      {data && (
        <div className="space-y-4">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
            <p className="text-xs font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Credit with us</p>
            <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-300">{formatCurrency(data.credit)}</p>
            {data.sources.length > 0 && <p className="mt-1 text-xs text-emerald-900/80 dark:text-emerald-200/80">From {data.sources.map(s => `${s.invNo} (${formatCurrency(s.credit)})`).join(', ')}</p>}
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="use">Use on an invoice</TabsTrigger>
              <TabsTrigger value="refund">Refund</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>

            <TabsContent value="use" className="space-y-3 pt-2">
              {data.credit <= 0 ? <p className="text-sm text-muted-foreground">No credit left to use.</p>
                : data.openInvoices.length === 0 ? <p className="text-sm text-muted-foreground">This customer has no sent invoice that is still to be paid. Send their next invoice first, or refund the credit.</p>
                : <>
                  <FormField label="Invoice to use it on" required>
                    <select className={sel} value={toInvoiceId} onChange={e => setToInvoiceId(e.target.value)}>
                      <option value="">Choose an invoice…</option>
                      {data.openInvoices.map(i => <option key={i.id} value={i.id}>{i.invNo} · {formatDate(i.invoiceDate)} · {formatCurrency(i.balanceDue)} to pay</option>)}
                    </select>
                  </FormField>
                  <FormField label="Amount (₹)" required hint={target ? `At most ${formatCurrency(Math.min(data.credit, target.balanceDue))}` : undefined}>
                    <Input type="number" step="0.01" min="0.01" value={useAmount} onChange={e => setUseAmount(e.target.value)} />
                  </FormField>
                  {canEdit
                    ? <Button disabled={!useOk || use.isPending} onClick={() => use.mutate()}>{use.isPending ? 'Using…' : 'Use the credit'}</Button>
                    : <p className="text-xs text-muted-foreground">Using credit needs the permission to record payments.</p>}
                </>}
            </TabsContent>

            <TabsContent value="refund" className="space-y-3 pt-2">
              {data.credit <= 0 ? <p className="text-sm text-muted-foreground">No credit left to refund.</p> : <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Amount (₹)" required hint={`At most ${formatCurrency(data.credit)}`}>
                    <Input type="number" step="0.01" min="0.01" value={refund.amount} onChange={e => setRefund(r => ({ ...r, amount: e.target.value }))} />
                  </FormField>
                  <FormField label="Date" required>
                    <DateInput value={refund.moveDate} onChange={e => setRefund(r => ({ ...r, moveDate: e.target.value }))} />
                  </FormField>
                  <FormField label="Paid back by" required>
                    <select className={sel} value={refund.paymentMode} onChange={e => setRefund(r => ({ ...r, paymentMode: e.target.value as PaymentMode }))}>
                      {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </FormField>
                  <FormField label="Reference / UTR">
                    <Input value={refund.referenceNo} maxLength={100} onChange={e => setRefund(r => ({ ...r, referenceNo: e.target.value }))} />
                  </FormField>
                </div>
                <FormField label="Notes">
                  <Input value={refund.notes} maxLength={1000} onChange={e => setRefund(r => ({ ...r, notes: e.target.value }))} />
                </FormField>
                {canEdit
                  ? <Button disabled={!refundOk || pay.isPending} onClick={() => pay.mutate()}>{pay.isPending ? 'Recording…' : 'Record the refund'}</Button>
                  : <p className="text-xs text-muted-foreground">Recording a refund needs the permission to record payments.</p>}
              </>}
            </TabsContent>

            <TabsContent value="history" className="pt-2">
              {batches.length === 0 ? <p className="text-sm text-muted-foreground">The credit has not been used or refunded yet.</p> : (
                <ul className="divide-y rounded-md border text-sm">
                  {batches.map(b => (
                    <li key={b.batchId} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                      <div className={b.undone ? 'text-muted-foreground line-through' : undefined}>
                        <p className="font-medium">{b.kind === 'APPLIED' ? `Used on ${b.to ?? '—'}` : `Refunded${b.mode ? ` by ${b.mode}` : ''}${b.reference ? ` · ${b.reference}` : ''}`} · {formatCurrency(b.amount)}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(b.moveDate)} · from {b.from.join(', ')}</p>
                      </div>
                      {b.undone ? <span className="text-xs text-muted-foreground">Undone</span>
                        : canEdit && <Button size="sm" variant="outline" onClick={() => setUndo(b)}>Undo</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </div>
      )}
      <ConfirmDialog open={!!undo} onOpenChange={(o) => { if (!o) setUndo(null) }} title="Undo this?"
        description={undo ? `${undo.kind === 'APPLIED' ? `${formatCurrency(undo.amount)} goes back off ${undo.to}` : `The refund of ${formatCurrency(undo.amount)} is taken back`}, and the customer has the credit again.` : ''}
        confirmLabel="Undo" isLoading={undoIt.isPending} onConfirm={() => undo && undoIt.mutate(undo)} />
    </Modal>
  )
}
