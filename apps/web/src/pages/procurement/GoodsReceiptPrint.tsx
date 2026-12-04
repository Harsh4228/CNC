// Printable goods receipt note (/procurement/grn/:id/print): our record of what came in from the vendor —
// receipt no. and date, vendor and its challan, the PO, transport, and per line the lot, quantity received,
// accepted and rejected (with why). Print it or "Save as PDF". (The paper-challan layout, ChallanPrint, is for
// documents we send out.)
import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { printDate } from '@/components/shared/GstDocumentPrint'
import { procurementApi } from '@/lib/api'
import { assetUrl } from '@/lib/brand'

interface PrintGrn {
  id: string; grnNo: string; source?: string; receivedDate: string; vehicleNo: string | null; challanNo: string | null; challanDate: string | null; notes: string | null
  transportName: string | null; transporter: string | null; loadingName: string | null; arrivalTime: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; logoUrl: string | null; printLogoUrl: string | null }
  vendor: { name: string; code: string; gstNumber: string | null; address: string | null; phone: string | null } | null
  po: { poNo: string; poDate: string | null } | null
  items: {
    id: string; qtyReceived: string; qtyAccepted: string; qtyRejected: string; rejectionReason: string | null; description: string | null
    drawingNo: string | null; customerPartNo: string | null; materialSpec: string | null; unitPrice: string | null; lotNo: string | null
    material: { name: string; code: string; unit: string | null } | null
    item?: { name: string; code: string; unit: string | null } | null
  }[]
}

const n = (v: unknown) => Number(v ?? 0) || 0
const qty = (v: unknown) => n(v).toLocaleString('en-IN', { maximumFractionDigits: 3 })

export default function GoodsReceiptPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data: g, isLoading, error } = useQuery<PrintGrn>({ queryKey: ['grn', id, 'print'], queryFn: () => procurementApi.getGRN(id) })
  useEffect(() => { if (g) document.title = `Goods receipt ${g.grnNo}` }, [g])
  if (isLoading) return <MachineLoader label="Loading goods receipt…" />
  if (error || !g) return <div className="p-10 text-center text-destructive">Unable to load the goods receipt.</div>

  const c = g.company
  const v = g.vendor
  const logo = c.printLogoUrl ?? c.logoUrl
  const refs: [string, string | null][] = [
    ['Vendor challan', [g.challanNo, g.challanDate ? printDate(g.challanDate) : null].filter(Boolean).join(' · ') || null],
    ['Against PO', g.po ? [g.po.poNo, g.po.poDate ? printDate(g.po.poDate) : null].filter(Boolean).join(' · ') : 'Without PO'],
    ['Vehicle no.', g.vehicleNo],
    ['Transport', [g.transportName, g.transporter].filter(Boolean).join(' · ') || null],
    ['Unloaded by', [g.loadingName, g.arrivalTime].filter(Boolean).join(' · ') || null],
  ]
  const totals = g.items.reduce((s, l) => ({ rec: s.rec + n(l.qtyReceived), acc: s.acc + n(l.qtyAccepted), rej: s.rej + n(l.qtyRejected) }), { rec: 0, acc: 0, rej: 0 })

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 12mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-4xl justify-between gap-2 px-4">
        <Button variant="outline" onClick={() => navigate('/procurement/grn')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save PDF</Button>
      </div>
      <article className="mx-auto max-w-4xl bg-white p-8 text-sm text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            {logo && <img src={assetUrl(logo) ?? undefined} alt="" className="h-14 max-w-[45mm] object-contain" />}
            <div>
              <h1 className="text-xl font-bold">{c.name ?? ''}</h1>
              {c.address && <p className="whitespace-pre-line text-xs">{c.address}</p>}
              {c.email && <p className="text-xs">{c.email}</p>}
              {c.gstNumber && <p className="text-xs font-semibold">GSTIN: {c.gstNumber}</p>}
            </div>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">Goods Receipt Note</p>
            <p className="font-mono">{g.grnNo}</p>
            <p className="text-xs">Received: {printDate(g.receivedDate)}</p>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 border-b py-3 sm:grid-cols-2 print:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Received from (vendor)</p>
            <p className="font-semibold">{v?.name ?? ''}</p>
            {v?.address && <p className="whitespace-pre-line text-xs">{v.address.replace(/ · /g, '\n')}</p>}
            {v && <p className="text-xs font-semibold">GSTIN: {v.gstNumber || 'Unregistered'}</p>}
          </div>
          <div className="text-xs sm:text-right print:text-right">
            {refs.filter(([, val]) => val).map(([label, val]) => <p key={label}><b>{label}:</b> {val}</p>)}
          </div>
        </section>

        <div className="overflow-x-auto">
          <table className="mt-3 w-full border-collapse text-xs">
            <thead>
              <tr className="border-y-2 border-slate-800 text-left">
                <th className="py-1 pr-2">#</th>
                <th className="py-1 pr-2">Item / material</th>
                <th className="py-1 pr-2">Lot no.</th>
                <th className="py-1 pr-2 text-right">Received</th>
                <th className="py-1 pr-2 text-right">Accepted</th>
                <th className="py-1 text-right">Rejected</th>
              </tr>
            </thead>
            <tbody>
              {g.items.map((l, i) => {
                const what = l.material ?? l.item ?? null
                const unit = what?.unit ?? ''
                const code = l.customerPartNo?.trim() || what?.code
                const detail = [l.drawingNo ? `Drg ${l.drawingNo}` : null, l.materialSpec].filter(Boolean).join(' · ')
                return (
                  <tr key={l.id} className="border-b align-top">
                    <td className="py-1.5 pr-2">{i + 1}</td>
                    <td className="py-1.5 pr-2">
                      {code && <span className="font-mono">{code} </span>}{what?.name ?? l.description ?? ''}
                      {detail && <p className="text-[11px] text-slate-500">{detail}</p>}
                    </td>
                    <td className="py-1.5 pr-2 font-mono">{l.lotNo ?? '—'}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{qty(l.qtyReceived)} {unit}</td>
                    <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{qty(l.qtyAccepted)} {unit}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {n(l.qtyRejected) > 0 ? <>{qty(l.qtyRejected)} {unit}{l.rejectionReason && <p className="text-[11px] text-slate-500">{l.rejectionReason}</p>}</> : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            {g.items.length > 1 && (
              <tfoot>
                <tr className="border-t-2 border-slate-800 font-semibold">
                  <td className="py-1 pr-2" colSpan={3}>Total</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{qty(totals.rec)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{qty(totals.acc)}</td>
                  <td className="py-1 text-right tabular-nums">{totals.rej > 0 ? qty(totals.rej) : '—'}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {g.notes && <p className="mt-3 whitespace-pre-line text-xs"><b>Remarks:</b> {g.notes}</p>}
        <p className="mt-2 text-xs text-slate-500">Goods received subject to our inspection. Rejected quantity is to be taken back / replaced by the vendor.</p>

        <footer className="mt-12 grid grid-cols-3 gap-6 text-center text-xs">
          <div><div className="h-10" /><p className="border-t border-slate-400 pt-1">Received by (stores)</p></div>
          <div><div className="h-10" /><p className="border-t border-slate-400 pt-1">Checked by (quality)</p></div>
          <div><p>For {c.name ?? ''}</p><div className="h-6" /><p className="border-t border-slate-400 pt-1">Authorised signatory</p></div>
        </footer>
      </article>
    </div>
  )
}
