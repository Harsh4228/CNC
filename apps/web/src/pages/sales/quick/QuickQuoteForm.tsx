// Sales → Quote Items → new / one (/sales/quick-quotes/new, /:id): a rough quotation for a lead.
// Lead (a company not in the system yet, or an existing customer) · the temporary part · its steps (machine + times)
// · material, other cost, margin. The price is worked out as you type from the machines' hour rates: time per piece
// (cycle + load + unload) × rate, + the step's other cost; setup is not in the price (shown for reference).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PackagePlus, Plus, Printer, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { SuggestInput } from '@/components/shared/SuggestInput'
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

/** One row: the setup (step), its machine, the total time per piece, the machine ₹/pc (worked out, or typed), other ₹/pc */
interface Step { name: string; machineId: string; setupMin: string; timeMin: string; machinePrice: string; otherCost: string; otherCostNote: string }
interface Head {
  leadName: string; customerId: string; contactName: string; contactPhone: string; contactEmail: string; leadAddress: string
  itemName: string; partNo: string; drawingNo: string; material: string; qty: string
  materialCostPerPiece: string; otherCostPerPiece: string; otherCostNote: string; marginPct: string; validityDays: string; notes: string; status: string
  /** Charges on every piece (₹ / pc) and charges once for the order (₹) — each a name and an amount */
  perPieceCharges: ChargeRow[]; oneTimeCharges: ChargeRow[]
  gstPct: string
}
interface ChargeRow { name: string; amount: string }
interface Priced {
  lines: { sequence: number; name: string; machineCode: string | null; rate?: number | null; pieceMin: number; timeCost?: number; otherCost?: number; costPerPiece?: number; setupInfo?: number; missingRate?: boolean; priceTyped?: boolean }[]
  material: number | null; machining: number | null; other: number | null; cost: number | null; marginPct: number; margin: number | null; price: number; qty: number; total: number; setupInfo: number | null; warnings: string[]
  gstPct?: number; gstAmount?: number; grandTotal?: number
  piecesTotal?: number; oneTimeTotal?: number; oneTimeCharges?: { name: string; amount: number }[]; perPieceCharges?: { name: string; amount: number }[]
}

const blankStep = (): Step => ({ name: '', machineId: '', setupMin: '', timeMin: '', machinePrice: '', otherCost: '', otherCostNote: '' })
const blankHead = (margin: number, gst: number): Head => ({
  gstPct: String(gst),
  leadName: '', customerId: '', contactName: '', contactPhone: '', contactEmail: '', leadAddress: '', itemName: '', partNo: '', drawingNo: '', material: '', qty: '1',
  materialCostPerPiece: '', otherCostPerPiece: '', otherCostNote: '', marginPct: String(margin), validityDays: '15', notes: '', status: 'DRAFT',
  perPieceCharges: [{ name: '', amount: '' }], oneTimeCharges: [{ name: '', amount: '' }],
})
const money = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)
const s = (v: unknown) => (v === null || v === undefined ? '' : String(Number(v) || v))
const NO_MACHINE = 'NONE'

export default function QuickQuoteForm() {
  const { id } = useParams<{ id: string }>()
  const isNew = !id || id === 'new'
  const navigate = useNavigate()
  const qc = useQueryClient()
  const perms = usePermissions()
  const seeCost = perms.can('costing.view')
  const canMakeItem = perms.can('items.edit')
  const [converting, setConverting] = useState(false)
  // The price panel sits in the middle of what is visible under the fixed top bar and the open-pages tabs
  const priceRef = useRef<HTMLElement>(null)
  const [priceTop, setPriceTop] = useState(112)
  useEffect(() => {
    const HEADER = 112
    const place = () => {
      const h = priceRef.current?.offsetHeight ?? 0
      setPriceTop(Math.max(HEADER, HEADER + (window.innerHeight - HEADER - h) / 2))
    }
    place()
    const ro = new ResizeObserver(place)
    if (priceRef.current) ro.observe(priceRef.current)
    window.addEventListener('resize', place)
    return () => { ro.disconnect(); window.removeEventListener('resize', place) }
  })
  const { data: setup } = useQuery({ queryKey: ['quick-quote-machines'], queryFn: () => salesApi.getQuickQuoteMachines() })
  // The charge names to pick from: used before + the common ones (a new name can be typed)
  const { data: chargeNames } = useQuery({ queryKey: ['quick-quote-charge-names'], queryFn: () => salesApi.getQuickQuoteChargeNames() })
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
        material: saved.material ?? '', qty: String(saved.qty ?? 1), materialCostPerPiece: '',
        marginPct: s(saved.marginPct), gstPct: s(saved.gstPct ?? 18), validityDays: String(saved.validityDays ?? 15), notes: saved.notes ?? '', status: saved.status ?? 'DRAFT',
        // The single "other ₹ / pc" of older quotes becomes the first every-piece charge
        otherCostPerPiece: '', otherCostNote: '',
        perPieceCharges: [
          ...(Number(saved.materialCostPerPiece) > 0 ? [{ name: 'Material', amount: s(saved.materialCostPerPiece) }] : []),
          ...(Number(saved.otherCostPerPiece) > 0 ? [{ name: saved.otherCostNote || 'Other', amount: s(saved.otherCostPerPiece) }] : []),
          ...((saved.perPieceCharges ?? []) as { name: string; amount: number }[]).map((c) => ({ name: c.name, amount: s(c.amount) })),
          { name: '', amount: '' },
        ],
        oneTimeCharges: [...((saved.oneTimeCharges ?? []) as { name: string; amount: number }[]).map((c) => ({ name: c.name, amount: s(c.amount) })), { name: '', amount: '' }],
      })
      setSteps(saved.steps?.length ? saved.steps.map((x: Record<string, unknown>) => ({
        name: String(x.name ?? ''), machineId: String(x.machineId ?? ''), setupMin: s(x.setupMin),
        // Total time per piece (older quotes kept cycle, load and unload apart)
        timeMin: s((Number(x.cycleMin) || 0) + (Number(x.loadMin) || 0) + (Number(x.unloadMin) || 0) || ''),
        machinePrice: s(x.machinePrice), otherCost: s(x.otherCost), otherCostNote: String(x.otherCostNote ?? ''),
      })) : [blankStep()])
    } else if (isNew && setup) setHead(blankHead(setup.marginPct, setup.gstPct ?? 18))
  }, [head, isNew, saved, setup])

  const body = useMemo(() => head && ({
    ...head, qty: Number(head.qty) || 1, customerId: head.customerId || null, otherCostPerPiece: 0, otherCostNote: null, materialCostPerPiece: 0,
    perPieceCharges: head.perPieceCharges.filter((c) => c.name.trim() || Number(c.amount) > 0).map((c) => ({ name: c.name.trim() || 'Charge', amount: Number(c.amount) || 0 })),
    oneTimeCharges: head.oneTimeCharges.filter((c) => c.name.trim() || Number(c.amount) > 0).map((c) => ({ name: c.name.trim() || 'Charge', amount: Number(c.amount) || 0 })),
    steps: steps.filter((x) => x.name.trim() || x.machinePrice !== '').map((x) => ({
      name: x.name.trim() || 'Machining charge', machineId: x.machineId || null, setupMin: x.setupMin || null, cycleMin: x.timeMin || null, loadMin: null, unloadMin: null,
      machinePrice: x.machinePrice === '' ? null : x.machinePrice, otherCost: x.otherCost || null, otherCostNote: x.otherCostNote || null,
    })),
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
        breadcrumbs={[{ label: 'Quick Quote', href: '/sales/quick-quotes' }, { label: isNew ? 'New' : saved?.quoteNo ?? '' }]}
        backHref="/sales/quick-quotes"
        actions={<div className="flex flex-wrap gap-2">
          {/* Saves first, so the print shows what is on screen (notes, charges, rates) */}
          {!isNew && <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => { void qc.removeQueries({ queryKey: ['quick-quote-print', id] }); navigate(`/sales/quick-quotes/${id}/print`) } })}><Printer className="mr-2 h-4 w-4" />Rough quotation</Button>}
          {!isNew && saved?.convertedItemId && <Button variant="outline" asChild><Link to={`/master/items/${saved.convertedItemId}`}><PackagePlus className="mr-2 h-4 w-4" />Open the item</Link></Button>}
          {!isNew && !saved?.convertedItemId && canMakeItem && <Button variant="outline" onClick={() => setConverting(true)}><PackagePlus className="mr-2 h-4 w-4" />Convert to item</Button>}
          {!isNew && !saved?.convertedItemId && <Button variant="ghost" className="text-destructive" onClick={() => remove.mutate()}>Delete</Button>}
          <Button onClick={() => save.mutate()} disabled={save.isPending || !head.leadName.trim() || !head.itemName.trim()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
        </div>} />

      {saved?.convertedItemId && (
        <p className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          Won — this part is now a real item. <Link to={`/master/items/${saved.convertedItemId}`} className="font-semibold underline">Open the item</Link> to add the drawing and approve its routing.
        </p>
      )}
      {converting && saved && (
        <ConvertDialog quote={saved} onClose={() => setConverting(false)}
          onDone={(r) => { void qc.invalidateQueries({ queryKey: ['quick-quote', id] }); void qc.invalidateQueries({ queryKey: ['quick-quotes'] }); navigate(`/master/items/${r.itemId}`) }} />
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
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

          {/* Steps: one row each — setup, machine, time, machine ₹ (worked out or typed), other ₹ */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold">3. Setups — machine, time and price</h2>
              <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setSteps((a) => [...a, blankStep()])}><Plus className="mr-1 h-3.5 w-3.5" />Add setup</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="w-8 py-2 font-medium">#</th>
                    <th className="min-w-[240px] py-2 pr-2 font-medium">Setup</th>
                    <th className="w-60 py-2 pr-2 font-medium">Machine</th>
                    <th className="w-28 py-2 pr-2 font-medium">Time / pc (min)</th>
                    <th className="w-40 py-2 pr-2 font-medium">Machine ₹ / pc</th>
                    <th className="w-28 py-2 pr-2 text-right font-medium">Total ₹ / pc</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {steps.map((st, i) => {
                    const counts = (x: Step) => !!x.name.trim() || x.machinePrice !== ''
                    const named = steps.filter((x, j) => j <= i && counts(x)).length
                    const line = counts(st) ? priced?.lines.find((l) => l.sequence === named) : undefined
                    // Worked out at once from the machine's hour rate × the time (the server's figure when the rate is hidden)
                    const mc = machines.find((x) => x.id === st.machineId)
                    const rate = st.machineId ? mc?.rate ?? null : setup?.labourRate ?? null
                    const auto = rate && Number(st.timeMin) > 0
                      ? Math.round(Number(st.timeMin) * rate / 60 * 100) / 100
                      : line && !line.priceTyped ? line.timeCost : undefined
                    const typed = st.machinePrice !== ''
                    return (
                      <tr key={i} className="align-top">
                        <td className="py-2 pt-4 font-semibold text-muted-foreground">{i + 1}</td>
                        <td className="py-2 pr-2"><Input value={st.name} maxLength={255} onChange={(e) => setStep(i, 'name', e.target.value)} placeholder="e.g. VTL setup 1 (blank = just a machine charge)" aria-label={`Setup ${i + 1}`} className="h-11 text-base" /></td>
                        <td className="py-2 pr-2">
                          <Select value={st.machineId || NO_MACHINE} onValueChange={(v) => setStep(i, 'machineId', v === NO_MACHINE ? '' : v)}>
                            <SelectTrigger aria-label={`Machine for setup ${i + 1}`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_MACHINE}>By hand (labour rate)</SelectItem>
                              {machines.map((x) => <SelectItem key={x.id} value={x.id}>{x.code} · {x.typeName}{seeCost && x.rate ? ` — ₹${x.rate}/h` : ''}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="py-2 pr-2"><Input type="number" min={0} step="any" value={st.timeMin} onChange={(e) => setStep(i, 'timeMin', e.target.value)} aria-label={`Time per piece, setup ${i + 1}`} /></td>
                        <td className="py-2 pr-2">
                          {/* Filled from the machine by itself; typing a different amount uses that instead */}
                          <Input type="number" min={0} step="0.01" value={typed ? st.machinePrice : auto !== undefined ? String(auto) : ''}
                            onChange={(e) => setStep(i, 'machinePrice', e.target.value === String(auto) ? '' : e.target.value)}
                            placeholder={st.machineId && !rate ? 'type ₹' : ''} aria-label={`Machine price per piece, setup ${i + 1}`}
                            className={cn('font-semibold', typed ? 'border-amber-400' : 'bg-emerald-50 dark:bg-emerald-950/30')} />
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {typed
                              ? <button type="button" className="text-primary underline" onClick={() => setStep(i, 'machinePrice', '')}>typed — use the machine rate</button>
                              : rate && Number(st.timeMin) > 0 ? <span className="text-emerald-700">auto: {st.timeMin} min × ₹{rate}/h</span>
                              : st.machineId && !rate && seeCost ? <span className="text-destructive">machine has no hour rate — type the price</span>
                              : 'auto from the machine'}
                          </p>
                        </td>
                        <td className="py-2 pr-2 pt-4 text-right font-semibold tabular-nums">{line?.costPerPiece !== undefined ? money(line.costPerPiece) : '—'}</td>
                        <td className="py-2 pt-3">
                          <Button type="button" variant="ghost" size="icon" className="text-destructive" aria-label={`Remove setup ${i + 1}`} onClick={() => setSteps((a) => (a.length > 1 ? a.filter((_, j) => j !== i) : [blankStep()]))}><Trash2 className="h-4 w-4" /></Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                {seeCost && priced?.machining !== null && priced?.machining !== undefined && (
                  <tfoot>
                    <tr className="border-t-2 font-semibold">
                      <td colSpan={5} className="py-2 pr-2 text-right">Total of all setups / pc</td>
                      <td className="py-2 pr-2 text-right text-base tabular-nums">{money(priced.machining)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Machine ₹ / pc fills in from the machine&apos;s hour rate × the time; type your own amount to use it instead. No setup details? Just type the machine charge in a row.</p>
          </section>

          {/* Costs: material, charges on every piece, charges once, margin */}
          <section className="space-y-4 rounded-lg border bg-card p-4">
            <h2 className="text-sm font-semibold">4. Charges, markup and GST</h2>
            <div className="grid gap-4 lg:grid-cols-2">
              <ChargeList title="Every-piece charges" hint="₹ on each piece — material, packing, coating, freight… (in the price per piece)" unit="₹ / pc" names={chargeNames?.perPiece ?? []}
                rows={head.perPieceCharges} onChange={(rows) => setHead({ ...head, perPieceCharges: rows })} />
              <ChargeList title="One-time charges" hint="₹ once for the order — fixture, programming, tooling… (added to the total)" unit="₹ once" names={chargeNames?.oneTime ?? []}
                rows={head.oneTimeCharges} onChange={(rows) => setHead({ ...head, oneTimeCharges: rows })} />
            </div>
            {/* Below the charges: margin, GST, validity, status */}
            <div className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-4">
              <FormField label="Markup %" hint="Added on top of the cost per piece (price = cost x (1 + markup %))"><Input type="number" min={0} step="0.5" value={head.marginPct} onChange={set('marginPct')} /></FormField>
              <FormField label="GST %" hint="On the total"><Input type="number" min={0} max={100} step="0.5" value={head.gstPct} onChange={set('gstPct')} /></FormField>
              <FormField label="Valid for (days)"><Input type="number" min={1} value={head.validityDays} onChange={set('validityDays')} /></FormField>
              <FormField label="Status">
                <Select value={head.status} onValueChange={(v) => setHead({ ...head, status: v })}>
                  <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>{['DRAFT', 'SENT', 'WON', 'LOST'].map((x) => <SelectItem key={x} value={x}>{x.charAt(0) + x.slice(1).toLowerCase()}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            </div>
            <FormField label="Notes on the quotation"><Textarea rows={2} value={head.notes} maxLength={5000} onChange={set('notes')} placeholder="e.g. Rate is for machining only; material by you" /></FormField>
          </section>
        </div>

        {/* Price */}
        {/* Stays on screen while the form scrolls */}
        <aside ref={priceRef} style={{ top: priceTop }} className="h-fit max-h-[calc(100vh-8rem)] space-y-3 overflow-y-auto rounded-lg border-2 border-primary/40 bg-card p-4 lg:sticky">
          <h2 className="text-sm font-semibold">Price</h2>
          {!priced ? <MachineLoader label="Working out…" size="sm" /> : (<>
            {seeCost && priced.cost !== null && (
              <div className="space-y-1 text-sm">
                {/* Every cost of one piece: material, machining (total of the setups), each every-piece charge by name */}
                {(priced.material ?? 0) > 0 && <p className="flex justify-between"><span className="text-muted-foreground">Material</span><span>{money(priced.material)}</span></p>}
                <p className="flex justify-between"><span className="text-muted-foreground">Machining</span><span>{money(priced.machining)}</span></p>
                {(priced.perPieceCharges ?? []).map((c, i) => (
                  <p key={c.name + i} className="flex justify-between"><span className="text-muted-foreground">{c.name}</span><span>{money(c.amount)}</span></p>
                ))}
                {/* An older quote's single other ₹ / pc not yet moved into the list */}
                {(priced.other ?? 0) - (priced.perPieceCharges ?? []).reduce((t, c) => t + c.amount, 0) > 0.004 && (
                  <p className="flex justify-between"><span className="text-muted-foreground">Other</span><span>{money((priced.other ?? 0) - (priced.perPieceCharges ?? []).reduce((t, c) => t + c.amount, 0))}</span></p>
                )}
                <p className="flex justify-between border-t pt-1 font-semibold"><span>Cost / pc</span><span>{money(priced.cost)}</span></p>
                <p className="flex justify-between"><span className="text-muted-foreground">Markup {priced.marginPct}%</span><span>{money(priced.margin)}</span></p>
              </div>
            )}
            <div className="rounded-md bg-primary/10 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Price per piece</p>
              <p className="text-3xl font-bold tabular-nums">{money(priced.price)}</p>
              <p className="text-sm">× {priced.qty} pcs = <b>{money(priced.piecesTotal ?? priced.total)}</b></p>
              {(priced.oneTimeCharges ?? []).map((c) => <p key={c.name} className="flex justify-between text-sm"><span>+ {c.name} (once)</span><span>{money(c.amount)}</span></p>)}
              <p className="mt-1 flex justify-between border-t pt-1 font-semibold"><span>Total before GST</span><span>{money(priced.total)}</span></p>
              <p className="flex justify-between text-sm"><span>+ GST {priced.gstPct ?? 0}%</span><span>{money(priced.gstAmount ?? 0)}</span></p>
              <p className="mt-1 flex justify-between border-t pt-1 text-lg font-bold"><span>Total with GST</span><span>{money(priced.grandTotal ?? priced.total)}</span></p>
            </div>
            {seeCost && !!priced.setupInfo && <p className="text-xs text-muted-foreground">Setups cost {money(priced.setupInfo)} once — not in the price.</p>}
            {priced.warnings.map((w) => <p key={w} className="text-xs font-semibold text-destructive">{w}</p>)}
          </>)}
        </aside>
      </div>
    </div>
  )
}

/**
 * Lead won → the temporary part becomes a real item: job work (the customer's material) or our own; the customer is
 * the quote's, one picked here, or a new one made from the lead. Its steps become the item's draft routing.
 */
function ConvertDialog({ quote, onClose, onDone }: {
  quote: { id: string; leadName: string; customerId: string | null; customerName: string | null; itemName: string; materialCostPerPiece: string | number; steps: unknown[] }
  onClose: () => void; onDone: (r: { itemId: string; itemCode: string }) => void
}) {
  const [itemType, setItemType] = useState<'JOB_WORK' | 'IN_HOUSE'>(Number(quote.materialCostPerPiece) > 0 ? 'IN_HOUSE' : 'JOB_WORK')
  const [who, setWho] = useState<'quote' | 'new' | 'pick'>(quote.customerId ? 'quote' : 'new')
  const [picked, setPicked] = useState('')
  const convert = useMutation({
    mutationFn: () => salesApi.convertQuickQuote(quote.id, {
      itemType,
      customerId: who === 'quote' ? quote.customerId : who === 'pick' ? picked || null : null,
      newCustomer: who === 'new',
    }),
    onSuccess: (r) => { toast({ title: `Item ${r.itemCode} made`, description: 'Its routing is a draft from the steps: add the drawing and approve it.' }); onDone(r) },
    onError: (e) => toast({ title: 'Not converted', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Convert to item — ${quote.itemName}`}
      description={`The lead is won: make "${quote.itemName}" a real item, with a draft routing from its ${quote.steps.length} step(s).`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => convert.mutate()} disabled={convert.isPending || (who === 'pick' && !picked)}><PackagePlus className="mr-2 h-4 w-4" />{convert.isPending ? 'Making…' : 'Make the item'}</Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Whose material">
          <Select value={itemType} onValueChange={(v) => setItemType(v as typeof itemType)}>
            <SelectTrigger aria-label="Item type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="JOB_WORK">Job work — the customer sends the material</SelectItem>
              <SelectItem value="IN_HOUSE">In-house — we buy the material and sell the part</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Customer">
          <div className="space-y-2 text-sm">
            {quote.customerId && <label className="flex items-center gap-2"><input type="radio" checked={who === 'quote'} onChange={() => setWho('quote')} />{quote.customerName ?? "The quote's customer"}</label>}
            <label className="flex items-center gap-2"><input type="radio" checked={who === 'new'} onChange={() => setWho('new')} />Make a new customer: <b>{quote.leadName}</b> (with its contact)</label>
            <label className="flex items-center gap-2"><input type="radio" checked={who === 'pick'} onChange={() => setWho('pick')} />An existing customer</label>
            {who === 'pick' && <CustomerCombobox value={picked} onChange={setPicked} />}
          </div>
        </FormField>
        <p className="text-xs text-muted-foreground">The item gets the next item code. Steps become its routing (draft): operation by name, machine, setup / cycle / load / unload and other cost.</p>
      </div>
    </Modal>
  )
}

/** A list of charges, each a name and an amount; an empty row at the end to add the next */
function ChargeList({ title, hint, unit, rows, onChange, names }: { title: string; hint: string; unit: string; rows: ChargeRow[]; onChange: (rows: ChargeRow[]) => void; names: string[] }) {
  const setRow = (i: number, k: keyof ChargeRow, v: string) => {
    const next = rows.map((r, j) => (j === i ? { ...r, [k]: v } : r))
    // Typing in the last row opens a new empty one
    if (i === rows.length - 1 && v) next.push({ name: '', amount: '' })
    onChange(next)
  }
  const total = rows.reduce((t, r) => t + (Number(r.amount) || 0), 0)
  return (
    <div className="rounded-md border p-3">
      <p className="text-sm font-semibold">{title}</p>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SuggestInput value={r.name} onChange={(v) => setRow(i, 'name', v)} suggestions={names.filter((n) => !rows.some((x, j) => j !== i && x.name.trim().toLowerCase() === n.toLowerCase()))}
                placeholder="Pick or type a charge" className="h-10 text-sm" emptyText="Type the new charge name" addNewLabel="Add new charge" />
            </div>
            <Input type="number" min={0} step="0.01" value={r.amount} onChange={(e) => setRow(i, 'amount', e.target.value)} placeholder={unit} aria-label={`${title}: amount ${i + 1}`} className="w-32" />
            <Button type="button" variant="ghost" size="icon" className="text-destructive" aria-label={`Remove ${title} ${i + 1}`} disabled={rows.length === 1 && !r.name && !r.amount}
              onClick={() => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ name: '', amount: '' }])}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
      </div>
      {total > 0 && <p className="mt-2 text-right text-sm font-semibold">Total {money(total)} {unit.replace('₹ ', '')}</p>}
    </div>
  )
}
