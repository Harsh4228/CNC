// Production → Job work: challans typed in by hand — goods that were already at a vendor when the company started
// on SpindleIQ (opening balance for ITC-04), or sent outside a batch — and what comes back on them.
// Challans of batches fill themselves from the board's Send / Receive.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const today = () => todayISO()

export function OpeningChallanDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const blank = { vendorId: '', itemId: '', challanNo: '', challanDate: today(), qty: '', valuePerPiece: '', taxPct: '18', process: '', expectedReturn: '', notes: '' }
  const [f, setF] = useState(blank)
  const close = () => { setF(blank); onClose() }
  const save = useMutation({
    mutationFn: () => productionApi.addJobWorkChallan({ ...f, expectedReturn: f.expectedReturn || null, valuePerPiece: f.valuePerPiece || 0 }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['job-work'] }); qc.invalidateQueries({ queryKey: ['itc04'] }); toast({ title: `Challan ${f.challanNo} recorded` }); close() },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setF(x => ({ ...x, [k]: e.target.value }))
  const ready = f.vendorId && f.itemId && f.challanNo.trim() && Number(f.qty) > 0
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) close() }} size="lg" title="Add a challan by hand"
      description="For goods already at a vendor when you started using SpindleIQ, or sent outside a batch. Work-order challans are made automatically."
      footer={<><Button variant="outline" onClick={close}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending ? 'Saving…' : 'Save challan'}</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Vendor (job worker)" required className="sm:col-span-2"><VendorCombobox value={f.vendorId} addNew onChange={(id) => setF(x => ({ ...x, vendorId: id }))} /></FormField>
        <FormField label="Item" required className="sm:col-span-2"><ItemCombobox value={f.itemId} addNew onChange={(id) => setF(x => ({ ...x, itemId: id }))} /></FormField>
        <FormField label="Challan no." required hint="As on the paper challan"><Input value={f.challanNo} maxLength={100} onChange={set('challanNo')} /></FormField>
        <FormField label="Challan date" required><DateInput value={f.challanDate} onChange={set('challanDate')} /></FormField>
        <FormField label="Quantity sent" required><Input type="number" min={0} step="any" value={f.qty} onChange={set('qty')} /></FormField>
        <FormField label="Value per piece (₹)" hint="Taxable value for ITC-04"><Input type="number" min={0} step="0.01" value={f.valuePerPiece} onChange={set('valuePerPiece')} /></FormField>
        <FormField label="GST rate of the goods (%)"><Input type="number" min={0} max={100} value={f.taxPct} onChange={set('taxPct')} /></FormField>
        <FormField label="Process" hint="e.g. Zinc plating"><Input value={f.process} maxLength={255} onChange={set('process')} /></FormField>
        <FormField label="Expected back"><DateInput value={f.expectedReturn} onChange={set('expectedReturn')} /></FormField>
        <FormField label="Notes"><Input value={f.notes} maxLength={2000} onChange={set('notes')} /></FormField>
      </div>
    </Modal>
  )
}

export function ReceiveChallanDialog({ challan, onClose }: { challan: { id: string; challanNo: string; atVendor: number } | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ okQty: '', rejectedQty: '', receivedAt: today(), vendorChallanNo: '' })
  const close = () => { setF({ okQty: '', rejectedQty: '', receivedAt: today(), vendorChallanNo: '' }); onClose() }
  const total = (Number(f.okQty) || 0) + (Number(f.rejectedQty) || 0)
  const save = useMutation({
    mutationFn: () => productionApi.receiveJobWorkChallan(challan?.id as string, { okQty: f.okQty || 0, rejectedQty: f.rejectedQty || 0, receivedAt: f.receivedAt, vendorChallanNo: f.vendorChallanNo || null }),
    onSuccess: (r: { closed: boolean }) => { qc.invalidateQueries({ queryKey: ['job-work'] }); qc.invalidateQueries({ queryKey: ['itc04'] }); toast({ title: r.closed ? 'Everything is back: challan closed' : 'Receipt booked' }); close() },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF(x => ({ ...x, [k]: e.target.value }))
  return (
    <Modal open={!!challan} onOpenChange={(o) => { if (!o) close() }} title={`Received back — ${challan?.challanNo ?? ''}`}
      description={challan ? `${challan.atVendor} still at the vendor on this challan.` : undefined}
      footer={<><Button variant="outline" onClick={close}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!total || total > (challan?.atVendor ?? 0) || save.isPending}>{save.isPending ? 'Saving…' : 'Book receipt'}</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Back OK"><Input type="number" min={0} step="any" value={f.okQty} onChange={set('okQty')} /></FormField>
        <FormField label="Back rejected"><Input type="number" min={0} step="any" value={f.rejectedQty} onChange={set('rejectedQty')} /></FormField>
        <FormField label="Received on"><DateInput value={f.receivedAt} onChange={set('receivedAt')} /></FormField>
        <FormField label="Vendor's challan no."><Input value={f.vendorChallanNo} maxLength={100} onChange={set('vendorChallanNo')} /></FormField>
        {total > (challan?.atVendor ?? 0) && <p role="alert" className="text-sm text-destructive sm:col-span-2">More than is at the vendor ({challan?.atVendor}).</p>}
      </div>
    </Modal>
  )
}
