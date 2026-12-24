// What one vendor owes us back (a debit note issued on a bill we had already paid): where it sits, take it off one of
// their open bills, or record the vendor paying it back; and the history, where either can be undone. The server
// checks every amount (Finance → Payables, vendorCredit.controller.ts).
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { financeApi, type PaymentMode, type VendorCredit } from '@/lib/api/dispatch'
import { errorText } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/utils'
import { PAYMENT_MODES, r2, todayInput } from './money'
import { DateInput } from '@/components/ui/date-input'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

interface Batch { batchId: string; kind: 'APPLIED' | 'REFUNDED'; amount: number; moveDate: string; from: string[]; to: string | null; mode: string | null; reference: string | null; undone: boolean }
const batchesOf = (moves: VendorCredit['moves']): Batch[] => {
  const map = new Map<string, Batch>()
  for (const m of moves) {
    const b = map.get(m.batchId) ?? { batchId: m.batchId, kind: m.kind, amount: 0, moveDate: m.moveDate, from: [], to: m.toNo, mode: m.paymentMode, reference: m.referenceNo, undone: !!m.cancelledAt }
    b.amount = r2(b.amount + Number(m.amount))
    if (!b.from.includes(m.fromNo)) b.from.push(m.fromNo)
    map.set(m.batchId, b)
  }
  return [...map.values()]
}

export function VendorCreditDialog({ vendorId, onClose, canEdit }: { vendorId: string | null; onClose: () => void; canEdit: boolean }) {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['vendor-credit', vendorId],
    queryFn: () => financeApi.getVendorCredit(vendorId ?? ''),
    enabled: !!vendorId,
  })
  const [tab, setTab] = useState<'use' | 'refund' | 'history'>('use')
  const [toBillId, setToBillId] = useState('')
  const [useAmount, setUseAmount] = useState('')
  const [refund, setRefund] = useState({ amount: '', moveDate: todayInput(), paymentMode: 'NEFT' as PaymentMode, referenceNo: '', notes: '' })
  const [undo, setUndo] = useState<Batch | null>(null)

  const target = data?.openBills.find(b => b.id === toBillId)
  useEffect(() => { if (target && data) setUseAmount(String(r2(Math.min(data.credit, target.balanceDue)))) }, [target, data])
  useEffect(() => { if (data) setRefund(r => ({ ...r, amount: r.amount || String(data.credit) })) }, [data])
  useEffect(() => { if (!vendorId) { setTab('use'); setToBillId(''); setUseAmount(''); setRefund({ amount: '', moveDate: todayInput(), paymentMode: 'NEFT', referenceNo: '', notes: '' }) } }, [vendorId])

  const done = (title: string) => {
    toast({ title })
    void qc.invalidateQueries({ queryKey: ['vendor-credit'] })
    void qc.invalidateQueries({ queryKey: ['vendor-credits'] })
    void qc.invalidateQueries({ queryKey: ['payables'] })
    void qc.invalidateQueries({ queryKey: ['vendor-bill'] })
  }
  const fail = (e: unknown) => toast({ title: 'Not done', description: errorText(e), variant: 'destructive' })
  const use = useMutation({
    mutationFn: () => financeApi.applyVendorCredit({ vendorId: vendorId ?? '', toBillId, amount: Number(useAmount) }),
    onSuccess: () => { done(`Taken off bill ${target?.vendorBillNo ?? ''}`); setToBillId(''); setUseAmount('') },
    onError: fail,
  })
  const back = useMutation({
    mutationFn: () => financeApi.refundVendorCredit({
      vendorId: vendorId ?? '', amount: Number(refund.amount), moveDate: refund.moveDate, paymentMode: refund.paymentMode,
      referenceNo: refund.referenceNo.trim() || undefined, notes: refund.notes.trim() || undefined,
    }),
    onSuccess: () => { done('Money received back from the vendor'); setRefund(r => ({ ...r, amount: '', referenceNo: '', notes: '' })) },
    onError: fail,
  })
  const undoIt = useMutation({
    mutationFn: (b: Batch) => financeApi.undoVendorCredit(b.batchId),
    onSuccess: () => { done('Undone: the vendor owes that amount again'); setUndo(null) },
    onError: fail,
  })

  const batches = useMemo(() => batchesOf(data?.moves ?? []), [data])
  const useOk = !!target && Number(useAmount) > 0
  const refundOk = Number(refund.amount) > 0 && !!refund.moveDate

  return (
    <Modal open={!!vendorId} onOpenChange={(o) => { if (!o) onClose() }} size="lg"
      title={data ? `${data.vendorName} owes us` : 'Vendor credit'}
      description="Debit notes issued on bills we had already paid. Take it off the vendor's next bill, or record them paying it back."
      footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>}
      {error && <div role="alert" className="space-y-2 py-6 text-center text-sm text-destructive"><p>{errorText(error)}</p><Button variant="outline" size="sm" onClick={() => { void refetch() }}>Try again</Button></div>}
      {data && (
        <div className="space-y-4">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
            <p className="text-xs font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-300">The vendor owes us</p>
            <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-300">{formatCurrency(data.credit)}</p>
            {data.sources.length > 0 && <p className="mt-1 text-xs text-emerald-900/80 dark:text-emerald-200/80">From bill {data.sources.map(s => `${s.vendorBillNo} (${formatCurrency(s.credit)})`).join(', ')}</p>}
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="use">Take off a bill</TabsTrigger>
              <TabsTrigger value="refund">Paid back</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>

            <TabsContent value="use" className="space-y-3 pt-2">
              {data.credit <= 0 ? <p className="text-sm text-muted-foreground">Nothing left to use.</p>
                : data.openBills.length === 0 ? <p className="text-sm text-muted-foreground">This vendor has no bill still to be paid. Enter their next bill first, or record them paying it back.</p>
                : <>
                  <FormField label="Bill to take it off" required>
                    <select className={sel} value={toBillId} onChange={e => setToBillId(e.target.value)}>
                      <option value="">Choose a bill…</option>
                      {data.openBills.map(b => <option key={b.id} value={b.id}>{b.vendorBillNo} ({b.billNo}) · {formatDate(b.billDate)} · {formatCurrency(b.balanceDue)} to pay</option>)}
                    </select>
                  </FormField>
                  <FormField label="Amount (₹)" required hint={target ? `At most ${formatCurrency(Math.min(data.credit, target.balanceDue))}` : undefined}>
                    <Input type="number" step="0.01" min="0.01" value={useAmount} onChange={e => setUseAmount(e.target.value)} />
                  </FormField>
                  {canEdit
                    ? <Button disabled={!useOk || use.isPending} onClick={() => use.mutate()}>{use.isPending ? 'Saving…' : 'Take it off the bill'}</Button>
                    : <p className="text-xs text-muted-foreground">This needs the permission to record payments.</p>}
                </>}
            </TabsContent>

            <TabsContent value="refund" className="space-y-3 pt-2">
              {data.credit <= 0 ? <p className="text-sm text-muted-foreground">Nothing left to receive.</p> : <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Amount received (₹)" required hint={`At most ${formatCurrency(data.credit)}`}>
                    <Input type="number" step="0.01" min="0.01" value={refund.amount} onChange={e => setRefund(r => ({ ...r, amount: e.target.value }))} />
                  </FormField>
                  <FormField label="Date" required>
                    <DateInput value={refund.moveDate} onChange={e => setRefund(r => ({ ...r, moveDate: e.target.value }))} />
                  </FormField>
                  <FormField label="Received by" required>
                    <select className={sel} value={refund.paymentMode} onChange={e => setRefund(r => ({ ...r, paymentMode: e.target.value as PaymentMode }))}>
                      {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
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
                  ? <Button disabled={!refundOk || back.isPending} onClick={() => back.mutate()}>{back.isPending ? 'Recording…' : 'Record money received'}</Button>
                  : <p className="text-xs text-muted-foreground">This needs the permission to record payments.</p>}
              </>}
            </TabsContent>

            <TabsContent value="history" className="pt-2">
              {batches.length === 0 ? <p className="text-sm text-muted-foreground">Nothing used or received yet.</p> : (
                <ul className="divide-y rounded-md border text-sm">
                  {batches.map(b => (
                    <li key={b.batchId} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                      <div className={b.undone ? 'text-muted-foreground line-through' : undefined}>
                        <p className="font-medium">{b.kind === 'APPLIED' ? `Taken off bill ${b.to ?? '—'}` : `Paid back${b.mode ? ` by ${b.mode}` : ''}${b.reference ? ` · ${b.reference}` : ''}`} · {formatCurrency(b.amount)}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(b.moveDate)} · from bill {b.from.join(', ')}</p>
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
        description={undo ? `${undo.kind === 'APPLIED' ? `${formatCurrency(undo.amount)} goes back on bill ${undo.to}` : `The ${formatCurrency(undo.amount)} received is taken back`}, and the vendor owes us that again.` : ''}
        confirmLabel="Undo" isLoading={undoIt.isPending} onConfirm={() => undo && undoIt.mutate(undo)} />
    </Modal>
  )
}
