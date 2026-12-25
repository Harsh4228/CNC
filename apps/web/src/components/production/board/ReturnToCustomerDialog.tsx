// The customer takes pieces back part-way: how many from each stage they reached (not started, done up to an
// operation, finished, from finished goods) go back on a return challan (RC-…). Pieces being worked, at a vendor or
// in rework must be recorded / received first. Also: the return challans already made for this batch.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, Receipt, Undo2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi, productionApi, type MaterialReturnRow } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'
import { formatDate } from '@/lib/utils'
import { errMsg, useRefreshProduction } from './boardUi'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const today = () => todayISO()

/** Shared header fields of a return challan */
export function ReturnHeaderFields({ value, onChange, askCustomer }: {
  value: ReturnHeaderState; onChange: (v: ReturnHeaderState) => void; askCustomer?: boolean
}) {
  const set = (k: keyof ReturnHeaderState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value })
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {askCustomer && (
        <FormField label="Customer" required className="sm:col-span-2" hint="No customer is linked to this batch — pick whose material it is">
          <VendorCombobox value={value.customerId} onChange={(v) => onChange({ ...value, customerId: v })} />
        </FormField>
      )}
      <FormField label="Why does it go back?" required className="sm:col-span-2">
        <Textarea value={value.reason} onChange={set('reason')} rows={2} maxLength={1000} placeholder="e.g. Customer stopped the order — taking the pieces as they are" />
      </FormField>
      <FormField label="Date" required><DateInput value={value.returnDate} onChange={set('returnDate')} /></FormField>
      <FormField label="Challan no." hint="Blank = next number (RC-…)"><Input value={value.returnNo} maxLength={100} onChange={set('returnNo')} placeholder="Automatic" /></FormField>
      <FormField label="Vehicle no."><Input value={value.vehicleNo} maxLength={50} onChange={set('vehicleNo')} placeholder="GJ-01-AA-1234" /></FormField>
      <FormField label="Transport name" hint="Who takes it (printed on the challan)"><Input value={value.transportName} maxLength={100} onChange={set('transportName')} /></FormField>
      <FormField label="Transport" hint="Vehicle / courier kind (e.g. Activa, tempo)"><Input value={value.transporter} maxLength={255} onChange={set('transporter')} /></FormField>
      <FormField label="Loading name"><Input value={value.loadingName} maxLength={100} onChange={set('loadingName')} /></FormField>
      <FormField label="Time"><Input type="time" value={value.loadingTime} onChange={set('loadingTime')} /></FormField>
      <FormField label="Transporter ID" hint="GSTIN / TRANSIN, for the e-way bill"><Input value={value.transporterId} maxLength={15} onChange={set('transporterId')} className="font-mono uppercase" /></FormField>
      <FormField label="LR no."><Input value={value.lrNo} maxLength={100} onChange={set('lrNo')} /></FormField>
      <FormField label="Distance (km)" hint="Road distance, for the e-way bill (blank = from PIN codes)"><Input type="number" min={0} max={4000} value={value.distanceKm} onChange={set('distanceKm')} /></FormField>
    </div>
  )
}

export interface ReturnHeaderState { customerId: string; reason: string; returnDate: string; returnNo: string; vehicleNo: string; transporter: string; transporterId: string; lrNo: string; distanceKm: string; transportName: string; loadingName: string; loadingTime: string }
export const emptyReturnHeader = (): ReturnHeaderState => ({ customerId: '', reason: '', returnDate: today(), returnNo: '', vehicleNo: '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', transportName: '', loadingName: '', loadingTime: '' })
export const returnHeaderBody = (h: ReturnHeaderState) => ({
  reason: h.reason.trim(), returnDate: h.returnDate || undefined, returnNo: h.returnNo.trim() || undefined,
  vehicleNo: h.vehicleNo.trim() || undefined, transporter: h.transporter.trim() || undefined,
  transporterId: h.transporterId.trim().toUpperCase() || undefined, lrNo: h.lrNo.trim() || undefined, distanceKm: h.distanceKm === '' ? undefined : Number(h.distanceKm),
  transportName: h.transportName.trim() || undefined, loadingName: h.loadingName.trim() || undefined, loadingTime: h.loadingTime || undefined,
  ...(h.customerId ? { customerId: h.customerId } : {}),
})

export function ReturnToCustomerDialog({ open, woId, woNo, onClose }: { open: boolean; woId: string; woNo: string; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const qc = useQueryClient()
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [head, setHead] = useState<ReturnHeaderState>(emptyReturnHeader)
  const [rates, setRates] = useState<Record<string, string>>({})
  const [margin, setMargin] = useState<string | null>(null)
  const perms = usePermissions()
  const canInvoice = perms.can('finance.edit')
  const seeCosts = perms.can('costing.view')
  useEffect(() => { if (open) { setQtys({}); setHead(emptyReturnHeader()); setRates({}); setMargin(null) } }, [open])
  const { data, isLoading } = useQuery({ queryKey: ['wo-return-stages', woId], queryFn: () => productionApi.getReturnStages(woId), enabled: open })
  const stages = data?.stages ?? []
  const own = !!data?.ownGoods
  // Our own goods are sold: the rate per stage starts from what the pieces cost so far + the margin
  const { data: cost } = useQuery({ queryKey: ['wo-stage-costs', woId], queryFn: () => dispatchApi.getStageCosts(woId), enabled: open && own && seeCosts })
  const marginPct = margin === null ? cost?.marginPct ?? 0 : Number(margin) || 0
  const costOf = (st: { jobCardId: string | null }) => cost ? (st.jobCardId ? cost.byJobCard[st.jobCardId] ?? cost.notStarted : cost.notStarted) : null
  const suggested = (st: { jobCardId: string | null }) => { const c = costOf(st); return c && c.costPerPiece > 0 ? Math.round(c.costPerPiece * (1 + marginPct / 100) * 100) / 100 : 0 }
  const rateOf = (st: { key: string; jobCardId: string | null }) => rates[st.key] ?? (suggested(st) ? String(suggested(st)) : '')
  const qtyOf = (key: string) => Math.floor(Number(qtys[key]) || 0)
  const total = stages.reduce((s, st) => s + qtyOf(st.key), 0)
  const value = stages.reduce((s, st) => s + qtyOf(st.key) * (Number(rateOf(st)) || 0), 0)
  const unpriced = own && stages.some((st) => qtyOf(st.key) > 0 && !(Number(rateOf(st)) > 0))
  const over = stages.find((st) => (Number(qtys[st.key]) || 0) > st.qty)
  const money = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

  const save = useMutation({
    mutationFn: () => productionApi.returnToCustomer(woId, {
      ...returnHeaderBody(head),
      lines: stages.map((st) => ({ stage: st.key, qty: qtyOf(st.key) })).filter((l) => l.qty > 0),
      ...(own ? { rates: stages.filter((st) => qtyOf(st.key) > 0).map((st) => ({ stage: st.key, unitPrice: Number(rateOf(st)) || 0 })) } : {}),
    }),
    onSuccess: (r: { id: string; returnNo: string; qty: number; invoice?: { invNo: string } | null }) => {
      toast({
        title: r.invoice ? `${r.qty} pcs go on invoice ${r.invoice.invNo} with challan ${r.returnNo}` : `${r.qty} pcs go back on ${r.returnNo}`,
        description: r.invoice ? 'Dispatch → Invoices: send the invoice, then E-invoice / E-way bill. Print the challan from the batch.' : 'Print the challan and make its e-way bill from the batch (Returned to the customer).',
      })
      refresh()
      for (const k of ['wo-return-stages', 'material-returns', 'item-lots', 'finished-goods']) void qc.invalidateQueries({ queryKey: [k] })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not make the return challan', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Send to customer as it is — ${woNo}`}
      description="The batch stops and the pieces go to the customer in the state they are in now. Pick how many from each stage; a challan goes with them and the pieces leave production. Then bill the work done on the challan (cost so far + margin)."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || total < 1 || !!over || head.reason.trim().length < 3 || (!data?.customer && !head.customerId) || unpriced || (own && !canInvoice)}>
          <Undo2 className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : own ? `Send ${total || ''} pcs + make invoice${value ? ` (${money(value)} + GST)` : ''}` : `Send back ${total || ''} pcs`}
        </Button>
      </>}>
      {isLoading ? <MachineLoader label="Loading the pieces…" size="sm" /> : (
        <div className="space-y-4">
          {data && !data.returnable && (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              {data.status === 'PLANNED' ? 'This batch is not released: send the issued stock back to its lot (Issued vs made), then return it from Stores → Stock.' : `This batch is ${data.status.toLowerCase()} — nothing can go back from it.`}
            </p>
          )}
          {data && (own ? (
            <p className="rounded-md border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100">
              <b>Our own material — this is a sale.</b> The tax invoice is made in this same step (it must go with the goods), at the rate per piece below: what each stage cost so far + your margin. The challan goes along; the e-way bill is made from the invoice.
              {!canInvoice && <b className="block pt-1 text-red-700">You cannot make invoices — ask someone from Finance to send these goods.</b>}
            </p>
          ) : (
            <p className="rounded-md border border-violet-300 bg-violet-50 p-3 text-sm text-violet-900 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100">
              <b>The customer's own material — not a sale.</b> It goes back on a delivery challan (with their challan no.) and its e-way bill; bill the work done afterwards (Bill work done, cost + margin).
            </p>
          ))}
          {own && seeCosts && cost && (
            <div className="flex flex-wrap items-end gap-3">
              <FormField label="Margin on cost %"><Input type="number" min={0} max={500} step="0.5" className="h-9 w-28" value={margin ?? String(cost.marginPct)} onChange={(e) => { setMargin(e.target.value); setRates({}) }} /></FormField>
              {cost.material && <p className="pb-2 text-xs text-muted-foreground">Material {cost.material.code ?? ''}: {cost.material.kgPerPiece} kg × ₹{cost.material.ratePerKg} = {money(cost.material.perPiece)} / pc</p>}
            </div>
          )}
          {stages.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No piece can go back right now.</p>
          ) : (
            <div className="divide-y rounded-md border">
              {stages.map((st) => (
                <div key={st.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{st.label}</p>
                    <p className="text-xs text-muted-foreground"><b className="text-foreground">{st.qty}</b> pcs at this stage</p>
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setQtys((q) => ({ ...q, [st.key]: String(st.qty) }))}>All</Button>
                  <Input type="number" min={0} max={st.qty} step={1} placeholder="0" aria-label={`Pieces from ${st.label}`}
                    className="h-9 w-24" value={qtys[st.key] ?? ''} onChange={(e) => setQtys((q) => ({ ...q, [st.key]: e.target.value }))} />
                  {own && (<>
                    <span className="text-sm text-muted-foreground">@ ₹</span>
                    <Input type="number" min={0} step="0.01" placeholder="Rate / pc" aria-label={`Rate for ${st.label}`} className="h-9 w-28"
                      value={rateOf(st)} onChange={(e) => setRates((r) => ({ ...r, [st.key]: e.target.value }))} />
                  </>)}
                  {own && costOf(st) && (
                    <p className="w-full text-xs text-muted-foreground">
                      Cost so far {money(costOf(st)!.costPerPiece)} / pc{costOf(st)!.breakdown.filter((b) => b.perPiece).length ? ` (${costOf(st)!.breakdown.filter((b) => b.perPiece).map((b) => `Op ${b.seq} ${b.name} ${money(b.perPiece ?? 0)}`).join(' + ')}${costOf(st)!.materialPerPiece ? ` + material ${money(costOf(st)!.materialPerPiece)}` : ''})` : ''}
                      {costOf(st)!.missing.length > 0 && <span className="text-amber-700"> · not in the cost: {costOf(st)!.missing.join(', ')}</span>}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
          {over && <p className="text-sm text-destructive">{over.label}: only {over.qty} pcs.</p>}
          {unpriced && <p className="text-sm text-destructive">Give the rate per piece for every stage you send — our own goods are sold.</p>}
          {!!data?.busy && (
            <p className="text-xs text-muted-foreground">{data.busy} pcs are being worked, at a vendor or in rework — record or receive them first to send them back.</p>
          )}
          {data?.customer && <p className="text-sm">Goes to <b>{data.customer.name}</b></p>}
          <ReturnHeaderFields value={head} onChange={setHead} askCustomer={!!data && !data.customer} />
        </div>
      )}
    </Modal>
  )
}

/** Return challans of a batch (or a lot): number, date, how many from which stage, print, bill the work done */
export function ReturnChallansList({ woId, itemLotId }: { woId?: string; itemLotId?: string }) {
  const { data } = useQuery({ queryKey: ['material-returns', woId, itemLotId], queryFn: () => productionApi.getMaterialReturns({ woId, itemLotId }) })
  const canBill = usePermissions().can('finance.edit')
  const [billing, setBilling] = useState<MaterialReturnRow | null>(null)
  const rows: MaterialReturnRow[] = data ?? []
  if (!rows.length) return null
  return (
    <div className="rounded-md border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900 dark:bg-violet-950/30">
      <p className="mb-2 text-sm font-semibold">Sent to the customer as it is</p>
      <ul className="space-y-1.5 text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono font-semibold">{r.returnNo}</span>
            <span className="text-muted-foreground">{formatDate(r.returnDate)}</span>
            <span><b>{r.qty}</b> pcs — {r.lines.map((l) => `${l.qty} ${l.stage.charAt(0).toLowerCase()}${l.stage.slice(1)}`).join(', ')}</span>
            <span className="ml-auto flex items-center gap-3">
              {r.woId && (r.invoiceNo
                ? <Link to="/dispatch/invoices" className="text-xs text-emerald-700 hover:underline">Billed on {r.invoiceNo}</Link>
                : canBill && <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => setBilling(r)}><Receipt className="h-3.5 w-3.5" />Bill work done</button>)}
              {/* The customer's own material: the e-way bill goes on the challan (our own goods: on the invoice) */}
              {r.itemType === 'JOB_WORK' && <EwayBillButton url={`/production/material-returns/${r.id}/eway-bill`} />}
              <Link to={`/production/material-returns/${r.id}/print`} className="inline-flex items-center gap-1 text-primary hover:underline"><Printer className="h-3.5 w-3.5" />Print challan</Link>
            </span>
          </li>
        ))}
      </ul>
      <BillReturnDialog ret={billing} onClose={() => setBilling(null)} />
    </div>
  )
}

/**
 * One invoice for the work done on pieces sent as they are: per stage the actual cost so far (time booked × machine
 * rate for every operation done, + our own material) and the company margin fill the rate; it can be changed.
 */
export function BillReturnDialog({ ret, onClose }: { ret: MaterialReturnRow | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [rates, setRates] = useState<Record<string, string>>({})
  const [margin, setMargin] = useState<string | null>(null)
  useEffect(() => { setRates({}); setMargin(null) }, [ret])
  const { data: cost, isLoading } = useQuery({ queryKey: ['return-cost', ret?.id], queryFn: () => dispatchApi.getReturnCost(ret!.id), enabled: !!ret })
  const marginPct = margin === null ? cost?.marginPct ?? 0 : Number(margin) || 0
  const lines = ret?.lines ?? []
  const costOf = (stage: string) => cost?.lines.find((c) => c.stage === stage)
  const suggested = (stage: string) => {
    const c = costOf(stage)
    return c && c.costPerPiece > 0 ? Math.round(c.costPerPiece * (1 + marginPct / 100) * 100) / 100 : 0
  }
  const rateOf = (stage: string) => rates[stage] ?? (suggested(stage) ? String(suggested(stage)) : '')
  const total = lines.reduce((s, l) => s + l.qty * (Number(rateOf(l.stage)) || 0), 0)
  const money = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  const bill = useMutation({
    mutationFn: () => dispatchApi.billReturn(ret!.id, { rates: lines.map((l) => ({ stage: l.stage, unitPrice: Number(rateOf(l.stage)) || 0 })).filter((x) => x.unitPrice > 0) }),
    onSuccess: (inv) => {
      toast({ title: `Invoice ${inv.invNo} made (draft)`, description: 'Check it and send it from Dispatch → Invoices.' })
      for (const k of ['material-returns', 'invoices']) void qc.invalidateQueries({ queryKey: [k] })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not make the invoice', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open={!!ret} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Bill the work done — ${ret?.returnNo ?? ''}`}
      description="The rate per piece is filled from what the work really cost so far (time booked on each operation × the machine rate, plus our own material) and your margin. Change any rate; leave one blank to not bill it. GST is added at the company rate."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => bill.mutate()} disabled={bill.isPending || total <= 0}><Receipt className="mr-2 h-4 w-4" />{bill.isPending ? 'Making…' : `Make invoice (${money(total)} + GST)`}</Button>
      </>}>
      {isLoading ? <MachineLoader label="Working out the cost…" size="sm" /> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <FormField label="Margin on cost %" hint="Company default from costing settings">
              <Input type="number" min={0} max={500} step="0.5" className="h-9 w-28" value={margin ?? String(cost?.marginPct ?? 0)}
                onChange={(e) => { setMargin(e.target.value); setRates({}) }} />
            </FormField>
            {cost?.material && <p className="text-xs text-muted-foreground">Our material {cost.material.code ?? ''}: {cost.material.kgPerPiece} kg × ₹{cost.material.ratePerKg}/kg = <b>{money(cost.material.perPiece)}</b> per piece</p>}
          </div>
          <div className="divide-y rounded-md border">
            {lines.map((l) => {
              const c = costOf(l.stage)
              return (
                <div key={l.stage} className="space-y-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1"><p className="text-sm font-medium">{l.stage}</p><p className="text-xs text-muted-foreground">{l.qty} pcs</p></div>
                    <span className="text-sm text-muted-foreground">₹</span>
                    <Input type="number" min={0} step="0.01" placeholder="Rate / pc" aria-label={`Rate for ${l.stage}`} className="h-9 w-28"
                      value={rateOf(l.stage)} onChange={(e) => setRates((r) => ({ ...r, [l.stage]: e.target.value }))} />
                    <span className="w-28 text-right text-sm font-semibold tabular-nums">{money(l.qty * (Number(rateOf(l.stage)) || 0))}</span>
                  </div>
                  {c && (c.breakdown.length > 0 || c.materialPerPiece > 0) && (
                    <p className="text-xs text-muted-foreground">
                      Cost so far per piece: {[...c.breakdown.filter((b) => b.perPiece).map((b) => `Op ${b.seq} ${b.name} ${money(b.perPiece ?? 0)}`), ...(c.materialPerPiece ? [`material ${money(c.materialPerPiece)}`] : [])].join(' + ') || '—'}
                      {' '}= <b className="text-foreground">{money(c.costPerPiece)}</b>{marginPct ? <> → with {marginPct}% margin <b className="text-foreground">{money(suggested(l.stage))}</b></> : null}
                    </p>
                  )}
                  {c && c.missing.length > 0 && <p className="text-xs text-amber-700">Not in the cost: {c.missing.join(', ')} — add it to the rate yourself.</p>}
                  {c && !c.breakdown.length && !c.materialPerPiece && <p className="text-xs text-muted-foreground">No work was done on these pieces.</p>}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </Modal>
  )
}
