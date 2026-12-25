// New debit note (/procurement/debit-notes/new): pick the vendor, optionally one of their goods receipts — its
// rejected lines are filled in at the PO price — and add or change lines. Saved as a draft; issued from the list.
// Picked against a vendor bill entered in Finance → Payables, the issued note lowers what we owe on that bill.
// The server refuses debiting the same goods twice, more than the line is worth, or more than the bill.
// Opened from a return challan (?returnId=…): filled with the pieces sent back that are not debited yet, at the PO
// price, with the receipt and the vendor's bill; the note stays linked to that challan.
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, NextNumber, linesTable } from '@/components/shared/FormSection'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import { DEBIT_REASONS, serverMessage, type DebitReason } from '@/lib/gstNotes'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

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
const today = () => todayISO()
const n = (v: unknown) => Number(v) || 0
const round2 = (v: number) => Math.round(v * 100) / 100
let keySeq = 0
const blankLine = (): Line => ({ key: `new-${++keySeq}`, grItemId: null, materialId: null, itemId: null, description: '', hsnCode: '', unit: '', qty: '', rate: '', taxPct: '18' })

export default function DebitNoteForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const returnId = params.get('returnId')
  const [returnNo, setReturnNo] = useState<string | null>(null)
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
  // Made from a return challan: fill everything from it once
  useEffect(() => {
    if (!returnId) return
    procurementApi.getDebitNoteFromReturn(returnId).then((d) => {
      setReturnNo(d.returnNo)
      if (d.left <= 0) { setError(`${d.returnNo} is fully debited already`); return }
      setVendorId(d.vendorId); setGrId(d.grId ?? ''); setVendorBillId(d.vendorBillId ?? ''); setReason(d.reason)
      setNotes(`Goods sent back on ${d.returnNo}`)
      setLines([{
        key: 'from-return', grItemId: d.line.grItemId, materialId: d.line.materialId, itemId: d.line.itemId, description: d.line.description,
        hsnCode: d.line.hsnCode ?? '', unit: d.line.unit ?? '', qty: String(d.line.qty), rate: String(d.line.unitPrice), taxPct: String(d.line.taxPct),
      }])
    }).catch((e) => setError(serverMessage(e)))
  }, [returnId])
  // Case 1: rejected goods we keep as our scrap, and the vendor pays us back (?rejectKind=&rejectLine=&qty=) — no goods go back
  const rejectKind = params.get('rejectKind') as 'MATERIAL' | 'ITEM' | null
  const rejectLine = params.get('rejectLine')
  const rejectQty = Number(params.get('qty') ?? 0)
  useEffect(() => {
    if (!rejectKind || !rejectLine || !(rejectQty > 0)) return
    procurementApi.getDebitNoteFromReject(rejectKind, rejectLine, rejectQty).then((d) => {
      setVendorId(d.vendorId); setGrId(d.grId); setVendorBillId(d.vendorBillId ?? ''); setReason(d.reason)
      setNotes(`${rejectQty} rejected at receipt on ${d.grnNo}, kept as our scrap — not sent back`)
      setLines([{
        key: 'from-reject', grItemId: d.line.grItemId, materialId: d.line.materialId, itemId: d.line.itemId, description: d.line.description,
        hsnCode: d.line.hsnCode ?? '', unit: d.line.unit ?? '', qty: String(d.line.qty), rate: String(d.line.unitPrice), taxPct: String(d.line.taxPct),
      }])
    }).catch((e) => setError(serverMessage(e)))
  }, [rejectKind, rejectLine, rejectQty])
  // The number this note will get (given on save)
  const nextNo = useQuery({ queryKey: ['next-number', 'DEBIT_NOTE'], queryFn: () => procurementApi.getNextNumber('DEBIT_NOTE'), refetchInterval: 30_000 })
  const setLine = (key: string, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))

  const subtotal = round2(lines.reduce((s, l) => s + round2(n(l.qty) * n(l.rate)), 0))
  const tax = round2(lines.reduce((s, l) => s + round2(n(l.qty) * n(l.rate)) * n(l.taxPct) / 100, 0))

  const create = useMutation({
    mutationFn: () => {
      if (!vendorId) throw new Error('Pick the vendor')
      return procurementApi.createDebitNote({
        vendorId, grId: grId || null, reason, noteDate, vendorBillId: vendorBillId || null, materialReturnId: returnId,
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
      description={returnNo ? `Made from return challan ${returnNo}: the pieces sent back, at the PO price. Saved as a draft; issue it from the list.` : 'Pick the vendor and, if it came from a receipt, the receipt. Saved as a draft; issue it from the list.'}
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Debit Notes', href: '/procurement/debit-notes' }, { label: 'New' }]}
      backTo="/procurement/debit-notes"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Save draft"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="Debit note details" strip={<NextNumber label="Debit note" value={nextNo.data?.next} loading={nextNo.isLoading} failed={nextNo.isError} />}>
          <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
            <FormField label="Vendor" required>
              <VendorCombobox value={vendorId} onChange={(id) => { if (id === vendorId) return; setVendorId(id); setGrId(''); setVendorBillId('') }} addNew />
            </FormField>
            <FormField label="Goods receipt" hint={vendorId ? 'Optional: fills in the rejected lines at the PO price' : 'Pick the vendor first'}>
              <Select value={grId || NO_GRN} onValueChange={(v) => { if (v && v !== (grId || NO_GRN)) void pickGrn(v) }} disabled={!vendorId}>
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
            <FormField label="Debit note date" required><DateInput value={noteDate} onChange={(e) => setNoteDate(e.target.value)} /></FormField>
          </FormSectionPart>
          {/* The vendor's bill: picked from Payables (the issued note lowers what we owe on it), else its number typed in */}
          <FormSectionPart className={vendorBillId ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)]'}>
            <FormField label="Vendor bill" hint={bill ? `Issued, this note lowers what we owe on it (up to ${formatCurrency(bill.debitRoom)} of notes left)` : 'A bill entered in Finance → Payables: the issued note lowers what we owe on it'}>
              <Select value={vendorBillId || NO_BILL} onValueChange={(v) => setVendorBillId(v === NO_BILL ? '' : v)} disabled={!vendorId}>
                <SelectTrigger aria-label="Vendor bill"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_BILL}>Not entered in Payables</SelectItem>
                  {(bills ?? []).map(b => <SelectItem key={b.id} value={b.id}>{b.vendorBillNo} ({b.billNo}) · {formatDate(b.billDate)} · {formatCurrency(Number(b.totalAmount))}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            {!vendorBillId && <FormField label="Vendor's bill no." hint="The bill this note adjusts, when it is not in Payables"><Input value={vendorBillNo} maxLength={100} onChange={(e) => setVendorBillNo(e.target.value)} className="font-mono" /></FormField>}
            <FormField label="Notes"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="Anything the vendor should know about this note…" /></FormField>
          </FormSectionPart>
        </FormSection>

        <section aria-label="Lines of the debit note" className="space-y-2">
          <LinesHeader title="What is debited" hint="One row per thing charged back. Amount = qty × rate; GST is added on top."
            action={<Button type="button" variant="outline" size="sm" onClick={() => setLines(ls => [...ls, blankLine()])}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>} />
          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[860px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={linesTable.th}>Description <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-28')}>HSN</th>
                  <th className={cn(linesTable.th, 'w-28 text-right')}>Qty <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-24')}>Unit</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Rate (₹)</th>
                  <th className={cn(linesTable.th, 'w-24 text-right')}>GST %</th>
                  <th className={cn(linesTable.th, 'w-32 text-right')}>Amount</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td className="px-3 py-2 align-top text-xs text-muted-foreground"><span className="inline-block pt-2.5">{i + 1}</span></td>
                    <td className={linesTable.td}><Input className="h-9 min-w-48" value={l.description} maxLength={500} onChange={(e) => setLine(l.key, { description: e.target.value })} aria-label={`Description of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9 font-mono" value={l.hsnCode} maxLength={8} inputMode="numeric" onChange={(e) => setLine(l.key, { hsnCode: e.target.value })} aria-label={`HSN of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9 text-right tabular-nums" type="number" min={0} step="any" placeholder="0" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9" value={l.unit} maxLength={20} onChange={(e) => setLine(l.key, { unit: e.target.value })} aria-label={`Unit of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9 text-right tabular-nums" type="number" min={0} step="0.01" placeholder="0.00" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} aria-label={`Rate of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9 text-right tabular-nums" type="number" min={0} max={100} step="0.01" value={l.taxPct} onChange={(e) => setLine(l.key, { taxPct: e.target.value })} aria-label={`GST percent of line ${i + 1}`} /></td>
                    <td className={cn(linesTable.td, 'text-right tabular-nums')}><span className="inline-block pt-2">{formatCurrency(round2(n(l.qty) * n(l.rate)))}</span></td>
                    <td className={linesTable.td}>
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" disabled={lines.length === 1}
                        onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className={linesTable.footRow}>
                  <td className="px-3 py-2.5" />
                  <td className={linesTable.ft}>
                    Total
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{lines.length} line{lines.length === 1 ? '' : 's'}</span>
                  </td>
                  <td colSpan={5} className={cn(linesTable.ft, 'text-right text-xs font-normal text-muted-foreground')}>
                    Taxable <span className="tabular-nums text-foreground">{formatCurrency(subtotal)}</span> + GST <span className="tabular-nums text-foreground">{formatCurrency(tax)}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right tabular-nums')}>{formatCurrency(round2(subtotal + tax))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </FormPage>
  )
}
