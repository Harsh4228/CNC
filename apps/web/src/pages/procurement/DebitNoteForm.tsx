// New debit note (/procurement/debit-notes/new): pick the vendor, optionally one of their goods receipts — its
// rejected lines are filled in at the PO price — and add or change lines. Saved as a draft; issued from the list.
// Picked against a vendor bill entered in Finance → Payables, the issued note lowers what we owe on that bill.
// The server refuses debiting the same goods twice, more than the line is worth, or more than the bill.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { DEBIT_REASONS, serverMessage, type DebitReason } from '@/lib/gstNotes'

interface GrnOption { id: string; grnNo: string; receivedDate: string; challanNo: string | null }
interface GrnLine {
  id: string; materialId: string | null; itemId: string | null; unit: string | null; description: string; hsnCode: string | null
  qtyReceived: number; qtyRejected: number; unitPrice: number | null; taxPct: number; rejectionReason: string | null
  /** Goods already on other debit notes */
  debitedQty: number
}
interface Line { key: string; grItemId: string | null; materialId: string | null; itemId: string | null; description: string; hsnCode: string; unit: string; qty: string; rate: string; taxPct: string }

const NO_GRN = 'NONE'
const NO_BILL = 'NONE'
const today = () => new Date().toISOString().slice(0, 10)
const n = (v: unknown) => Number(v) || 0
const round2 = (v: number) => Math.round(v * 100) / 100
let keySeq = 0
const blankLine = (): Line => ({ key: `new-${++keySeq}`, grItemId: null, materialId: null, itemId: null, description: '', hsnCode: '', unit: '', qty: '', rate: '', taxPct: '18' })

export default function DebitNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [vendorId, setVendorId] = useState('')
  const [grId, setGrId] = useState('')
  const [reason, setReason] = useState<DebitReason>('QUALITY_REJECTION')
  const [noteDate, setNoteDate] = useState(today())
  const [vendorBillNo, setVendorBillNo] = useState('')
  const [vendorBillId, setVendorBillId] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [error, setError] = useState<string | null>(null)

  const { data: grns } = useQuery({
    queryKey: ['debit-note-grns', vendorId],
    enabled: !!vendorId,
    queryFn: async () => ((await procurementApi.getGRNs({ vendorId, pageSize: 200 }))?.items ?? []) as GrnOption[],
  })

  const { data: bills } = useQuery({
    queryKey: ['debit-note-bills', vendorId],
    enabled: !!vendorId,
    queryFn: () => procurementApi.getDebitableBills(vendorId),
  })
  const bill = bills?.find(b => b.id === vendorBillId)

  const pickGrn = async (id: string) => {
    setGrId(id === NO_GRN ? '' : id)
    if (id === NO_GRN) return
    try {
      const r = await procurementApi.getDebitableGrnLines(id) as { lines: GrnLine[] }
      const rejected = r.lines.filter(l => l.qtyRejected > 0)
      if (!rejected.length) { toast({ title: 'Nothing was rejected on this receipt', description: 'Add the lines yourself.' }); return }
      // what is not on another debit note yet
      const open = rejected.map(l => ({ l, qty: Math.round(Math.min(l.qtyRejected, l.qtyReceived - l.debitedQty) * 1000) / 1000 })).filter(x => x.qty > 0)
      if (!open.length) { toast({ title: 'The rejected goods of this receipt are already on debit notes', description: 'Add other lines yourself if something else is to be debited.' }); return }
      setLines(open.map(({ l, qty }) => ({
        key: l.id, grItemId: l.id, materialId: l.materialId, itemId: l.itemId, description: l.description + (l.rejectionReason ? ` — ${l.rejectionReason}` : ''),
        hsnCode: l.hsnCode ?? '', unit: l.unit ?? '', qty: String(qty), rate: l.unitPrice == null ? '' : String(l.unitPrice), taxPct: String(l.taxPct),
      })))
    } catch (e) { toast({ title: 'Could not load the receipt', description: serverMessage(e), variant: 'destructive' }) }
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))

  const subtotal = round2(lines.reduce((s, l) => s + round2(n(l.qty) * n(l.rate)), 0))
  const tax = round2(lines.reduce((s, l) => s + round2(n(l.qty) * n(l.rate)) * n(l.taxPct) / 100, 0))

  const create = useMutation({
    mutationFn: () => {
      if (!vendorId) throw new Error('Pick the vendor')
      return procurementApi.createDebitNote({
        vendorId, grId: grId || null, reason, noteDate, vendorBillId: vendorBillId || null,
        vendorBillNo: vendorBillId ? null : vendorBillNo || null, notes: notes || null,
        lines: lines.map(l => ({
          grItemId: l.grItemId, materialId: l.materialId, itemId: l.itemId, description: l.description,
          hsnCode: l.hsnCode || null, unit: l.unit || null, qty: l.qty, unitPrice: l.rate, taxPct: l.taxPct,
        })),
      })
    },
    onSuccess: (r: { noteNo: string }) => {
      qc.invalidateQueries({ queryKey: ['debit-notes'] })
      toast({ title: `Debit note ${r.noteNo} saved as a draft`, description: 'Issue it from the list when it is right.' })
      navigate('/procurement/debit-notes')
    },
    onError: (e) => setError(serverMessage(e)),
  })

  return (
    <FormPage
      title="New Debit Note"
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Debit Notes', href: '/procurement/debit-notes' }, { label: 'New' }]}
      backTo="/procurement/debit-notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Save draft"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Vendor" required>
          <VendorCombobox value={vendorId} onChange={(id) => { setVendorId(id); setGrId(''); setVendorBillId('') }} addNew />
        </FormField>
        <FormField label="Goods receipt" hint="Optional: fills in the rejected lines at the PO price">
          <Select value={grId || NO_GRN} onValueChange={(v) => { void pickGrn(v) }} disabled={!vendorId}>
            <SelectTrigger aria-label="Goods receipt"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GRN}>No receipt</SelectItem>
              {(grns ?? []).map(g => <SelectItem key={g.id} value={g.id}>{g.grnNo} · {formatDate(g.receivedDate)}{g.challanNo ? ` · challan ${g.challanNo}` : ''}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Reason" required>
          <Select value={reason} onValueChange={(v) => setReason(v as DebitReason)}>
            <SelectTrigger aria-label="Reason"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(DEBIT_REASONS) as DebitReason[]).map(r => <SelectItem key={r} value={r}>{DEBIT_REASONS[r]}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="Debit note date" required><Input type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} /></FormField>
        <FormField label="Vendor bill" hint={bill ? `Issued, this note lowers what we owe on it (up to ${formatCurrency(bill.debitRoom)} of notes left)` : 'A bill entered in Finance → Payables: the issued note lowers what we owe on it'}>
          <Select value={vendorBillId || NO_BILL} onValueChange={(v) => setVendorBillId(v === NO_BILL ? '' : v)} disabled={!vendorId}>
            <SelectTrigger aria-label="Vendor bill"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_BILL}>Not entered in Payables</SelectItem>
              {(bills ?? []).map(b => <SelectItem key={b.id} value={b.id}>{b.vendorBillNo} ({b.billNo}) · {formatDate(b.billDate)} · {formatCurrency(Number(b.totalAmount))}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        {!vendorBillId && <FormField label="Vendor's bill no." hint="The bill this note adjusts, when it is not in Payables"><Input value={vendorBillNo} maxLength={100} onChange={(e) => setVendorBillNo(e.target.value)} /></FormField>}
        <FormField label="Notes"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></FormField>

        <div className="md:col-span-2 space-y-2">
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="p-2">Description</th><th className="p-2">HSN</th><th className="p-2">Qty</th><th className="p-2">Unit</th>
                  <th className="p-2">Rate (₹)</th><th className="p-2">GST %</th><th className="p-2 text-right">Amount</th><th className="p-2 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td className="p-2"><Input className="h-9 min-w-48" value={l.description} maxLength={500} onChange={(e) => setLine(l.key, { description: e.target.value })} aria-label={`Description of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-24" value={l.hsnCode} maxLength={8} inputMode="numeric" onChange={(e) => setLine(l.key, { hsnCode: e.target.value })} aria-label={`HSN of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-24" type="number" min={0} step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-20" value={l.unit} maxLength={20} onChange={(e) => setLine(l.key, { unit: e.target.value })} aria-label={`Unit of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-28" type="number" min={0} step="0.01" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} aria-label={`Rate of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-20" type="number" min={0} max={100} step="0.01" value={l.taxPct} onChange={(e) => setLine(l.key, { taxPct: e.target.value })} aria-label={`GST percent of line ${i + 1}`} /></td>
                    <td className="p-2 text-right tabular-nums">{formatCurrency(round2(n(l.qty) * n(l.rate)))}</td>
                    <td className="p-2">
                      <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={lines.length === 1}
                        onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setLines(ls => [...ls, blankLine()])}><Plus className="mr-1 h-3 w-3" />Add line</Button>
            <p className="text-sm">Taxable {formatCurrency(subtotal)} + GST {formatCurrency(tax)} = <b>{formatCurrency(round2(subtotal + tax))}</b></p>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
      </div>
    </FormPage>
  )
}
