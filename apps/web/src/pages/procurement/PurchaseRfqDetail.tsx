// One purchase RFQ (/procurement/rfqs/:id): the vendors asked (print the RFQ for each, enter their rates), the
// comparison grid — lines down, vendors across, the lowest rate marked — and the award: pick a vendor per line
// (the cheapest is pre-picked) and make the draft purchase orders.
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, Trophy } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { procurementApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

interface Line { id: string; label: string; qty: number; unit: string | null; neededBy: string | null; awardedVendorId: string | null; poNo: string | null }
interface Vendor {
  vendorId: string; name: string; code: string; quoteRef: string | null; repliedAt: string | null
  address?: string | null; gstNumber?: string | null; email?: string | null; phone?: string | null
}
interface Quote { rfqLineId: string; vendorId: string; unitPrice: number; taxPct: number; leadDays: number | null; notes: string | null }
export interface Rfq {
  id: string; rfqNo: string; title: string; replyBy: string | null; status: 'OPEN' | 'AWARDED' | 'CANCELLED'; notes: string | null
  lines: Line[]; vendors: Vendor[]; quotes: Quote[]
  comparison: { bestVendorByLine: Record<string, string | null>; vendors: Record<string, { linesQuoted: number; value: number; cheapestLines: number }> }
}

export default function PurchaseRfqDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const { data: rfq, isLoading, error, refetch } = useQuery<Rfq>({ queryKey: ['purchase-rfq', id], queryFn: () => procurementApi.getPurchaseRfq(id) })
  const editable = canEdit('procurement') && rfq?.status === 'OPEN'
  const [ratesFor, setRatesFor] = useState<Vendor | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState<'award' | 'cancel' | null>(null)
  const [newVendor, setNewVendor] = useState('')

  const quoteOf = useMemo(() => {
    const m = new Map<string, Quote>()
    for (const q of rfq?.quotes ?? []) m.set(`${q.rfqLineId}|${q.vendorId}`, q)
    return m
  }, [rfq])
  const open = (rfq?.lines ?? []).filter(l => !l.poNo)
  const choiceOf = (l: Line) => picked[l.id] ?? rfq?.comparison.bestVendorByLine[l.id] ?? ''
  const awards = open.filter(l => choiceOf(l)).map(l => ({ rfqLineId: l.id, vendorId: choiceOf(l) }))

  const refresh = () => { qc.invalidateQueries({ queryKey: ['purchase-rfq', id] }); qc.invalidateQueries({ queryKey: ['purchase-rfqs'] }) }
  const award = useMutation({
    mutationFn: () => procurementApi.awardRfq(id, { awards }),
    onSuccess: (r: { purchaseOrders: { poNo: string }[] }) => {
      setConfirm(null); refresh(); qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      toast({ title: `Draft purchase order${r.purchaseOrders.length === 1 ? '' : 's'} made`, description: r.purchaseOrders.map(p => p.poNo).join(', ') + ' — check and send them from Purchase orders.' })
    },
    onError: (e) => { setConfirm(null); toast({ title: 'Not awarded', description: serverMessage(e), variant: 'destructive' }) },
  })
  const cancel = useMutation({
    mutationFn: () => procurementApi.cancelRfq(id),
    onSuccess: () => { setConfirm(null); refresh(); toast({ title: 'RFQ cancelled' }) },
    onError: (e) => { setConfirm(null); toast({ title: 'Not cancelled', description: serverMessage(e), variant: 'destructive' }) },
  })
  const addVendor = useMutation({
    mutationFn: (vendorId: string) => procurementApi.addRfqVendor(id, vendorId),
    onSuccess: () => { setNewVendor(''); refresh(); toast({ title: 'Vendor added' }) },
    onError: (e) => toast({ title: 'Not added', description: serverMessage(e), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading RFQ…" />
  if (error || !rfq) return <div className="p-10 text-center"><p className="text-destructive">Could not load this RFQ.</p><Button variant="outline" className="mt-3" onClick={() => { void refetch() }}>Try again</Button></div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={`RFQ ${rfq.rfqNo}`}
        description={`${rfq.title}${rfq.replyBy ? ` · answers by ${formatDate(rfq.replyBy)}` : ''}`}
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Purchase RFQs', href: '/procurement/rfqs' }, { label: rfq.rfqNo }]}
        actions={editable && <Button variant="ghost" className="text-destructive" onClick={() => setConfirm('cancel')}>Cancel RFQ</Button>}
      />
      <StatusBadge status={rfq.status} />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Vendors asked</CardTitle>
          <CardDescription>Print the RFQ for each vendor; when they answer, enter their rates.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {rfq.vendors.map(v => {
            const c = rfq.comparison.vendors[v.vendorId]
            return (
              <div key={v.vendorId} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-sm last:border-0">
                <span><b>{v.name}</b> <span className="text-xs text-muted-foreground">{v.code}</span>
                  <span className="block text-xs text-muted-foreground">{v.repliedAt ? `Answered ${formatDate(v.repliedAt)}${v.quoteRef ? ` · ref ${v.quoteRef}` : ''} · ${c?.linesQuoted ?? 0} of ${rfq.lines.length} lines, ${formatCurrency(c?.value ?? 0)}` : 'No answer yet'}</span>
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => navigate(`/procurement/rfqs/${rfq.id}/print?vendorId=${v.vendorId}`)}><Printer className="mr-1 h-3 w-3" />Print</Button>
                  {editable && <Button size="sm" onClick={() => setRatesFor(v)}>{v.repliedAt ? 'Change rates' : 'Enter rates'}</Button>}
                </span>
              </div>
            )
          })}
          {editable && (
            <div className="max-w-md">
              <VendorCombobox value={newVendor} addNew placeholder="Ask one more vendor…" onChange={(vid) => { setNewVendor(vid); if (vid) addVendor.mutate(vid) }} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Compare</CardTitle>
          <CardDescription>Rates before GST. <Trophy className="inline h-3 w-3 text-emerald-600" /> marks the lowest rate (equal rates: shorter lead time). Pick the vendor per line, then make the purchase orders.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm" style={{ minWidth: `${320 + rfq.vendors.length * 160}px` }}>
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-3">Line</th>
                {rfq.vendors.map(v => <th key={v.vendorId} className="p-3">{v.name}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rfq.lines.map(l => (
                <tr key={l.id}>
                  <td className="p-3 align-top">
                    <p className="font-medium">{l.label}</p>
                    <p className="text-xs text-muted-foreground">{l.qty} {l.unit ?? ''}{l.neededBy ? ` · by ${formatDate(l.neededBy)}` : ''}</p>
                    {l.poNo && <p className="text-xs text-emerald-700">On {l.poNo}</p>}
                  </td>
                  {rfq.vendors.map(v => {
                    const q = quoteOf.get(`${l.id}|${v.vendorId}`)
                    const best = rfq.comparison.bestVendorByLine[l.id] === v.vendorId
                    const chosen = l.awardedVendorId === v.vendorId || (!l.poNo && choiceOf(l) === v.vendorId)
                    if (!q) return <td key={v.vendorId} className="p-3 align-top text-xs text-muted-foreground">—</td>
                    return (
                      <td key={v.vendorId} className={`p-3 align-top ${chosen ? 'bg-primary/5' : ''}`}>
                        <label className={`flex items-start gap-2 ${editable && !l.poNo ? 'cursor-pointer' : ''}`}>
                          {editable && !l.poNo && (
                            <input type="radio" name={`line-${l.id}`} className="mt-1 h-4 w-4" checked={choiceOf(l) === v.vendorId}
                              onChange={() => setPicked(p => ({ ...p, [l.id]: v.vendorId }))} aria-label={`Buy ${l.label} from ${v.name}`} />
                          )}
                          <span>
                            <span className="font-medium tabular-nums">{formatCurrency(q.unitPrice)}</span>{best && <Trophy className="ml-1 inline h-3 w-3 text-emerald-600" aria-label="lowest" />}
                            <span className="block text-xs text-muted-foreground">GST {q.taxPct}%{q.leadDays != null ? ` · ${q.leadDays} days` : ''}</span>
                            <span className="block text-xs text-muted-foreground">= {formatCurrency(q.unitPrice * l.qty)}</span>
                            {q.notes && <span className="block text-xs">{q.notes}</span>}
                          </span>
                        </label>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {editable && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {!awards.length && <p className="text-sm text-muted-foreground">Enter at least one vendor's rates to award.</p>}
          <Button onClick={() => setConfirm('award')} disabled={!awards.length || award.isPending}>Make purchase orders ({awards.length} {awards.length === 1 ? 'line' : 'lines'})</Button>
        </div>
      )}

      <RatesDialog rfq={rfq} vendor={ratesFor} quoteOf={quoteOf} onClose={() => setRatesFor(null)} onSaved={refresh} />
      <ConfirmDialog
        open={confirm === 'award'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Make the purchase orders?"
        description={`One draft purchase order per chosen vendor, at their quoted rates (${awards.length} ${awards.length === 1 ? 'line' : 'lines'}). You send them from Purchase orders.`}
        confirmLabel="Make purchase orders"
        variant="default"
        isLoading={award.isPending}
        onConfirm={() => award.mutate()}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Cancel ${rfq.rfqNo}?`}
        description="The RFQ and the rates entered stay on record; nothing can be awarded from it any more."
        confirmLabel="Cancel RFQ"
        isLoading={cancel.isPending}
        onConfirm={() => cancel.mutate()}
      />
    </div>
  )
}

function RatesDialog({ rfq, vendor, quoteOf, onClose, onSaved }: { rfq: Rfq; vendor: Vendor | null; quoteOf: Map<string, Quote>; onClose: () => void; onSaved: () => void }) {
  type Draft = { rate: string; tax: string; lead: string; notes: string }
  const [rows, setRows] = useState<Record<string, Draft>>({})
  const [ref, setRef] = useState('')
  const [openFor, setOpenFor] = useState<string | null>(null)
  if (vendor && openFor !== vendor.vendorId) {
    setOpenFor(vendor.vendorId)
    setRef(vendor.quoteRef ?? '')
    setRows(Object.fromEntries(rfq.lines.map(l => {
      const q = quoteOf.get(`${l.id}|${vendor.vendorId}`)
      return [l.id, { rate: q ? String(q.unitPrice) : '', tax: q ? String(q.taxPct) : '18', lead: q?.leadDays != null ? String(q.leadDays) : '', notes: q?.notes ?? '' }]
    })))
  }
  if (!vendor && openFor) setOpenFor(null)
  const save = useMutation({
    mutationFn: () => procurementApi.saveRfqQuotes(rfq.id, {
      vendorId: vendor?.vendorId, quoteRef: ref || null,
      lines: rfq.lines.filter(l => Number(rows[l.id]?.rate) > 0).map(l => ({
        rfqLineId: l.id, unitPrice: rows[l.id].rate, taxPct: rows[l.id].tax || 18, leadDays: rows[l.id].lead || null, notes: rows[l.id].notes || null,
      })),
    }),
    onSuccess: () => { onSaved(); toast({ title: `Rates of ${vendor?.name} saved` }); onClose() },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const set = (lineId: string, patch: Partial<Draft>) => setRows(r => ({ ...r, [lineId]: { ...r[lineId], ...patch } }))
  return (
    <Modal open={!!vendor} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Rates from ${vendor?.name ?? ''}`}
      description="Leave a rate empty for a line the vendor did not quote."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save rates'}</Button></>}>
      <div className="space-y-3">
        <FormField label="Vendor's quotation ref."><Input value={ref} maxLength={100} onChange={(e) => setRef(e.target.value)} /></FormField>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="p-1">Line</th><th className="p-1">Rate (₹/unit)</th><th className="p-1">GST %</th><th className="p-1">Lead days</th><th className="p-1">Notes</th></tr></thead>
            <tbody>
              {rfq.lines.map(l => (
                <tr key={l.id}>
                  <td className="p-1 text-xs">{l.label}<span className="block text-muted-foreground">{l.qty} {l.unit ?? ''}</span></td>
                  <td className="p-1"><Input type="number" min={0} step="0.01" className="h-9 w-28" value={rows[l.id]?.rate ?? ''} onChange={(e) => set(l.id, { rate: e.target.value })} aria-label={`Rate for ${l.label}`} /></td>
                  <td className="p-1"><Input type="number" min={0} max={100} className="h-9 w-20" value={rows[l.id]?.tax ?? ''} onChange={(e) => set(l.id, { tax: e.target.value })} aria-label={`GST for ${l.label}`} /></td>
                  <td className="p-1"><Input type="number" min={0} max={365} className="h-9 w-20" value={rows[l.id]?.lead ?? ''} onChange={(e) => set(l.id, { lead: e.target.value })} aria-label={`Lead days for ${l.label}`} /></td>
                  <td className="p-1"><Input className="h-9" maxLength={255} value={rows[l.id]?.notes ?? ''} onChange={(e) => set(l.id, { notes: e.target.value })} aria-label={`Notes for ${l.label}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  )
}
