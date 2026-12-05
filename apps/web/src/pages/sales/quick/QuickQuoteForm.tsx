// Sales → Quote Items → new / one (/sales/quick-quotes/new, /:id): a rough quotation for a lead.
// Lead (a company not in the system yet, or an existing customer) · the temporary part · its steps (machine + times)
// · material, other cost, margin. The price is worked out as you type from the machines' hour rates: time per piece
// (cycle + load + unload) × rate, + the step's other cost; setup is not in the price (shown for reference).
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Printer, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { salesApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

interface Step { name: string; machineId: string; setupMin: string; cycleMin: string; loadMin: string; unloadMin: string; otherCost: string; otherCostNote: string }
interface Head {
  leadName: string; customerId: string; contactName: string; contactPhone: string; contactEmail: string; leadAddress: string
  itemName: string; partNo: string; drawingNo: string; material: string; qty: string
  materialCostPerPiece: string; otherCostPerPiece: string; otherCostNote: string; marginPct: string; validityDays: string; notes: string; status: string
}
interface Priced {
  lines: { sequence: number; name: string; machineCode: string | null; rate?: number | null; pieceMin: number; timeCost?: number; otherCost?: number; costPerPiece?: number; setupInfo?: number; missingRate?: boolean }[]
  material: number | null; machining: number | null; other: number | null; cost: number | null; marginPct: number; margin: number | null; price: number; qty: number; total: number; setupInfo: number | null; warnings: string[]
}

const blankStep = (): Step => ({ name: '', machineId: '', setupMin: '', cycleMin: '', loadMin: '', unloadMin: '', otherCost: '', otherCostNote: '' })
const blankHead = (margin: number): Head => ({
  leadName: '', customerId: '', contactName: '', contactPhone: '', contactEmail: '', leadAddress: '', itemName: '', partNo: '', drawingNo: '', material: '', qty: '1',
  materialCostPerPiece: '', otherCostPerPiece: '', otherCostNote: '', marginPct: String(margin), validityDays: '15', notes: '', status: 'DRAFT',
})
const money = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)
const s = (v: unknown) => (v === null || v === undefined ? '' : String(Number(v) || v))
const NO_MACHINE = 'NONE'

export default function QuickQuoteForm() {
  const { id } = useParams<{ id: string }>()
  const isNew = !id || id === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const seeCost = usePermissions().can('costing.view')
  const { data: setup } = useQuery({ queryKey: ['quick-quote-machines'], queryFn: () => salesApi.getQuickQuoteMachines() })
  const { data: saved, isLoading } = useQuery({ queryKey: ['quick-quote', id], queryFn: () => salesApi.getQuickQuote(id!), enabled: !isNew })
  const [head, setHead] = useState<Head | null>(null)
  const [steps, setSteps] = useState<Step[]>([blankStep()])

  // Fill the form once: from the saved quote, or blank with the company margin
  useEffect(() => {
    if (head) return
    if (!isNew && saved) {
      setHead({
        leadName: saved.leadName ?? '', customerId: saved.customerId ?? '', contactName: saved.contactName ?? '', contactPhone: saved.contactPhone ?? '',
        contactEmail: saved.contactEmail ?? '', leadAddress: saved.leadAddress ?? '', itemName: saved.itemName ?? '', partNo: saved.partNo ?? '', drawingNo: saved.drawingNo ?? '',
        material: saved.material ?? '', qty: String(saved.qty ?? 1), materialCostPerPiece: s(saved.materialCostPerPiece), otherCostPerPiece: s(saved.otherCostPerPiece),
        otherCostNote: saved.otherCostNote ?? '', marginPct: s(saved.marginPct), validityDays: String(saved.validityDays ?? 15), notes: saved.notes ?? '', status: saved.status ?? 'DRAFT',
      })
      setSteps(saved.steps?.length ? saved.steps.map((x: Record<string, unknown>) => ({
        name: String(x.name ?? ''), machineId: String(x.machineId ?? ''), setupMin: s(x.setupMin), cycleMin: s(x.cycleMin), loadMin: s(x.loadMin), unloadMin: s(x.unloadMin),
        otherCost: s(x.otherCost), otherCostNote: String(x.otherCostNote ?? ''),
      })) : [blankStep()])
    } else if (isNew && setup) setHead(blankHead(setup.marginPct))
  }, [head, isNew, saved, setup])

  const body = useMemo(() => head && ({
    ...head, qty: Number(head.qty) || 1, customerId: head.customerId || null,
    steps: steps.filter((x) => x.name.trim()).map((x) => ({ ...x, machineId: x.machineId || null })),
  }), [head, steps])
  // The price as you type (server works it out from the machine rates)
  const [debounced, setDebounced] = useState(body)
  useEffect(() => { const t = setTimeout(() => setDebounced(body), 400); return () => clearTimeout(t) }, [body])
  const { data: priced } = useQuery<Priced>({
    queryKey: ['quick-quote-price', JSON.stringify(debounced)],
    queryFn: () => salesApi.priceQuickQuote({ ...debounced, leadName: debounced?.leadName || '-', itemName: debounced?.itemName || '-' }),
    enabled: !!debounced,
  })

  const save = useMutation({
    mutationFn: () => salesApi.saveQuickQuote(isNew ? null : id!, body),
    onSuccess: (r: { id: string; quoteNo: string }) => {
      toast({ title: `${r.quoteNo} saved` })
      void qc.invalidateQueries({ queryKey: ['quick-quotes'] })
      void qc.invalidateQueries({ queryKey: ['quick-quote', r.id] })
      if (isNew) navigate(`/sales/quick-quotes/${r.id}`, { replace: true })
    },
    onError: (e) => toast({ title: 'Not saved', description: apiMessage(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => salesApi.deleteQuickQuote(id!),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['quick-quotes'] }); navigate('/sales/quick-quotes') },
  })

  if (!head || (!isNew && isLoading)) return <MachineLoader label="Loading…" />
  const set = (k: keyof Head) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setHead({ ...head, [k]: e.target.value })
  const setStep = (i: number, k: keyof Step, v: string) => setSteps((all) => all.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const machines = setup?.machines ?? []

  return (
    <div className="space-y-5 pb-10">
      <PageHeader title={isNew ? 'New quote item' : `${saved?.quoteNo ?? ''} — ${head.itemName}`}
        description="A rough quotation for a lead: the part, its steps on machines, the price from the machine rates"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Quote Items', href: '/sales/quick-quotes' }, { label: isNew ? 'New' : saved?.quoteNo ?? '' }]}
        backHref="/sales/quick-quotes"
        actions={<div className="flex flex-wrap gap-2">
          {!isNew && <Button variant="outline" asChild><Link to={`/sales/quick-quotes/${id}/print`}><Printer className="mr-2 h-4 w-4" />Rough quotation</Link></Button>}
          {!isNew && <Button variant="ghost" className="text-destructive" onClick={() => remove.mutate()}>Delete</Button>}
          <Button onClick={() => save.mutate()} disabled={save.isPending || !head.leadName.trim() || !head.itemName.trim()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
        </div>} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          {/* Lead */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">1. Who is asking (lead)</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Company / lead name" required><Input value={head.leadName} maxLength={255} onChange={set('leadName')} placeholder="e.g. Shree Engineering" /></FormField>
              <FormField label="Or an existing customer" hint="Pick to use their name and address">
                <CustomerCombobox value={head.customerId} onChange={(v) => setHead({ ...head, customerId: v })} />
              </FormField>
              <FormField label="Contact person"><Input value={head.contactName} maxLength={255} onChange={set('contactName')} /></FormField>
              <FormField label="Phone"><Input value={head.contactPhone} maxLength={50} onChange={set('contactPhone')} /></FormField>
              <FormField label="E-mail"><Input value={head.contactEmail} maxLength={255} onChange={set('contactEmail')} /></FormField>
              <FormField label="Address"><Input value={head.leadAddress} maxLength={2000} onChange={set('leadAddress')} /></FormField>
            </div>
          </section>

          {/* Part */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">2. The part (temporary — not in the item master)</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label="Part name" required className="sm:col-span-2"><Input value={head.itemName} maxLength={255} onChange={set('itemName')} placeholder="e.g. Bearing housing" /></FormField>
              <FormField label="Quantity"><Input type="number" min={1} value={head.qty} onChange={set('qty')} /></FormField>
              <FormField label="Their part no."><Input value={head.partNo} maxLength={100} onChange={set('partNo')} /></FormField>
              <FormField label="Drawing no."><Input value={head.drawingNo} maxLength={100} onChange={set('drawingNo')} /></FormField>
              <FormField label="Material"><Input value={head.material} maxLength={255} onChange={set('material')} placeholder="e.g. EN8, CI FG260" /></FormField>
            </div>
          </section>

          {/* Steps */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold">3. Steps — machine and times (minutes)</h2>
              <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setSteps((a) => [...a, blankStep()])}><Plus className="mr-1 h-3.5 w-3.5" />Add step</Button>
            </div>
            {steps.map((st, i) => {
              const m = machines.find((x) => x.id === st.machineId)
              const line = priced?.lines.find((l) => l.sequence === steps.filter((x, j) => j <= i && x.name.trim()).length && st.name.trim())
              return (
                <div key={i} className="space-y-2 rounded-md border p-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <span className="pb-2 text-sm font-semibold text-muted-foreground">{i + 1}.</span>
                    <FormField label="Step" className="min-w-[160px] flex-1"><Input value={st.name} maxLength={255} onChange={(e) => setStep(i, 'name', e.target.value)} placeholder="e.g. Turning, VMC setup 1, Deburring" /></FormField>
                    <FormField label="Machine" className="w-64">
                      <Select value={st.machineId || NO_MACHINE} onValueChange={(v) => setStep(i, 'machineId', v === NO_MACHINE ? '' : v)}>
                        <SelectTrigger aria-label={`Machine for step ${i + 1}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_MACHINE}>By hand (labour rate)</SelectItem>
                          {machines.map((x) => <SelectItem key={x.id} value={x.id}>{x.code} · {x.typeName}{seeCost && x.rate ? ` — ₹${x.rate}/h` : ''}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </FormField>
                    <Button type="button" variant="ghost" size="icon" className="mb-0.5 text-destructive" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps((a) => (a.length > 1 ? a.filter((_, j) => j !== i) : [blankStep()]))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {([['setupMin', 'Setup'], ['cycleMin', 'Cycle'], ['loadMin', 'Load'], ['unloadMin', 'Unload']] as const).map(([k, label]) => (
                      <FormField key={k} label={`${label} (min)`}><Input type="number" min={0} step="any" value={st[k]} onChange={(e) => setStep(i, k, e.target.value)} /></FormField>
                    ))}
                    <FormField label="Other ₹ / pc"><Input type="number" min={0} step="0.01" value={st.otherCost} onChange={(e) => setStep(i, 'otherCost', e.target.value)} /></FormField>
                    <FormField label="Other is for"><Input value={st.otherCostNote} maxLength={255} onChange={(e) => setStep(i, 'otherCostNote', e.target.value)} placeholder="fixture, gauge…" /></FormField>
                  </div>
                  {seeCost && line && (
                    <p className={cn('text-xs', line.missingRate ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                      {line.missingRate ? `${m?.code ?? 'This machine'} has no hour rate yet — its time is not priced (Master → Machines)` : <>
                        {line.pieceMin} min / pc × ₹{line.rate ?? 0}/h = <b className="text-foreground">{money(line.timeCost)}</b>{line.otherCost ? <> + other {money(line.otherCost)}</> : null} → <b className="text-foreground">{money(line.costPerPiece)} / pc</b>
                        {line.setupInfo ? <> · setup costs {money(line.setupInfo)} once (not in the price)</> : null}
                      </>}
                    </p>
                  )}
                </div>
              )
            })}
          </section>

          {/* Costs */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">4. Material, other cost, margin</h2>
            <div className="grid gap-3 sm:grid-cols-4">
              <FormField label="Material ₹ / pc" hint="0 for job work (their material)"><Input type="number" min={0} step="0.01" value={head.materialCostPerPiece} onChange={set('materialCostPerPiece')} /></FormField>
              <FormField label="Other ₹ / pc"><Input type="number" min={0} step="0.01" value={head.otherCostPerPiece} onChange={set('otherCostPerPiece')} /></FormField>
              <FormField label="Other is for"><Input value={head.otherCostNote} maxLength={255} onChange={set('otherCostNote')} placeholder="packing, freight…" /></FormField>
              <FormField label="Margin %"><Input type="number" min={0} step="0.5" value={head.marginPct} onChange={set('marginPct')} /></FormField>
              <FormField label="Valid for (days)"><Input type="number" min={1} value={head.validityDays} onChange={set('validityDays')} /></FormField>
              <FormField label="Status">
                <Select value={head.status} onValueChange={(v) => setHead({ ...head, status: v })}>
                  <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>{['DRAFT', 'SENT', 'WON', 'LOST'].map((x) => <SelectItem key={x} value={x}>{x.charAt(0) + x.slice(1).toLowerCase()}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Notes on the quotation" className="sm:col-span-2"><Textarea rows={2} value={head.notes} maxLength={5000} onChange={set('notes')} placeholder="e.g. Rate is for machining only; material by you" /></FormField>
            </div>
          </section>
        </div>

        {/* Price */}
        <aside className="h-fit space-y-3 rounded-lg border-2 border-primary/40 bg-card p-4 xl:sticky xl:top-4">
          <h2 className="text-sm font-semibold">Price</h2>
          {!priced ? <MachineLoader label="Working out…" size="sm" /> : (<>
            {seeCost && priced.cost !== null && (
              <div className="space-y-1 text-sm">
                <p className="flex justify-between"><span className="text-muted-foreground">Material</span><span>{money(priced.material)}</span></p>
                <p className="flex justify-between"><span className="text-muted-foreground">Machining ({priced.lines.length} steps)</span><span>{money(priced.machining)}</span></p>
                <p className="flex justify-between"><span className="text-muted-foreground">Other</span><span>{money(priced.other)}</span></p>
                <p className="flex justify-between border-t pt-1 font-semibold"><span>Cost / pc</span><span>{money(priced.cost)}</span></p>
                <p className="flex justify-between"><span className="text-muted-foreground">Margin {priced.marginPct}%</span><span>{money(priced.margin)}</span></p>
              </div>
            )}
            <div className="rounded-md bg-primary/10 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Price per piece</p>
              <p className="text-3xl font-bold tabular-nums">{money(priced.price)}</p>
              <p className="text-sm">× {priced.qty} pcs = <b>{money(priced.total)}</b> <span className="text-xs text-muted-foreground">(before GST)</span></p>
            </div>
            {seeCost && !!priced.setupInfo && <p className="text-xs text-muted-foreground">Setups cost {money(priced.setupInfo)} once — not in the price.</p>}
            {priced.warnings.map((w) => <p key={w} className="text-xs font-semibold text-destructive">{w}</p>)}
          </>)}
        </aside>
      </div>
    </div>
  )
}
