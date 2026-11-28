// Vendor page (customers and vendors are one record): edit form schema, priority badge and the record-payment dialog.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { financeApi } from '@/lib/api'
import { formatCurrency, cn } from '@/lib/utils'
import { toast } from '@/components/ui/use-toast'
import { apiMessage } from '@/lib/errors'

// ─── Edit form schema ─────────────────────────────────────────────────────────

export const schema = z.object({
  code:            z.string().min(1, 'Required'),
  name:            z.string().min(1, 'Required'),
  contactPerson:   z.string().optional(),
  phone:           z.string().optional(),
  email:           z.string().email('Enter a valid email').or(z.literal('')).optional(),
  address:         z.string().optional(),
  city:            z.string().optional(),
  state:           z.string().optional(),
  pincode:         z.string().regex(/^([1-9]\d{5})?$/, 'PIN code is 6 digits').optional(),
  gstNumber:       z.string().optional(),
  creditTermsDays: z.coerce.number().min(0).default(30),
  notes:           z.string().optional(),
  vendorType:      z.enum(['MATERIAL', 'SERVICE', 'BOTH']),
  rating:          z.preprocess(v => (v === '' || v == null ? undefined : v), z.coerce.number().int().min(1, '1 to 5').max(5, '1 to 5').optional()),
  leadTimeDays:    z.preprocess(v => (v === '' || v == null ? undefined : v), z.coerce.number().int().min(0).optional()),
  paymentTerms:    z.string().optional(),
})
export type FormData = z.infer<typeof schema>

export const customerValues = (c: any): FormData => ({
  code: c.code ?? '', name: c.name ?? '', contactPerson: c.contactPerson ?? '',
  phone: c.phone ?? '', email: c.email ?? '', address: c.address ?? '',
  city: c.city ?? '', state: c.state ?? '', pincode: c.pincode ?? '', gstNumber: c.gstNumber ?? '',
  creditTermsDays: c.creditTermsDays ?? 30, notes: c.notes ?? '',
  vendorType: c.vendorType ?? 'BOTH', rating: c.rating ?? undefined, leadTimeDays: c.leadTimeDays ?? undefined,
  paymentTerms: c.paymentTerms ?? '',
})

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, string> = {
    LOW:      'bg-muted text-muted-foreground',
    MEDIUM:   'bg-blue-100 text-blue-700',
    HIGH:     'bg-amber-100 text-amber-700',
    CRITICAL: 'bg-red-100 text-red-700',
  }
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', styles[priority] ?? 'bg-slate-100 text-slate-600')}>
      {priority}
    </span>
  )
}

// ─── Record Payment Modal ─────────────────────────────────────────────────────

export function RecordPaymentModal({
  open, onClose, invoices, customerId,
}: { open: boolean; onClose: () => void; invoices: any[]; customerId: string }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({ invoiceId: '', amount: '', paymentMode: 'NEFT', referenceNo: '', notes: '' })
  const [error, setError] = useState('')

  const unpaid = invoices.filter(inv => inv.isOpen)
  const selected = unpaid.find(inv => inv.id === form.invoiceId)
  const balance = Number(selected?.balance ?? 0)

  const mutation = useMutation({
    mutationFn: (data: unknown) => financeApi.recordPayment(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-payments', customerId] })
      toast({ title: 'Payment recorded successfully' })
      onClose()
      setForm({ invoiceId: '', amount: '', paymentMode: 'NEFT', referenceNo: '', notes: '' })
      setError('')
    },
    onError: (err: unknown) => setError(apiMessage(err) ?? 'Failed to record payment'),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.invoiceId || !form.amount) { setError('Invoice and amount are required'); return }
    mutation.mutate({
      invoiceId: form.invoiceId,
      amount: parseFloat(form.amount),
      paymentMode: form.paymentMode,
      referenceNo: form.referenceNo || undefined,
      notes: form.notes || undefined,
      paymentDate: new Date().toISOString(),
    })
  }

  return (
    <Modal open={open} onOpenChange={onClose} title="Record Payment" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-sm font-medium block mb-1.5">Invoice</label>
          <select className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={form.invoiceId} onChange={e => setForm(f => ({ ...f, invoiceId: e.target.value }))}>
            <option value="">Select invoice…</option>
            {unpaid.map(inv => (
              <option key={inv.id} value={inv.id}>
                {inv.invNo} — Balance: {formatCurrency(Number(inv.balance ?? 0))}
              </option>
            ))}
          </select>
        </div>
        {selected && (
          <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-sm">
            <p className="font-medium text-amber-900">Invoice {selected.invNo}</p>
            <p className="text-amber-700 mt-0.5">
              Total: {formatCurrency(parseFloat(selected.totalAmount))} &nbsp;·&nbsp;
              Paid: {formatCurrency(parseFloat(selected.paidAmount || '0'))} &nbsp;·&nbsp;
              <span className="font-semibold">Due: {formatCurrency(balance)}</span>
            </p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium block mb-1.5">Amount (₹)</label>
            <Input type="number" step="0.01" min="0.01" placeholder="0.00"
              value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} />
          </div>
          <div>
            <label className="text-sm font-medium block mb-1.5">Payment Mode</label>
            <select className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={form.paymentMode} onChange={e => setForm(f => ({ ...f, paymentMode: e.target.value }))}>
              {['CASH', 'CHEQUE', 'NEFT', 'RTGS', 'UPI'].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Reference / UTR No.</label>
          <Input placeholder="UTR or cheque number" value={form.referenceNo}
            onChange={e => setForm(f => ({ ...f, referenceNo: e.target.value }))} />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Notes (optional)</label>
          <Textarea rows={2} placeholder="Any remarks…" value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" className="w-full" disabled={mutation.isPending}>
          {mutation.isPending ? 'Recording…' : 'Record Payment'}
        </Button>
      </form>
    </Modal>
  )
}
