// Case 1 — Stores → Stock → Rejected → "Keep as our scrap": goods WE bought, rejected at goods receipt, that we keep
// instead of sending them back. How many, their weight (filled from the material / item, change it if the scale says
// otherwise), the scrap type, and who pays: the vendor (a debit note opens, filled in) or us (the loss is ours).
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { scrapApi, storesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

export interface KeepAsScrapSource {
  kind: 'MATERIAL' | 'ITEM'; lineId: string; label: string; partyName: string | null
  max: number; unit: string | null; kgPerUnit: number | null; scrapTypeId: string | null
}

const round3 = (v: number) => Math.round(v * 1000) / 1000

export function KeepAsScrapDialog({ source, onClose }: { source: KeepAsScrapSource | null; onClose: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [qty, setQty] = useState('')
  const [kg, setKg] = useState('')
  const [kgTouched, setKgTouched] = useState(false)
  const [scrapTypeId, setScrapTypeId] = useState('')
  const [debitVendor, setDebitVendor] = useState<boolean | null>(null)
  const [notes, setNotes] = useState('')
  const { data: types = [] } = useQuery<{ id: string; name: string }[]>({ queryKey: ['scrap-types'], enabled: !!source, queryFn: () => scrapApi.getTypes() })

  useEffect(() => {
    if (!source) return
    setQty(String(source.max)); setKgTouched(false); setScrapTypeId(source.scrapTypeId ?? ''); setDebitVendor(null); setNotes('')
    setKg(source.kgPerUnit ? String(round3(source.max * source.kgPerUnit)) : '')
  }, [source])
  // The weight follows the quantity until it is typed by hand
  const onQty = (v: string) => {
    setQty(v)
    if (!kgTouched && source?.kgPerUnit) setKg(String(round3((Number(v) || 0) * source.kgPerUnit)))
  }

  const keep = useMutation({
    mutationFn: () => {
      if (!source) throw new Error('Nothing picked')
      const q = Number(qty)
      if (!(q > 0) || q > source.max + 1e-9) throw new Error(`Enter a quantity up to ${source.max}`)
      if (!(Number(kg) > 0)) throw new Error('Enter the scrap weight in kg')
      if (!scrapTypeId) throw new Error('Pick the scrap type')
      if (debitVendor === null) throw new Error('Choose who pays for these goods')
      return storesApi.keepRejectAsScrap({ kind: source.kind, lineId: source.lineId, qty: q, qtyKg: Number(kg), scrapTypeId, debitVendor, notes: notes.trim() || undefined })
    },
    onSuccess: (r) => {
      for (const k of ['rejected-stock', 'scrap-stock', 'scrap-ledger', 'vendor-bill-lines']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.qty} kept as our scrap (${r.qtyKg} kg)`, description: r.debitVendor ? 'Now the debit note to the vendor — check it and save.' : 'The loss is ours: the vendor bill stays as it is.' })
      const s = source
      onClose()
      if (r.debitVendor && s) navigate(`/procurement/debit-notes/new?rejectKind=${s.kind}&rejectLine=${s.lineId}&qty=${r.qty}`)
    },
    onError: (e) => toast({ title: 'Not kept as scrap', description: apiMessage(e) ?? (e instanceof Error ? e.message : undefined), variant: 'destructive' }),
  })

  const choice = (value: boolean, title: string, text: string) => (
    <button type="button" onClick={() => setDebitVendor(value)} aria-pressed={debitVendor === value}
      className={cn('flex-1 rounded-lg border p-3 text-left text-sm transition-colors hover:border-primary/50',
        debitVendor === value ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-card')}>
      <p className="font-semibold">{title}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{text}</p>
    </button>
  )

  return (
    <Modal open={!!source} onOpenChange={(o) => { if (!o) onClose() }} title="Keep as our scrap"
      description={source ? `${source.label}${source.partyName ? ` · ${source.partyName}` : ''} — ${source.max} ${source.unit ?? ''} still with us` : ''}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={keep.isPending} onClick={() => keep.mutate()}>{keep.isPending ? 'Saving…' : debitVendor ? 'Keep as scrap, then debit note' : 'Keep as scrap'}</Button>
      </>}>
      <div className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={`Quantity${source?.unit ? ` (${source.unit})` : ''}`} required>
            <Input type="number" min={0} step="any" value={qty} onChange={(e) => onQty(e.target.value)} />
          </FormField>
          <FormField label="Scrap weight (kg)" required hint={source?.kgPerUnit === 1 && /^kgs?$/i.test(source.unit ?? '') ? 'Same as the quantity — change it if weighed' : source?.kgPerUnit ? `${source.kgPerUnit} kg each — change it if weighed` : 'Weigh it and type the kg'}>
            <Input type="number" min={0} step="0.001" value={kg} onChange={(e) => { setKg(e.target.value); setKgTouched(true) }} />
          </FormField>
        </div>
        <FormField label="Scrap type" required hint={source?.scrapTypeId ? "The material's own scrap type" : undefined}>
          <Select value={scrapTypeId || undefined} onValueChange={setScrapTypeId}>
            <SelectTrigger aria-label="Scrap type"><SelectValue placeholder="Pick the scrap type" /></SelectTrigger>
            <SelectContent>{types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <div className="space-y-1.5">
          <p className="font-medium">Who pays for these goods? <span className="text-destructive">*</span></p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {choice(true, 'The vendor pays us back', 'A debit note to the vendor opens next (no goods go back) — it lowers their bill.')}
            {choice(false, 'We bear the loss', 'No note. We pay the vendor\'s bill in full and keep the scrap.')}
          </div>
        </div>
        <FormField label="Notes"><Input value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. cracks found at inspection, vendor agreed on phone" /></FormField>
      </div>
    </Modal>
  )
}
