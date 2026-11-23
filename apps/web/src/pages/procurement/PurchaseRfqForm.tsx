// New purchase RFQ (/procurement/rfqs/new): what to buy (materials, bought items or described lines) and which
// vendors to ask.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, X } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'

type Kind = 'material' | 'item' | 'text'
interface Line { key: string; kind: Kind; materialId: string; itemId: string; description: string; qty: string; unit: string; neededBy: string }
let seq = 0
const blank = (): Line => ({ key: `l${++seq}`, kind: 'material', materialId: '', itemId: '', description: '', qty: '', unit: '', neededBy: '' })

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

  return (
    <FormPage
      title="New Purchase RFQ"
      breadcrumbs={[{ label: 'Procurement' }, { label: 'Purchase RFQs', href: '/procurement/rfqs' }, { label: 'New' }]}
      backTo="/procurement/rfqs"
      onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
      saving={create.isPending}
      submitLabel="Create RFQ"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="For" required hint="e.g. EN8 bar for December orders"><Input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} /></FormField>
        <FormField label="Answers wanted by"><Input type="date" value={replyBy} onChange={(e) => setReplyBy(e.target.value)} /></FormField>

        <div className="space-y-2 md:col-span-2">
          <p className="text-sm font-medium">What to buy</p>
          {lines.map((l, i) => (
            <div key={l.key} className="grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-6">
              <Select value={l.kind} onValueChange={(v) => set(l.key, { kind: v as Kind })}>
                <SelectTrigger aria-label={`Kind of line ${i + 1}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="material">Material</SelectItem>
                  <SelectItem value="item">Bought item</SelectItem>
                  <SelectItem value="text">Other (describe)</SelectItem>
                </SelectContent>
              </Select>
              <div className="sm:col-span-2">
                {l.kind === 'material' && <MaterialCombobox value={l.materialId} addNew onChange={(id, row) => set(l.key, { materialId: id, unit: (row as { unit?: string } | undefined)?.unit ?? l.unit })} />}
                {l.kind === 'item' && <ItemCombobox value={l.itemId} addNew onChange={(id) => set(l.key, { itemId: id, unit: 'pcs' })} />}
                {l.kind === 'text' && <Input value={l.description} maxLength={2000} placeholder="What it is" onChange={(e) => set(l.key, { description: e.target.value })} aria-label={`Description of line ${i + 1}`} />}
              </div>
              <Input type="number" min={0} step="any" value={l.qty} placeholder="Qty" onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Quantity of line ${i + 1}`} />
              <Input type="date" value={l.neededBy} onChange={(e) => set(l.key, { neededBy: e.target.value })} aria-label={`Needed by, line ${i + 1}`} title="Needed by" />
              <div className="flex items-center gap-2">
                <Input value={l.unit} maxLength={20} placeholder="Unit" onChange={(e) => set(l.key, { unit: e.target.value })} aria-label={`Unit of line ${i + 1}`} />
                <Button type="button" size="icon" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines(ls => [...ls, blank()])}><Plus className="mr-1 h-3 w-3" />Add line</Button>
        </div>

        <FormField label="Vendors to ask" required className="md:col-span-2">
          <div className="space-y-2">
            <VendorCombobox value={picker} addNew onChange={(id: string, row?: unknown) => {
              if (id && !vendorIds.some(v => v.id === id)) setVendorIds(vs => [...vs, { id, name: (row as { name?: string } | undefined)?.name ?? 'Vendor' }])
              setPicker('')
            }} placeholder="Add a vendor…" />
            <div className="flex flex-wrap gap-2">
              {vendorIds.map(v => (
                <span key={v.id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-sm">
                  {v.name}
                  <button type="button" className="rounded-full p-0.5 hover:bg-background" onClick={() => setVendorIds(vs => vs.filter(x => x.id !== v.id))} aria-label={`Remove ${v.name}`}><X className="h-3 w-3" /></button>
                </span>
              ))}
              {!vendorIds.length && <span className="text-sm text-muted-foreground">No vendors yet.</span>}
            </div>
          </div>
        </FormField>
        <FormField label="Notes for the vendors" className="md:col-span-2"><Input value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. with mill test certificate, delivery to our works" /></FormField>
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
      </div>
    </FormPage>
  )
}
