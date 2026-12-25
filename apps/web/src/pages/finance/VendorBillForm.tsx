// New vendor bill (/finance/ap/new): the vendor's tax invoice as we received it. Pick the vendor and, when the bill is
// for a goods receipt, the receipt: its lines not billed yet come in at the PO price. Change the lines to match the
// paper bill, add the vendor's round off, save. The server works out the GST split, refuses a bill number the vendor
// already used, and refuses billing more of a receipt line than was received.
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
import { financeApi } from '@/lib/api/dispatch'
import { errorText } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/utils'
import { r2, todayInput } from '@/components/finance/money'
import { DateInput } from '@/components/ui/date-input'

interface Line {
  key: string; grItemId: string | null; poItemId: string | null; materialId: string | null; itemId: string | null
  description: string; hsnCode: string; unit: string; qty: string; rate: string; taxPct: string
  /** From the receipt: at most this much can still be billed */
  billable: number | null
}

const NO_GRN = 'NONE'
const n = (v: unknown) => Number(v) || 0
let keySeq = 0
const blankLine = (): Line => ({ key: `new-${++keySeq}`, grItemId: null, poItemId: null, materialId: null, itemId: null, description: '', hsnCode: '', unit: '', qty: '', rate: '', taxPct: '18', billable: null })

export default function VendorBillForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [vendorId, setVendorId] = useState('')
  const [grId, setGrId] = useState('')
  const [poId, setPoId] = useState<string | null>(null)
  const [vendorBillNo, setVendorBillNo] = useState('')
  const [billDate, setBillDate] = useState(todayInput())
  const [dueDate, setDueDate] = useState('')
  const [roundOff, setRoundOff] = useState('0')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [error, setError] = useState<string | null>(null)
  // Rejected on the picked receipt but on no debit note yet: the vendor bill still counts them until a note takes them off
  const [undebited, setUndebited] = useState<{ grnNo: string; lines: { description: string; qty: number }[] } | null>(null)

  const { data: grns } = useQuery({ queryKey: ['bill-grns', vendorId], enabled: !!vendorId, queryFn: () => financeApi.getBillableGrns(vendorId) })

  const pickGrn = async (id: string) => {
    setGrId(id === NO_GRN ? '' : id)
    setUndebited(null)
    if (id === NO_GRN) { setPoId(null); setLines(ls => ls.map(l => ({ ...l, grItemId: null, poItemId: null, billable: null }))); return }
    try {
      const r = await financeApi.getBillGrnLines(id)
      setPoId(r.grn.poId)
      const rejected = r.lines.filter(l => (l.rejectedNotDebited ?? 0) > 0).map(l => ({ description: l.description, qty: l.rejectedNotDebited ?? 0 }))
      setUndebited(rejected.length ? { grnNo: r.grn.grnNo, lines: rejected } : null)
      const open = r.lines.filter(l => l.billableQty > 0)
      if (!open.length) { toast({ title: 'Everything on this receipt is already billed', description: 'Pick another receipt, or type the lines.' }); return }
      setLines(open.map(l => ({
        key: l.id, grItemId: l.id, poItemId: l.poItemId, materialId: l.materialId, itemId: l.itemId, description: l.description,
        hsnCode: l.hsnCode ?? '', unit: l.unit ?? '', qty: String(l.billableQty), rate: l.unitPrice == null ? '' : String(l.unitPrice),
        taxPct: String(l.taxPct), billable: l.billableQty,
      })))
    } catch (e) { toast({ title: 'Could not load the receipt', description: errorText(e), variant: 'destructive' }) }
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))

  const subtotal = r2(lines.reduce((s, l) => s + r2(n(l.qty) * n(l.rate)), 0))
  const tax = r2(lines.reduce((s, l) => s + r2(r2(n(l.qty) * n(l.rate)) * n(l.taxPct) / 100), 0))
  const total = r2(subtotal + tax + n(roundOff))

  const create = useMutation({
    mutationFn: () => {
      if (!vendorId) throw new Error('Pick the vendor')
      if (!vendorBillNo.trim()) throw new Error("Type the vendor's bill number")
      return financeApi.createVendorBill({
        vendorId, vendorBillNo: vendorBillNo.trim(), billDate, dueDate: dueDate || null, grId: grId || null, poId,
        roundOff: n(roundOff), notes: notes.trim() || null,
        lines: lines.map(l => ({
          grItemId: l.grItemId, poItemId: l.poItemId, materialId: l.materialId, itemId: l.itemId, description: l.description,
          hsnCode: l.hsnCode || null, unit: l.unit || null, qty: l.qty, unitPrice: l.rate, taxPct: l.taxPct,
        })),
      })
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['payables'] })
      toast({ title: `Vendor bill ${r.billNo} saved` })
      navigate(`/finance/ap/${r.id}`)
    },
    onError: (e) => setError(errorText(e) ?? 'Not saved — try again'),
  })

  return (
    <FormPage
      title="New vendor bill"
      breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Payable', href: '/finance/ap' }, { label: 'New bill' }]}
      backTo="/finance/ap"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Save bill"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Vendor" required>
          <VendorCombobox value={vendorId} onChange={(id) => { setVendorId(id); setGrId(''); setPoId(null) }} />
        </FormField>
        <FormField label="Goods receipt" hint="Optional: fills in what was received and not billed yet, at the PO price">
          <Select value={grId || NO_GRN} onValueChange={(v) => { void pickGrn(v) }} disabled={!vendorId}>
            <SelectTrigger aria-label="Goods receipt"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GRN}>No receipt (type the lines)</SelectItem>
              {(grns ?? []).map(g => (
                <SelectItem key={g.id} value={g.id}>
                  {g.grnNo} · {formatDate(g.receivedDate)}{g.poNo ? ` · ${g.poNo}` : ''}{g.challanNo ? ` · challan ${g.challanNo}` : ''} · {g.linesToBill ? `${g.linesToBill} line(s) to bill` : 'all billed'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Vendor's bill no." required hint="As printed on their tax invoice">
          <Input value={vendorBillNo} maxLength={100} onChange={(e) => setVendorBillNo(e.target.value)} />
        </FormField>
        <FormField label="Bill date" required><DateInput value={billDate} onChange={(e) => setBillDate(e.target.value)} /></FormField>
        <FormField label="Due date" hint="Left blank: the bill date plus the vendor's credit days">
          <DateInput value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Notes"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></FormField>

        <div className="space-y-2 md:col-span-2">
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="p-2">Description</th><th className="p-2">HSN</th><th className="p-2">Qty</th><th className="p-2">Unit</th>
                  <th className="p-2">Rate (₹)</th><th className="p-2">GST %</th><th className="p-2 text-right">Amount</th><th className="w-10 p-2" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td className="p-2"><Input className="h-9 min-w-48" value={l.description} maxLength={500} onChange={(e) => setLine(l.key, { description: e.target.value })} aria-label={`Description of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-24" value={l.hsnCode} maxLength={8} inputMode="numeric" onChange={(e) => setLine(l.key, { hsnCode: e.target.value })} aria-label={`HSN of line ${i + 1}`} /></td>
                    <td className="p-2">
                      <Input className="h-9 w-24" type="number" min={0} step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} />
                      {l.billable !== null && <p className={`mt-0.5 text-[11px] ${n(l.qty) > l.billable ? 'text-destructive' : 'text-muted-foreground'}`}>at most {l.billable}</p>}
                    </td>
                    <td className="p-2"><Input className="h-9 w-20" value={l.unit} maxLength={20} onChange={(e) => setLine(l.key, { unit: e.target.value })} aria-label={`Unit of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-28" type="number" min={0} step="0.0001" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} aria-label={`Rate of line ${i + 1}`} /></td>
                    <td className="p-2"><Input className="h-9 w-20" type="number" min={0} max={100} step="0.01" value={l.taxPct} onChange={(e) => setLine(l.key, { taxPct: e.target.value })} aria-label={`GST percent of line ${i + 1}`} /></td>
                    <td className="p-2 text-right tabular-nums">{formatCurrency(r2(n(l.qty) * n(l.rate)))}</td>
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
          <div className="flex flex-wrap items-end justify-between gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setLines(ls => [...ls, blankLine()])}><Plus className="mr-1 h-3 w-3" />Add line</Button>
            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Round off (₹)" hint="As on the bill, at most ±1">
                <Input className="h-9 w-28" type="number" min={-1} max={1} step="0.01" value={roundOff} onChange={(e) => setRoundOff(e.target.value)} />
              </FormField>
              <div className="rounded-lg border bg-muted/40 px-4 py-2 text-right">
                <p className="text-xs text-muted-foreground">Taxable {formatCurrency(subtotal)} + GST {formatCurrency(tax)}{n(roundOff) ? ` ${n(roundOff) > 0 ? '+' : '−'} ${formatCurrency(Math.abs(n(roundOff)))}` : ''}</p>
                <p className="text-xl font-bold">{formatCurrency(total)}</p>
              </div>
            </div>
          </div>
        </div>
        {undebited && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 md:col-span-2">
            <p className="font-medium">{undebited.grnNo} has rejected goods that are not on a debit note yet</p>
            <p className="text-xs">{undebited.lines.map(l => `${l.qty} × ${l.description}`).join(' · ')}. Bill what the vendor billed; then make a debit note for the rejected goods (Purchase → Debit Notes, or from its return challan) so they come off this bill.</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
      </div>
    </FormPage>
  )
}
