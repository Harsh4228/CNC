// Goods Receipt → Receive Goods: one form for everything that comes from a vendor.
//   Pick the vendor → their open POs are offered. Pick a PO: its lines come with the pending quantity; receive what
//   came. More than pending: increase the PO to what came (amendment) or keep it as extra. Less, and the rest will
//   not come: close the rest of that line here. No PO picked: type the lines as on the vendor's challan (Without PO).
// The PO page's Receive opens this form with the PO already picked (?poId=).
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller, useFieldArray } from 'react-hook-form'
import { ReceiptNumbersPreview } from '@/components/procurement/ReceiptNumbersPreview'
import { Plus, Trash2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { cn, formatDate } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { procurementApi } from '@/lib/api'
import { formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { usePermissions } from '@/hooks/usePermissions'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type Line = {
  /** A raw material (material lot) or a bought item (casting, forging, part → Item Stock) */
  kind: 'MATERIAL' | 'ITEM'
  materialId: string
  itemId: string
  qtyReceived: string
  qtyRejected: string
  rejectionReason: string
  supplierLotNo: string
  storageLocation: string
  /** Bar stock: accepted bars and the length of each (shown for a material kept as bars) */
  bars: string
  barLengthMm: string
}

type Form = {
  vendorId: string
  challanNo: string
  challanDate: string
  vehicleNo: string
  transportName: string
  transporter: string
  loadingName: string
  arrivalTime: string
  notes: string
  items: Line[]
}

/** A PO line as the PO page gets it, with what is typed for this receipt */
interface PoLine {
  id: string; qty: string; qtyReceived: string; pendingQty: number; description: string | null
  material: { name: string; code: string; unit: string | null; shape?: string | null; barLengthMm?: string | null } | null
  item: { name: string; code: string; unit: string | null } | null
}
interface PoEntry { received: string; rejected: string; reason: string; heatNo: string; location: string; expiry: string; closeRest: boolean; bars: string; barLengthMm: string }
interface OpenPo { id: string; poNo: string; poDate: string; expectedDelivery: string | null; status: string; vendorId: string }

const EMPTY_LINE: Line = { kind: 'ITEM', materialId: '', itemId: '', qtyReceived: '', qtyRejected: '', rejectionReason: '', supplierLotNo: '', storageLocation: '', bars: '', barLengthMm: '' }
const today = () => todayISO()
const rowsOf = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : ((d as { items?: T[] })?.items ?? []))
const num = (v: unknown) => Number(v || 0) || 0
const TONES = {
  plain: 'border-border bg-muted/40 text-foreground',
  info: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
  warn: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  muted: 'border-border bg-muted text-muted-foreground',
}
/** One big quantity on a PO line (ordered / received / pending / now / left) */
function QtyTile({ label, value, unit, tone = 'plain', note }: { label: string; value: number; unit: string | null; tone?: keyof typeof TONES; note?: string }) {
  return (
    <div className={cn('rounded-md border px-3 py-2', TONES[tone])}>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-xl font-bold tabular-nums leading-tight">{value.toLocaleString('en-IN', { maximumFractionDigits: 3 })} <span className="text-xs font-medium">{unit ?? ''}</span></p>
      {note && <p className="text-[11px] opacity-80">{note}</p>}
    </div>
  )
}
const CLOSE_REASONS =['Vendor cannot supply the rest', 'No longer needed', 'Ordered elsewhere']

export default function DirectReceiptForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canApprove = usePermissions().can('procurement.approve')
  const [params] = useSearchParams()
  // Unit / weight of each picked material, by line (the combobox hands the row back when one is picked)
  const [picked, setPicked] = useState<Record<number, { unit: string; weightPerPieceKg?: string | null; shape?: string | null; barLengthMm?: string | null }>>({})

  const { register, handleSubmit, control, watch, setValue, formState: { errors } } = useForm<Form>({
    defaultValues: { vendorId: '', challanNo: '', challanDate: today(), vehicleNo: '', transportName: '', transporter: '', loadingName: '', arrivalTime: '', notes: '', items: [{ ...EMPTY_LINE }] },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const lines = watch('items')
  const vendorId = watch('vendorId')

  // ── The PO (optional) ────────────────────────────────────────────────────────
  const [poId, setPoId] = useState<string>(params.get('poId') ?? '')
  const openPos = useQuery({
    queryKey: ['purchase-orders', 'receivable', vendorId],
    enabled: !!vendorId,
    queryFn: async () => {
      const [sent, part] = await Promise.all(['SENT', 'PARTIAL'].map((status) => procurementApi.getPurchaseOrders({ vendorId, status, pageSize: 200 })))
      return [...rowsOf<OpenPo>(sent), ...rowsOf<OpenPo>(part)].sort((a, b) => a.poNo.localeCompare(b.poNo, undefined, { numeric: true }))
    },
  })
  const po = useQuery({ queryKey: ['po', poId], enabled: !!poId, queryFn: () => procurementApi.getPurchaseOrder(poId) })
  const poLines: PoLine[] = useMemo(() => (po.data?.items ?? []) as PoLine[], [po.data])
  // Opened from a PO page: the vendor comes from the PO
  useEffect(() => { if (po.data?.vendorId && !vendorId) setValue('vendorId', po.data.vendorId) }, [po.data, vendorId, setValue])
  // Another vendor picked: a PO of the old one no longer fits
  useEffect(() => { if (poId && po.data && vendorId && po.data.vendorId !== vendorId) setPoId('') }, [vendorId, po.data, poId])

  const [entry, setEntry] = useState<Record<string, PoEntry>>({})
  // Each PO line starts with its pending quantity (what is expected)
  useEffect(() => {
    setEntry(Object.fromEntries(poLines.map((l) => [l.id, { received: String(num(l.pendingQty)), rejected: '', reason: '', heatNo: '', location: '', expiry: '', closeRest: false, bars: '', barLengthMm: l.material?.shape && l.material.barLengthMm ? String(Number(l.material.barLengthMm)) : '' }])))
  }, [poLines])
  const setE = (id: string, patch: Partial<PoEntry>) => setEntry((s) => ({ ...s, [id]: { ...s[id], ...patch } }))
  const [excess, setExcess] = useState<'AMEND' | 'ACCEPT'>('AMEND')
  const [closeReason, setCloseReason] = useState('')

  const withPo = !!poId && !!po.data
  const unitOf = (l: PoLine) => (l.material ?? l.item)?.unit ?? (l.item ? 'pcs' : null)
  const overLines = poLines.filter((l) => num(entry[l.id]?.received) > num(l.pendingQty) + 1e-9)
  const closing = poLines.filter((l) => entry[l.id]?.closeRest && num(entry[l.id]?.received) < num(l.pendingQty) - 1e-9)

  const done = (title: string, description: string) => {
    for (const k of ['grns', 'stock', 'materials', 'lots', 'item-lots', 'item-stock-ledger', 'po', 'purchase-orders']) void qc.invalidateQueries({ queryKey: [k] })
    toast({ title, description })
    navigate('/procurement/grn')
  }
  const header = (f: Form) => ({
    challanNo: f.challanNo, challanDate: f.challanDate || null, vehicleNo: f.vehicleNo || null,
    transportName: f.transportName || null, transporter: f.transporter || null,
    loadingName: f.loadingName || null, arrivalTime: f.arrivalTime || null, notes: f.notes || null,
  })

  const saveDirect = useMutation({
    mutationFn: (f: Form) => procurementApi.receiveDirectGRN({
      vendorId: f.vendorId, ...header(f),
      items: f.items.map((l) => ({
        ...(l.kind === 'ITEM' ? { itemId: l.itemId } : { materialId: l.materialId }),
        qtyReceived: l.qtyReceived, qtyRejected: l.qtyRejected || 0, rejectionReason: l.rejectionReason || null,
        supplierLotNo: l.supplierLotNo || null, storageLocation: l.storageLocation || null,
        ...(l.kind === 'MATERIAL' && l.bars ? { bars: l.bars, barLengthMm: l.barLengthMm } : {}),
      })),
    }),
    onSuccess: (grn: { grnNo: string }) => done(`${grn.grnNo} booked`, 'Received without PO. Materials are in Material Stock, items in Item Stock.'),
    onError: (e: unknown) => toast({ title: 'Could not book receipt', description: apiMessage(e), variant: 'destructive' }),
  })
  const savePo = useMutation({
    mutationFn: (f: Form) => procurementApi.receiveGRN(poId, {
      ...header(f),
      excess: overLines.length ? excess : undefined,
      closeRest: closing.length ? { poItemIds: closing.map((l) => l.id), reason: closeReason.trim() } : undefined,
      items: poLines.map((l) => {
        const e = entry[l.id]
        const received = num(e?.received)
        const rejected = Math.min(num(e?.rejected), received)
        return {
          poItemId: l.id, qtyReceived: received, qtyAccepted: Math.max(received - rejected, 0), qtyRejected: rejected,
          rejectionReason: e?.reason || null, supplierLotNo: e?.heatNo || null, storageLocation: e?.location || null, expiryDate: e?.expiry || null,
          ...(e?.bars ? { bars: e.bars, barLengthMm: e.barLengthMm } : {}),
        }
      }),
    }),
    onSuccess: (r: { grnNo: string; status: string; amended?: boolean; closedShort?: number }) => done(
      `${r.grnNo} booked against PO ${po.data?.poNo ?? ''}`,
      [`PO is now ${r.status}.`, r.amended ? 'The PO was increased to what came (new revision).' : null, r.closedShort ? `${r.closedShort} line${r.closedShort === 1 ? '' : 's'} closed — the rest will not come.` : null].filter(Boolean).join(' '),
    ),
    onError: (e: unknown) => toast({ title: 'Could not book receipt', description: apiMessage(e), variant: 'destructive' }),
  })

  const submit = (f: Form) => {
    if (!withPo) return saveDirect.mutate(f)
    if (!poLines.some((l) => num(entry[l.id]?.received) > 0)) return toast({ title: 'Enter what came', description: 'At least one line needs a received quantity.', variant: 'destructive' })
    const noReason = poLines.find((l) => num(entry[l.id]?.rejected) > 0 && !entry[l.id]?.reason.trim())
    if (noReason) return toast({ title: 'Say why it was rejected', description: (noReason.material ?? noReason.item)?.code ?? '', variant: 'destructive' })
    if (closing.length && closeReason.trim().length < 3) return toast({ title: 'Say why the rest will not come', variant: 'destructive' })
    savePo.mutate(f)
  }

  const removeLine = (i: number) => {
    remove(i)
    // Picked units are keyed by line position: shift the ones after the removed line up by one
    setPicked((p) => Object.fromEntries(Object.entries(p).filter(([k]) => +k !== i).map(([k, v]) => [+k > i ? +k - 1 : +k, v])))
  }

  const previewQtys = withPo
    ? poLines.map((l) => Math.max(num(entry[l.id]?.received) - num(entry[l.id]?.rejected), 0)).filter((q) => q > 0)
    : (lines ?? []).filter((l) => (l.kind === 'ITEM' ? l.itemId : l.materialId)).map((l) => num(l.qtyReceived) - num(l.qtyRejected))
  const pos = openPos.data ?? []

  return (
    <FormPage
      title="Receive Goods"
      description="Pick the vendor, then the PO. Received on a PO = our purchase. A job-work item without a PO = the customer's own material (for their material you can also use Stores → Item inward)."
      breadcrumbs={[{ label: 'Purchase' }, { label: 'Goods Receipt', href: '/procurement/grn' }, { label: 'Receive' }]}
      backTo="/procurement/grn"
      onSubmit={handleSubmit(submit)}
      saving={saveDirect.isPending || savePo.isPending}
      submitLabel={withPo ? `Book Receipt against ${po.data?.poNo ?? 'PO'}` : 'Book Receipt'}
      actionsAt="top"
      card={false}
    >
      <div className="space-y-5">
        {/* ── The challan: the numbers this receipt gets, who sent it and against what, then how it came ── */}
        <section aria-label="Challan details" className="overflow-hidden rounded-lg border bg-card shadow-sm">
          {/* The GRN number and lot numbers this receipt will get (accepted = received − rejected) */}
          <div className="border-b bg-muted/30 px-4 py-2.5 [&>div]:rounded-none [&>div]:border-0 [&>div]:bg-transparent [&>div]:p-0">
            <ReceiptNumbersPreview vendorId={vendorId} challanNo={watch('challanNo')} qtys={previewQtys} />
          </div>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
            <FormField label="Vendor" required error={errors.vendorId?.message}>
              <Controller
                control={control}
                name="vendorId"
                rules={{ required: 'Select a vendor' }}
                render={({ field }) => <VendorCombobox value={field.value} onChange={field.onChange} addNew />}
              />
            </FormField>
            <FormField label="Purchase order" hint={!vendorId ? 'Pick the vendor first' : openPos.isLoading ? 'Loading the open POs…' : pos.length ? `${pos.length} open PO${pos.length === 1 ? '' : 's'} for this vendor` : 'No open PO — receive on the challan'}>
              <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm disabled:opacity-50" disabled={!vendorId}
                value={poId} onChange={(e) => setPoId(e.target.value)} aria-label="Purchase order">
                <option value="">Without PO — on the vendor's challan</option>
                {pos.map((p) => <option key={p.id} value={p.id}>{p.poNo} · {formatDate(p.poDate)}{p.expectedDelivery ? ` · due ${formatDate(p.expectedDelivery)}` : ''}{p.status === 'PARTIAL' ? ' · part received' : ''}</option>)}
                {/* Opened from a PO page before the list loaded */}
                {poId && po.data && !pos.some((p) => p.id === poId) && <option value={poId}>{po.data.poNo}</option>}
              </select>
            </FormField>
            <FormField label="Challan no." required error={errors.challanNo?.message} hint="Goes into the lot numbers">
              <Input {...register('challanNo', { required: 'Required', validate: (v) => v.trim() !== '' || 'Required' })} className="font-mono" />
            </FormField>
            <FormField label="Challan date" required error={errors.challanDate?.message}>
              <DateInput max={today()} {...register('challanDate', { required: 'Required' })} />
            </FormField>
          </div>
          {/* Printed on the receipt note */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t p-4 pt-3 sm:grid-cols-3 lg:grid-cols-5">
            <p className="col-span-full text-xs font-medium text-muted-foreground">How it came</p>
            <FormField label="Vehicle no."><Input {...register('vehicleNo')} placeholder="GJ-03-AB-1234" className="font-mono" /></FormField>
            <FormField label="Transport"><Input {...register('transporter')} placeholder="Tempo, courier…" /></FormField>
            <FormField label="Brought by"><Input {...register('transportName')} placeholder="Driver / person" /></FormField>
            <FormField label="Unloaded by"><Input {...register('loadingName')} placeholder="Who unloaded it" /></FormField>
            <FormField label="Arrived at"><Input type="time" {...register('arrivalTime')} /></FormField>
            <FormField label="Notes" className="col-span-2 sm:col-span-3 lg:col-span-5">
              <Textarea {...register('notes')} rows={1} className="min-h-9 resize-y" placeholder="Anything the store should know about this delivery…" />
            </FormField>
          </div>
        </section>

        {poId ? (
          po.isLoading ? <MachineLoader label="Loading the PO…" size="sm" /> : po.isError || !po.data ? <p className="text-sm text-destructive">Could not load the PO.</p> : (
            <div className="space-y-3">
              <p className="text-sm font-medium">Lines of PO {po.data.poNo} — enter what came</p>
              {poLines.map((l) => {
                const e = entry[l.id]
                if (!e) return null
                const unit = unitOf(l)
                const step = isPieceUnit(unit) ? 1 : 0.001
                const pending = num(l.pendingQty)
                const received = num(e.received)
                const over = received - pending
                const short = pending - received
                const what = l.material ?? l.item
                return (
                  <div key={l.id} className="space-y-3 rounded-md border p-3">
                    <p className="text-sm font-medium">{what ? <><span className="font-mono">{what.code}</span> · {what.name}</> : l.description}</p>
                    {/* The numbers that matter at the gate, big: what was ordered, what came before, what is still to come,
                        what comes now and what is left after this receipt */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                      <QtyTile label="Ordered" value={num(l.qty)} unit={unit} />
                      <QtyTile label="Received before" value={num(l.qtyReceived)} unit={unit} />
                      <QtyTile label="Pending" value={pending} unit={unit} tone="info" />
                      <QtyTile label="Receiving now" value={received} unit={unit} tone="ok" note={num(e.rejected) > 0 ? `To stock ${Math.max(received - num(e.rejected), 0)} · rejected ${num(e.rejected)}` : undefined} />
                      {over > 1e-9
                        ? <QtyTile label="Extra (more than pending)" value={over} unit={unit} tone="warn" />
                        : <QtyTile label={short > 1e-9 ? (e.closeRest ? 'Rest — closed' : 'Still to come after this') : 'Still to come after this'}
                            value={Math.max(short, 0)} unit={unit} tone={short > 1e-9 ? (e.closeRest ? 'muted' : 'warn') : 'ok'} note={short <= 1e-9 ? 'Line complete' : undefined} />}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                      <FormField label={unit ? `Received now (${unit})` : 'Received now'}>
                        <Input type="number" min={0} step={step} value={e.received} onChange={(ev) => setE(l.id, { received: ev.target.value })} />
                      </FormField>
                      <FormField label="Rejected"><Input type="number" min={0} step={step} value={e.rejected} placeholder="0" onChange={(ev) => setE(l.id, { rejected: ev.target.value })} /></FormField>
                      <FormField label="Supplier Lot / Heat No."><Input className="font-mono" value={e.heatNo} onChange={(ev) => setE(l.id, { heatNo: ev.target.value })} /></FormField>
                      <FormField label="Storage Location"><Input value={e.location} placeholder="e.g. Bar Rack A-1" onChange={(ev) => setE(l.id, { location: ev.target.value })} /></FormField>
                      <FormField label="Expiry"><DateInput value={e.expiry} onChange={(ev) => setE(l.id, { expiry: ev.target.value })} /></FormField>
                      {l.material?.shape && (
                        <>
                          <FormField label="Bars (accepted)" hint="Count of bars, so stock shows whole bars"><Input type="number" min={0} step={1} value={e.bars} placeholder="e.g. 20" onChange={(ev) => setE(l.id, { bars: ev.target.value })} /></FormField>
                          <FormField label="Length of each bar (mm)"><Input type="number" min={0} step="0.1" value={e.barLengthMm} placeholder="e.g. 6096" onChange={(ev) => setE(l.id, { barLengthMm: ev.target.value })} /></FormField>
                        </>
                      )}
                    </div>
                    {num(e.rejected) > 0 && (
                      <FormField label="Rejection Reason" required><Input value={e.reason} onChange={(ev) => setE(l.id, { reason: ev.target.value })} placeholder="Dimension out, surface damage…" /></FormField>
                    )}
                    {over > 1e-9 && (
                      <p className="rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{formatQty(over, unit)} more than pending — choose below what to do with the extra.</p>
                    )}
                    {pending > 0 && short > 1e-9 && (
                      canApprove ? (
                        <label className="flex items-center gap-2 text-xs">
                          <Checkbox checked={e.closeRest} onCheckedChange={(v) => setE(l.id, { closeRest: v === true })} aria-label="Rest will not come" />
                          The rest ({formatQty(short, unit)}) will not come — close this line
                        </label>
                      ) : <p className="text-xs text-muted-foreground">{formatQty(short, unit)} stays pending on the PO.</p>
                    )}
                  </div>
                )
              })}

              {overLines.length > 0 && (
                <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  <p className="font-medium">The vendor sent more than pending on {overLines.length} line{overLines.length === 1 ? '' : 's'}</p>
                  {([['AMEND', 'Increase the PO to what came', 'The PO line is raised (new revision, reason: this receipt) — nothing is extra.'],
                    ['ACCEPT', 'Keep the PO as it is, record the extra', 'The extra is noted on this receipt; the PO quantity does not change.']] as const).map(([v, label, sub]) => (
                    <label key={v} className="flex items-start gap-2">
                      <input type="radio" name="excess" className="mt-1" checked={excess === v} onChange={() => setExcess(v)} />
                      <span><b>{label}</b><br /><span className="text-xs">{sub}</span></span>
                    </label>
                  ))}
                  {!canApprove && <p className="text-xs">Above the company's allowed extra (Company rules → Purchase) this needs someone who approves purchases.</p>}
                </div>
              )}

              {closing.length > 0 && (
                <FormField label="Why will the rest not come?" required>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {CLOSE_REASONS.map((r) => <button key={r} type="button" onClick={() => setCloseReason(r)}
                      className={cn('rounded-full border px-2.5 py-0.5 text-xs', closeReason === r ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}>{r}</button>)}
                  </div>
                  <Input value={closeReason} onChange={(ev) => setCloseReason(ev.target.value)} placeholder="e.g. Vendor's mill stopped this grade" />
                </FormField>
              )}
            </div>
          )
        ) : (
        <section aria-label="Lines on the challan" className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">On the challan</h3>
              <p className="text-xs text-muted-foreground">One row per item or material. Accepted = received − rejected goes to stock.</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => append({ ...EMPTY_LINE })}>
              <Plus className="mr-1 h-3.5 w-3.5" />Add line
            </Button>
          </div>

          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full min-w-[960px] border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  <th className="w-36 px-2 py-2 font-medium">Type</th>
                  <th className="px-2 py-2 font-medium">Item / material <span className="text-destructive" aria-hidden>*</span></th>
                  <th className="w-32 px-2 py-2 text-right font-medium">Received <span className="text-destructive" aria-hidden>*</span></th>
                  <th className="w-28 px-2 py-2 text-right font-medium">Rejected</th>
                  <th className="w-28 px-2 py-2 text-right font-medium">To stock</th>
                  <th className="w-40 px-2 py-2 font-medium">Supplier lot / heat no.</th>
                  <th className="w-40 px-2 py-2 font-medium">Storage location</th>
                  <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
          {fields.map((field, i) => {
            const kind = lines?.[i]?.kind ?? 'MATERIAL'
            const unit = kind === 'ITEM' ? 'pcs' : picked[i]?.unit
            const whole = isPieceUnit(unit)
            const received = Number(lines?.[i]?.qtyReceived || 0)
            const rejected = Number(lines?.[i]?.qtyRejected || 0)
            const accepted = Math.max(received - rejected, 0)
            const step = whole ? 1 : 0.001
            const lineErr = errors.items?.[i]
            const bars = kind === 'MATERIAL' && !!picked[i]?.shape
            const err = (m?: string) => m ? <p role="alert" className="mt-1 text-xs text-destructive">{m}</p> : null
            return (
              <Fragment key={field.id}>
                <tr className="align-top">
                  <td className="px-3 py-2.5 text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-2">
                    <Controller control={control} name={`items.${i}.kind`} render={({ field: k }) => (
                      <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label={`Line ${i + 1} type`}>
                        {([['ITEM', 'Item'], ['MATERIAL', 'Material']] as const).map(([v, l]) => (
                          <button key={v} type="button" aria-pressed={k.value === v}
                            onClick={() => { k.onChange(v); setValue(`items.${i}.materialId`, ''); setValue(`items.${i}.itemId`, '') }}
                            className={cn('rounded px-2.5 py-1 text-xs font-medium', k.value === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
                            {l}
                          </button>
                        ))}
                      </div>
                    )} />
                  </td>
                  <td className="min-w-[16rem] px-2 py-2" aria-label={kind === 'ITEM' ? 'Item' : 'Material'}>
                    {kind === 'ITEM' ? (
                      <Controller
                        control={control}
                        name={`items.${i}.itemId`}
                        rules={{ validate: (v, all) => !!poId || all.items[i]?.kind !== 'ITEM' || !!v || 'Select an item' }}
                        render={({ field: f }) => <ItemCombobox addNew value={f.value} onChange={(id) => f.onChange(id)} />}
                      />
                    ) : (
                      <Controller
                        control={control}
                        name={`items.${i}.materialId`}
                        rules={{ validate: (v, all) => !!poId || all.items[i]?.kind === 'ITEM' || !!v || 'Select a material' }}
                        render={({ field: f }) => (
                          <MaterialCombobox
                            addNew
                            value={f.value}
                            onChange={(id, m) => {
                              f.onChange(id)
                              setPicked((p) => ({ ...p, [i]: m ? { unit: m.unit, weightPerPieceKg: m.weightPerPieceKg, shape: m.shape, barLengthMm: m.barLengthMm } : (undefined as never) }))
                              setValue(`items.${i}.barLengthMm`, m?.shape && m.barLengthMm ? String(Number(m.barLengthMm)) : '')
                            }}
                          />
                        )}
                      />
                    )}
                    {err(kind === 'ITEM' ? lineErr?.itemId?.message : lineErr?.materialId?.message)}
                  </td>
                  <td className="px-2 py-2">
                    <div className="relative">
                      <Input aria-label={`Line ${i + 1} received`} className="pr-10 text-right tabular-nums"
                        type="number" step={step} min={step} placeholder={whole ? '0' : '0.000'}
                        {...register(`items.${i}.qtyReceived`, {
                        validate: (v) => !!poId || (Number(v) > 0 && (!whole || Number.isInteger(Number(v)))) || (whole ? 'Whole number of pieces' : 'Must be greater than 0'),
                      })} />
                      {unit && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{unit}</span>}
                    </div>
                    {err(lineErr?.qtyReceived?.message)}
                  </td>
                  <td className="px-2 py-2">
                    <Input aria-label={`Line ${i + 1} rejected`} className="text-right tabular-nums"
                      type="number" step={step} min={0} placeholder="0"
                      {...register(`items.${i}.qtyRejected`, {
                        validate: (v) => {
                          if (!v || poId) return true
                          if (whole && !Number.isInteger(Number(v))) return 'Whole number of pieces'
                          return Number(v) <= received || 'More than received'
                        },
                      })} />
                    {err(lineErr?.qtyRejected?.message)}
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    {unit && received > 0
                      ? <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{formatQty(accepted, unit, picked[i]?.weightPerPieceKg)}</span>
                      : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} supplier lot or heat no.`} {...register(`items.${i}.supplierLotNo`)} className="font-mono" /></td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} storage location`} {...register(`items.${i}.storageLocation`)} placeholder="Bar Rack A-1" /></td>
                  <td className="px-2 py-2 text-right">
                    {fields.length > 1 && (
                      <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground hover:text-destructive" onClick={() => removeLine(i)} aria-label={`Remove line ${i + 1}`} title="Remove line">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
                {/* Only when needed: bar count / length for bar stock, and why something was rejected */}
                {(bars || rejected > 0) && (
                  <tr className="bg-muted/20">
                    <td />
                    <td colSpan={8} className="px-2 pb-3 pt-1">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {bars && (
                          <>
                            <FormField label="Bars (accepted)" hint="So stock shows whole bars">
                              <Input type="number" min={0} step={1} placeholder="e.g. 20" {...register(`items.${i}.bars`)} />
                            </FormField>
                            <FormField label="Length of each bar (mm)">
                              <Input type="number" min={0} step="0.1" placeholder="e.g. 6096" {...register(`items.${i}.barLengthMm`)} />
                            </FormField>
                          </>
                        )}
                        {rejected > 0 && (
                          <FormField label="Why rejected" required error={lineErr?.rejectionReason?.message} className="sm:col-span-2">
                            <Input {...register(`items.${i}.rejectionReason`, { validate: (v) => !!poId || rejected <= 0 || v.trim() !== '' || 'Say why it was rejected' })} placeholder="Dimension out, surface damage…" />
                          </FormField>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
              </tbody>
              {/* Totals of all lines, per unit (pieces and kg are never added together) */}
              {(() => {
                const byUnit = new Map<string, { received: number; rejected: number; lines: number }>()
                fields.forEach((_, i) => {
                  const kind = lines?.[i]?.kind ?? 'MATERIAL'
                  const unit = kind === 'ITEM' ? 'pcs' : picked[i]?.unit
                  if (!unit) return
                  const t = byUnit.get(unit) ?? { received: 0, rejected: 0, lines: 0 }
                  t.received += Number(lines?.[i]?.qtyReceived || 0)
                  t.rejected += Number(lines?.[i]?.qtyRejected || 0)
                  t.lines += 1
                  byUnit.set(unit, t)
                })
                const totals = [...byUnit.entries()]
                const cell = (pick: (t: { received: number; rejected: number }) => number, tone = '') => totals.length
                  ? <div className="space-y-0.5">{totals.map(([u, t]) => <div key={u} className={cn('tabular-nums', tone)}>{formatQty(pick(t), u)}</div>)}</div>
                  : <span className="text-muted-foreground">—</span>
                return (
                  <tfoot>
                    <tr className="border-t-2 bg-muted/40 align-top text-sm font-semibold">
                      <td className="px-3 py-2.5" />
                      <td colSpan={2} className="px-2 py-2.5">
                        Total
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{fields.length} line{fields.length === 1 ? '' : 's'}</span>
                      </td>
                      <td className="px-2 py-2.5 text-right">{cell(t => t.received)}</td>
                      <td className="px-2 py-2.5 text-right">{cell(t => t.rejected, 'text-red-700 dark:text-red-400')}</td>
                      <td className="px-2 py-2.5 text-right">{cell(t => Math.max(t.received - t.rejected, 0), 'text-emerald-700 dark:text-emerald-400')}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )
              })()}
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Items go into Stores → Stock → Items as a lot; material into its stock with the heat no.</p>
        </section>
        )}
      </div>
    </FormPage>
  )
}
