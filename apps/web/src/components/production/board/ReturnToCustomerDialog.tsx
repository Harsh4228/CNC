// The customer takes pieces back part-way: how many from each stage they reached (not started, done up to an
// operation, finished, from finished goods) go back on a return challan (RC-…). Pieces being worked, at a vendor or
// in rework must be recorded / received first. Also: the return challans already made for this work order.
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
import { formatDate } from '@/lib/utils'
import { errMsg, useRefreshProduction } from './boardUi'

const today = () => new Date().toISOString().slice(0, 10)

/** Shared header fields of a return challan */
export function ReturnHeaderFields({ value, onChange, askCustomer }: {
  value: ReturnHeaderState; onChange: (v: ReturnHeaderState) => void; askCustomer?: boolean
}) {
  const set = (k: keyof ReturnHeaderState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value })
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {askCustomer && (
        <FormField label="Customer" required className="sm:col-span-2" hint="No customer is linked to this work order — pick whose material it is">
          <VendorCombobox value={value.customerId} onChange={(v) => onChange({ ...value, customerId: v })} />
        </FormField>
      )}
      <FormField label="Why does it go back?" required className="sm:col-span-2">
        <Textarea value={value.reason} onChange={set('reason')} rows={2} maxLength={1000} placeholder="e.g. Customer stopped the order — taking the pieces as they are" />
      </FormField>
      <FormField label="Date" required><Input type="date" value={value.returnDate} onChange={set('returnDate')} /></FormField>
      <FormField label="Challan no." hint="Blank = next number (RC-…)"><Input value={value.returnNo} maxLength={100} onChange={set('returnNo')} placeholder="Automatic" /></FormField>
      <FormField label="Vehicle no."><Input value={value.vehicleNo} maxLength={50} onChange={set('vehicleNo')} placeholder="GJ-01-AA-1234" /></FormField>
      <FormField label="Transporter"><Input value={value.transporter} maxLength={255} onChange={set('transporter')} /></FormField>
    </div>
  )
}

export interface ReturnHeaderState { customerId: string; reason: string; returnDate: string; returnNo: string; vehicleNo: string; transporter: string }
export const emptyReturnHeader = (): ReturnHeaderState => ({ customerId: '', reason: '', returnDate: today(), returnNo: '', vehicleNo: '', transporter: '' })
export const returnHeaderBody = (h: ReturnHeaderState) => ({
  reason: h.reason.trim(), returnDate: h.returnDate || undefined, returnNo: h.returnNo.trim() || undefined,
  vehicleNo: h.vehicleNo.trim() || undefined, transporter: h.transporter.trim() || undefined, ...(h.customerId ? { customerId: h.customerId } : {}),
})

export function ReturnToCustomerDialog({ open, woId, woNo, onClose }: { open: boolean; woId: string; woNo: string; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const qc = useQueryClient()
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [head, setHead] = useState<ReturnHeaderState>(emptyReturnHeader)
  useEffect(() => { if (open) { setQtys({}); setHead(emptyReturnHeader()) } }, [open])
  const { data, isLoading } = useQuery({ queryKey: ['wo-return-stages', woId], queryFn: () => productionApi.getReturnStages(woId), enabled: open })
  const stages = data?.stages ?? []
  const total = stages.reduce((s, st) => s + (Math.floor(Number(qtys[st.key]) || 0)), 0)
  const over = stages.find((st) => (Number(qtys[st.key]) || 0) > st.qty)

  const save = useMutation({
    mutationFn: () => productionApi.returnToCustomer(woId, {
      ...returnHeaderBody(head),
      lines: stages.map((st) => ({ stage: st.key, qty: Math.floor(Number(qtys[st.key]) || 0) })).filter((l) => l.qty > 0),
    }),
    onSuccess: (r: { id: string; returnNo: string; qty: number }) => {
      toast({ title: `${r.qty} pcs go back on ${r.returnNo}`, description: 'Print the return challan from the work order (Returned to customer).' })
      refresh()
      for (const k of ['wo-return-stages', 'material-returns', 'item-lots', 'finished-goods']) void qc.invalidateQueries({ queryKey: [k] })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not make the return challan', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Return to customer — ${woNo}`}
      description="The customer takes pieces back as they are. Pick how many from each stage; a return challan goes with them and the pieces leave production."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending || total < 1 || !!over || head.reason.trim().length < 3 || (!data?.customer && !head.customerId)}>
          <Undo2 className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : `Return ${total || ''} pcs`}
        </Button>
      </>}>
      {isLoading ? <MachineLoader label="Loading the pieces…" size="sm" /> : (
        <div className="space-y-4">
          {data && !data.returnable && (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              {data.status === 'PLANNED' ? 'This work order is not released: send the issued stock back to its lot (Issued vs made), then return it from Stores → Stock.' : `This work order is ${data.status.toLowerCase()} — nothing can go back from it.`}
            </p>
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
                </div>
              ))}
            </div>
          )}
          {over && <p className="text-sm text-destructive">{over.label}: only {over.qty} pcs.</p>}
          {!!data?.busy && (
            <p className="text-xs text-muted-foreground">{data.busy} pcs are being worked, at a vendor or in rework — record or receive them first to send them back.</p>
          )}
          {data?.customer && <p className="text-sm">Goes back to <b>{data.customer.name}</b></p>}
          <ReturnHeaderFields value={head} onChange={setHead} askCustomer={!!data && !data.customer} />
        </div>
      )}
    </Modal>
  )
}

/** Return challans of a work order (or a lot): number, date, how many from which stage, print, bill the work done */
export function ReturnChallansList({ woId, itemLotId }: { woId?: string; itemLotId?: string }) {
  const { data } = useQuery({ queryKey: ['material-returns', woId, itemLotId], queryFn: () => productionApi.getMaterialReturns({ woId, itemLotId }) })
  const canBill = usePermissions().can('finance.edit')
  const [billing, setBilling] = useState<MaterialReturnRow | null>(null)
  const rows: MaterialReturnRow[] = data ?? []
  if (!rows.length) return null
  return (
    <div className="rounded-md border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900 dark:bg-violet-950/30">
      <p className="mb-2 text-sm font-semibold">Returned to the customer</p>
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
              <Link to={`/production/material-returns/${r.id}/print`} className="inline-flex items-center gap-1 text-primary hover:underline"><Printer className="h-3.5 w-3.5" />Print challan</Link>
            </span>
          </li>
        ))}
      </ul>
      <BillReturnDialog ret={billing} onClose={() => setBilling(null)} />
    </div>
  )
}

/** One invoice for the work done on pieces returned part-way: a rate per stage (blank = not billed) */
function BillReturnDialog({ ret, onClose }: { ret: MaterialReturnRow | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [rates, setRates] = useState<Record<string, string>>({})
  useEffect(() => { setRates({}) }, [ret])
  const lines = ret?.lines ?? []
  const total = lines.reduce((s, l) => s + l.qty * (Number(rates[l.stage]) || 0), 0)
  const bill = useMutation({
    mutationFn: () => dispatchApi.billReturn(ret!.id, { rates: lines.map((l) => ({ stage: l.stage, unitPrice: Number(rates[l.stage]) || 0 })).filter((x) => x.unitPrice > 0) }),
    onSuccess: (inv) => {
      toast({ title: `Invoice ${inv.invNo} made (draft)`, description: 'Check it and send it from Dispatch → Invoices.' })
      for (const k of ['material-returns', 'invoices']) void qc.invalidateQueries({ queryKey: [k] })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not make the invoice', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open={!!ret} onOpenChange={(o) => { if (!o) onClose() }} title={`Bill the work done — ${ret?.returnNo ?? ''}`}
      description="The customer took these pieces back part-way. Give the rate per piece for the work done on each stage; leave a line blank to not bill it. GST is added at the company rate."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => bill.mutate()} disabled={bill.isPending || total <= 0}><Receipt className="mr-2 h-4 w-4" />{bill.isPending ? 'Making…' : `Make invoice (₹${total.toLocaleString('en-IN', { maximumFractionDigits: 2 })} + GST)`}</Button>
      </>}>
      <div className="divide-y rounded-md border">
        {lines.map((l) => (
          <div key={l.stage} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1"><p className="text-sm font-medium">{l.stage}</p><p className="text-xs text-muted-foreground">{l.qty} pcs</p></div>
            <span className="text-sm text-muted-foreground">₹</span>
            <Input type="number" min={0} step="0.01" placeholder="Rate / pc" aria-label={`Rate for ${l.stage}`} className="h-9 w-28"
              value={rates[l.stage] ?? ''} onChange={(e) => setRates((r) => ({ ...r, [l.stage]: e.target.value }))} />
            <span className="w-24 text-right text-sm font-semibold tabular-nums">₹{(l.qty * (Number(rates[l.stage]) || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
          </div>
        ))}
      </div>
    </Modal>
  )
}
