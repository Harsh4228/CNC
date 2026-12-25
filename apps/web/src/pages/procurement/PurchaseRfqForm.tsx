// New purchase RFQ (/procurement/rfqs/new): what to buy (materials, bought items or described lines) and which
// vendors to ask.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, X } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { FormSection, FormSectionPart, LinesHeader, NextNumber, linesTable } from '@/components/shared/FormSection'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'
import { cn, formatQty } from '@/lib/utils'
import { DateInput } from '@/components/ui/date-input'

type Kind = 'material' | 'item' | 'text'
interface Line { key: string; kind: Kind; materialId: string; itemId: string; description: string; qty: string; unit: string; neededBy: string }
let seq = 0
const blank = (): Line => ({ key: `l${++seq}`, kind: 'item', materialId: '', itemId: '', description: '', qty: '', unit: '', neededBy: '' })

export default function PurchaseRfqForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [replyBy, setReplyBy] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([blank()])
  const [vendorIds, setVendorIds] = useState<{ id: string; name: string }[]>([])
  const [picker, setPicker] = useState('')
  const [error, setError] = useState<string | null>(null)
  // The number this RFQ will get (given on save)
  const nextNo = useQuery({ queryKey: ['next-number', 'PURCHASE_RFQ'], queryFn: () => procurementApi.getNextNumber('PURCHASE_RFQ'), refetchInterval: 30_000 })
  const set = (k: string, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === k ? { ...l, ...patch } : l)))

  const create = useMutation({
    mutationFn: () => procurementApi.createPurchaseRfq({
      title, replyBy: replyBy || null, notes: notes || null, vendorIds: vendorIds.map(v => v.id),
      lines: lines.map(l => ({
        materialId: l.kind === 'material' ? l.materialId || null : null, itemId: l.kind === 'item' ? l.itemId || null : null,
        description: l.description || null, qty: l.qty, unit: l.unit || null, neededBy: l.neededBy || null,
      })),
    }),
    onSuccess: (r: { id: string; rfqNo: string }) => {
      qc.invalidateQueries({ queryKey: ['purchase-rfqs'] })
      toast({ title: `RFQ ${r.rfqNo} created`, description: 'Print it for each vendor, then enter their rates as they come in.' })
      navigate(`/procurement/rfqs/${r.id}`)
    },
    onError: (e) => setError(serverMessage(e)),
  })

  // Totals per unit (pieces and kg are never added together)
  const byUnit = new Map<string, { qty: number; lines: number }>()
  lines.forEach(l => {
    const u = l.unit.trim()
    if (!u || !Number(l.qty)) return
    const t = byUnit.get(u) ?? { qty: 0, lines: 0 }
    t.qty += Number(l.qty); t.lines += 1
    byUnit.set(u, t)
  })
  const totals = [...byUnit.entries()]

  return (
    <FormPage
      title="New Purchase RFQ"
      description="What to buy and which vendors to ask. Print it for each vendor after saving."
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Purchase RFQs', href: '/procurement/rfqs' }, { label: 'New' }]}
      backTo="/procurement/rfqs"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Create RFQ"
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        <FormSection label="RFQ details" strip={<NextNumber label="RFQ" value={nextNo.data?.next} loading={nextNo.isLoading} failed={nextNo.isError} />}>
          <FormSectionPart className="lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)]">
            <FormField label="For" required hint="e.g. EN8 bar for December orders"><Input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} /></FormField>
            <FormField label="Answers wanted by"><DateInput value={replyBy} onChange={(e) => setReplyBy(e.target.value)} /></FormField>
            <FormField label="Notes for the vendors"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. with mill test certificate, delivery to our works" /></FormField>
          </FormSectionPart>
          <FormSectionPart title="Vendors to ask" className="sm:grid-cols-1">
            <div className="space-y-2">
              <div className="max-w-md">
                <VendorCombobox value={picker} addNew onChange={(id: string, row?: unknown) => {
                  if (id && !vendorIds.some(v => v.id === id)) setVendorIds(vs => [...vs, { id, name: (row as { name?: string } | undefined)?.name ?? 'Vendor' }])
                  setPicker('')
                }} placeholder="Add a vendor…" />
              </div>
              <div className="flex flex-wrap gap-2">
                {vendorIds.map(v => (
                  <span key={v.id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-sm">
                    {v.name}
                    <button type="button" className="rounded-full p-0.5 hover:bg-background" onClick={() => setVendorIds(vs => vs.filter(x => x.id !== v.id))} aria-label={`Remove ${v.name}`}><X className="h-3 w-3" /></button>
                  </span>
                ))}
                {!vendorIds.length && <span className="text-sm text-muted-foreground">No vendors yet. Add at least one.</span>}
              </div>
            </div>
          </FormSectionPart>
        </FormSection>

        <section aria-label="What to buy" className="space-y-2">
          <LinesHeader title="What to buy" hint="One row per item, material or other thing to price."
            action={<Button type="button" variant="outline" size="sm" onClick={() => setLines(ls => [...ls, blank()])}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>} />
          <div className={linesTable.wrap}>
            <table className={cn(linesTable.table, 'min-w-[880px]')}>
              <thead>
                <tr className={linesTable.headRow}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className={cn(linesTable.th, 'w-40')}>Type</th>
                  <th className={linesTable.th}>What <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-28 text-right')}>Qty <span className="text-destructive" aria-hidden>*</span></th>
                  <th className={cn(linesTable.th, 'w-24')}>Unit</th>
                  <th className={cn(linesTable.th, 'w-40')}>Needed by</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td className="px-3 py-2 align-top text-xs text-muted-foreground"><span className="inline-block pt-2.5">{i + 1}</span></td>
                    <td className={linesTable.td}>
                      <Select value={l.kind} onValueChange={(v) => set(l.key, { kind: v as Kind })}>
                        <SelectTrigger className="h-9" aria-label={`Kind of line ${i + 1}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="item">Item</SelectItem>
                          <SelectItem value="material">Material</SelectItem>
                          <SelectItem value="text">Other (describe)</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className={linesTable.td}>
                      {l.kind === 'material' && <MaterialCombobox value={l.materialId} addNew onChange={(id, row) => set(l.key, { materialId: id, unit: (row as { unit?: string } | undefined)?.unit ?? l.unit })} />}
                      {l.kind === 'item' && <ItemCombobox value={l.itemId} addNew onChange={(id) => set(l.key, { itemId: id, unit: 'pcs' })} />}
                      {l.kind === 'text' && <Input className="h-9" value={l.description} maxLength={2000} placeholder="What it is" onChange={(e) => set(l.key, { description: e.target.value })} aria-label={`Description of line ${i + 1}`} />}
                    </td>
                    <td className={linesTable.td}><Input className="h-9 text-right tabular-nums" type="number" min={0} step="any" value={l.qty} placeholder="0" onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><Input className="h-9" value={l.unit} maxLength={20} placeholder="Unit" onChange={(e) => set(l.key, { unit: e.target.value })} aria-label={`Unit of line ${i + 1}`} /></td>
                    <td className={linesTable.td}><DateInput className="h-9" value={l.neededBy} onChange={(e) => set(l.key, { neededBy: e.target.value })} aria-label={`Needed by, line ${i + 1}`} /></td>
                    <td className={linesTable.td}>
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className={linesTable.footRow}>
                  <td className="px-3 py-2.5" />
                  <td colSpan={2} className={linesTable.ft}>
                    Total
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{lines.length} line{lines.length === 1 ? '' : 's'} · {vendorIds.length} vendor{vendorIds.length === 1 ? '' : 's'}</span>
                  </td>
                  <td className={cn(linesTable.ft, 'text-right')}>
                    {totals.length
                      ? <div className="space-y-0.5">{totals.map(([u, t]) => <div key={u} className="tabular-nums">{formatQty(t.qty, u)}</div>)}</div>
                      : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td colSpan={3} />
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
