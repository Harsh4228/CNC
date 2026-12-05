// The rough quotation sent to the lead (Sales → Quote Items → Rough quotation): our letterhead, the lead, the part,
// quantity, price per piece and total, validity and notes. No internal costs on it. Print or save as PDF.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { printDate } from '@/components/shared/GstDocumentPrint'
import { assetUrl } from '@/lib/brand'
import { inWords } from '@/lib/amountInWords'
import { salesApi } from '@/lib/api'

interface PrintData {
  quoteNo: string; date: string; validityDays: number; status: string; notes: string | null
  lead: { name: string; contact: string | null; phone: string | null; email: string | null; address: string | null }
  item: { name: string; partNo: string | null; drawingNo: string | null; material: string | null }
  operations: string[]; qty: number; price: number; total: number
  piecesTotal?: number; oneTimeCharges?: { name: string; amount: number }[]
  /** The price per piece in parts (margin spread in, adds up to the price) */
  buildUp?: { name: string; amount: number }[]
  gstPct?: number; gstAmount?: number; grandTotal?: number
  company: { name: string | null; address: string | null; email: string | null; phone: string | null; gstNumber: string | null; printLogoUrl: string | null; logoUrl: string | null }
}
const money = (v: number) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function QuickQuotePrint() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [showBuildUp, setShowBuildUp] = useState(true)
  const { data: d, isLoading, error } = useQuery<PrintData>({ queryKey: ['quick-quote-print', id], queryFn: () => salesApi.getQuickQuotePrint(id!), enabled: !!id })
  useEffect(() => { if (d) document.title = `Quotation ${d.quoteNo}` }, [d])
  if (isLoading) return <MachineLoader label="Loading…" />
  if (error || !d) return <div className="p-10 text-center text-destructive">Unable to load the quotation.</div>
  const logo = assetUrl(d.company.printLogoUrl ?? d.company.logoUrl)
  const validTill = new Date(new Date(d.date).getTime() + d.validityDays * 86_400_000)
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 12mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[200mm] justify-between px-4">
        <Button variant="outline" onClick={() => navigate(`/sales/quick-quotes/${id}`)}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showBuildUp} onChange={(e) => setShowBuildUp(e.target.checked)} />Show price build-up</label>
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save PDF</Button>
        </div>
      </div>
      <article className="mx-auto max-w-[200mm] bg-white p-8 text-[13px] text-black shadow print:p-0 print:shadow-none">
        <header className="flex items-start gap-4 border-b-2 border-black pb-3">
          {logo && <img src={logo} alt="" className="h-16 max-w-[45mm] object-contain" />}
          <div className="flex-1 text-center">
            <h1 className="text-2xl font-bold">{d.company.name}</h1>
            {d.company.address && <p className="whitespace-pre-line text-xs">{d.company.address}</p>}
            <p className="text-xs">{[d.company.phone, d.company.email].filter(Boolean).join(' · ')}</p>
            {d.company.gstNumber && <p className="text-xs font-semibold">GSTIN: {d.company.gstNumber}</p>}
          </div>
        </header>
        <h2 className="my-4 text-center text-lg font-bold tracking-wide">QUOTATION</h2>
        <div className="grid grid-cols-2 gap-6">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">To</p>
            <p className="font-bold">{d.lead.name}</p>
            {d.lead.address && <p className="whitespace-pre-line text-xs">{d.lead.address}</p>}
            {d.lead.contact && <p className="text-xs">Kind attn.: {d.lead.contact}</p>}
            {(d.lead.phone || d.lead.email) && <p className="text-xs">{[d.lead.phone, d.lead.email].filter(Boolean).join(' · ')}</p>}
          </div>
          <div className="text-right text-xs">
            <p><b>Quotation no.:</b> {d.quoteNo}</p>
            <p><b>Date:</b> {printDate(d.date)}</p>
            <p><b>Valid till:</b> {printDate(validTill.toISOString())}</p>
          </div>
        </div>
        <p className="mt-4 text-xs">Dear Sir / Madam, with reference to your enquiry, we are pleased to quote as under:</p>
        <table className="mt-2 w-full border-collapse border border-black text-xs">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-black px-2 py-1 text-left">Sr.</th>
              <th className="border border-black px-2 py-1 text-left">Description</th>
              <th className="border border-black px-2 py-1 text-right">Qty</th>
              <th className="border border-black px-2 py-1 text-right">Rate / pc (₹)</th>
              <th className="border border-black px-2 py-1 text-right">Amount (₹)</th>
            </tr>
          </thead>
          <tbody>
            <tr className="align-top">
              <td className="border border-black px-2 py-1">1</td>
              <td className="border border-black px-2 py-1">
                <p className="font-semibold">{[d.item.partNo, d.item.name].filter(Boolean).join(' ')}</p>
                {d.item.drawingNo && <p>Drawing no.: {d.item.drawingNo}</p>}
                {d.item.material && <p>Material: {d.item.material}</p>}
                {d.operations.length > 0 && <p>Operations: {d.operations.join(', ')}</p>}
              </td>
              <td className="border border-black px-2 py-1 text-right">{d.qty}</td>
              <td className="border border-black px-2 py-1 text-right">{money(d.price)}</td>
              <td className="border border-black px-2 py-1 text-right font-semibold">{money(d.piecesTotal ?? d.total)}</td>
            </tr>
            {(d.oneTimeCharges ?? []).map((c, i) => (
              <tr key={c.name + i}>
                <td className="border border-black px-2 py-1">{i + 2}</td>
                <td className="border border-black px-2 py-1">{c.name} <span className="text-slate-500">(one time)</span></td>
                <td className="border border-black px-2 py-1 text-right">1</td>
                <td className="border border-black px-2 py-1 text-right">{money(c.amount)}</td>
                <td className="border border-black px-2 py-1 text-right font-semibold">{money(c.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4} className="border border-black px-2 py-1 text-right font-semibold">Total before GST</td><td className="border border-black px-2 py-1 text-right font-semibold">{money(d.total)}</td></tr>
            <tr><td colSpan={4} className="border border-black px-2 py-1 text-right">GST {d.gstPct ?? 0}%</td><td className="border border-black px-2 py-1 text-right">{money(d.gstAmount ?? 0)}</td></tr>
            <tr><td colSpan={4} className="border border-black px-2 py-1 text-right font-bold">Total with GST</td><td className="border border-black px-2 py-1 text-right font-bold">{money(d.grandTotal ?? d.total)}</td></tr>
          </tfoot>
        </table>
        <p className="mt-1 text-xs"><b>Rupees:</b> {inWords(d.grandTotal ?? d.total)}</p>
        {/* What the price per piece is made of — material, machining and each charge, adding up to the rate */}
        {showBuildUp && (d.buildUp ?? []).length > 0 && (
          <div className="mt-4 max-w-[110mm] text-xs">
            <p className="mb-1 font-semibold">Price build-up per piece</p>
            <table className="w-full border-collapse border border-black">
              <tbody>
                {(d.buildUp ?? []).map((b, i) => (
                  <tr key={b.name + i}><td className="border border-black px-2 py-0.5">{b.name}</td><td className="border border-black px-2 py-0.5 text-right">{money(b.amount)}</td></tr>
                ))}
                <tr className="font-bold"><td className="border border-black px-2 py-0.5">Rate per piece</td><td className="border border-black px-2 py-0.5 text-right">{money(d.price)}</td></tr>
              </tbody>
            </table>
          </div>
        )}
        {d.notes && (
          <div className="mt-4 rounded border border-black p-2 text-xs">
            <p className="font-semibold">Notes</p>
            <p className="whitespace-pre-line">{d.notes}</p>
          </div>
        )}
        <div className="mt-4 text-xs">
          <p className="font-semibold">Terms</p>
          <ul className="list-disc pl-5">
            <li>This is a budgetary quotation; the final price is confirmed on the approved drawing and quantity.</li>
            <li>Valid for {d.validityDays} days from the date above.</li>
          </ul>
        </div>
        <div className="mt-10 flex justify-end text-xs">
          <div className="text-center">
            <p className="font-bold">For, {d.company.name}</p>
            <p className="mt-12">(Authorised Signatory)</p>
          </div>
        </div>
      </article>
    </div>
  )
}
