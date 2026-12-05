// One printable A4 layout for the GST documents that are not invoices: credit notes, debit notes and job-work
// delivery challans. The page passes what to show; this draws the seller, the other party, the lines and (when
// given) the tax totals, with "Print / Save PDF". The tax invoice keeps its own page (dispatch/InvoicePrint).
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inWords } from '@/lib/amountInWords'
import { assetUrl } from '@/lib/brand'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })
export const printMoney = (v: unknown) => inr.format(Number(v) || 0)
export const printDate = (d?: string | null) =>
  (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

export interface PrintParty { label: string; name: string | null; gstin?: string | null; address?: string | null; extra?: string | null }
export interface PrintLine { key: string; code?: string | null; name: string; hsn?: string | null; qty: number | string; unit?: string | null; rate?: number | string | null; amount?: number | string | null }
export interface PrintTotals { subtotal: number | string; cgst: number | string; sgst: number | string; igst: number | string; total: number | string }

interface Props {
  title: string
  number: string
  date: string | null
  cancelled?: boolean
  draft?: boolean
  seller: { name: string | null; gstNumber: string | null; address: string | null; phone?: string | null; email?: string | null; printLogoUrl?: string | null } | null
  party: PrintParty
  /** Right-hand reference lines: original invoice, GRN, vehicle… */
  refs: { label: string; value: string | null | undefined }[]
  lines: PrintLine[]
  totals?: PrintTotals
  /** Shown above the signature: declarations (job work), reason, notes */
  remarks?: ReactNode
  backTo: string
  /** Second signature box (e.g. "Received by the job worker") */
  receiverSignature?: string
  /** E-invoice details printed with the QR (credit notes with an IRN) */
  einvoice?: { irn: string; ackNo: string | null; ackDate: string | null; qrImage: string | null } | null
  /** Extra buttons next to Print (e.g. E-way bill JSON of a challan) */
  toolbar?: ReactNode
}

/** IRN, acknowledgement and the signed QR, as the GST rules want them on the printed document */
export function EinvoiceBlock({ irn, ackNo, ackDate, qrImage }: { irn: string; ackNo: string | null; ackDate: string | null; qrImage: string | null }) {
  return (
    <section className="flex items-start justify-between gap-4 border-b py-3 text-xs">
      <div className="min-w-0 space-y-0.5">
        <p><b>IRN:</b> <span className="break-all font-mono">{irn}</span></p>
        {ackNo && <p><b>Ack. no.:</b> {ackNo}{ackDate ? ` · ${printDate(ackDate)}` : ''}</p>}
        <p className="text-slate-500">E-invoice registered on the GST invoice registration portal</p>
      </div>
      {qrImage && <img src={qrImage} alt={`E-invoice QR code for IRN ${irn}`} className="h-28 w-28 shrink-0" />}
    </section>
  )
}

export function GstDocumentPrint(p: Props) {
  const navigate = useNavigate()
  const money = (v: unknown) => printMoney(v)
  const interState = !!p.totals && Number(p.totals.igst) > 0
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 12mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-4xl justify-between gap-2 px-4">
        <Button variant="outline" onClick={() => navigate(p.backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <div className="flex flex-wrap items-center gap-3">
          {p.toolbar}
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save PDF</Button>
        </div>
      </div>
      {!p.seller?.gstNumber && (
        <p role="alert" className="no-print mx-auto mb-4 max-w-4xl rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Your company GSTIN is not set. Add it in Admin → Settings before sending this document.
        </p>
      )}
      <article className="mx-auto max-w-4xl bg-white p-8 text-sm text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-800 pb-4">
          <div className="flex items-start gap-3">
          {/* The company's document logo (Admin → Settings) */}
          {p.seller?.printLogoUrl && <img src={assetUrl(p.seller.printLogoUrl) ?? undefined} alt="" className="h-14 max-w-[45mm] object-contain" />}
          <div>
            <h1 className="text-xl font-bold">{p.seller?.name ?? ''}</h1>
            {p.seller?.address && <p className="whitespace-pre-line text-xs">{p.seller.address}</p>}
            {(p.seller?.phone || p.seller?.email) && <p className="text-xs">{[p.seller.phone, p.seller.email].filter(Boolean).join(' · ')}</p>}
            {p.seller?.gstNumber && <p className="text-xs font-semibold">GSTIN: {p.seller.gstNumber}</p>}
          </div>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">{p.title}</p>
            <p className="font-mono">{p.number}</p>
            <p className="text-xs">Date: {printDate(p.date)}</p>
            {p.draft && <p className="mt-1 font-bold text-amber-700">DRAFT — not issued</p>}
            {p.cancelled && <p className="mt-1 font-bold text-red-700">CANCELLED</p>}
          </div>
        </header>

        {p.einvoice && <EinvoiceBlock {...p.einvoice} />}
        <section className="grid grid-cols-1 gap-4 border-b py-3 sm:grid-cols-2 print:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">{p.party.label}</p>
            <p className="font-semibold">{p.party.name}</p>
            {p.party.address && <p className="whitespace-pre-line text-xs">{p.party.address}</p>}
            {p.party.extra && <p className="text-xs">{p.party.extra}</p>}
            {p.party.gstin !== undefined && <p className="text-xs font-semibold">GSTIN: {p.party.gstin || 'Unregistered'}</p>}
          </div>
          <div className="text-xs sm:text-right print:text-right">
            {p.refs.filter(r => r.value).map(r => <p key={r.label}><b>{r.label}:</b> {r.value}</p>)}
          </div>
        </section>

        <div className="overflow-x-auto">
          <table className="mt-3 w-full border-collapse text-xs">
            <thead>
              <tr className="border-y-2 border-slate-800 text-left">
                <th className="py-1 pr-2">#</th><th className="py-1 pr-2">Description</th><th className="py-1 pr-2">HSN</th>
                <th className="py-1 pr-2 text-right">Qty</th><th className="py-1 pr-2 text-right">Rate</th><th className="py-1 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {p.lines.map((l, i) => (
                <tr key={l.key} className="border-b align-top">
                  <td className="py-1 pr-2">{i + 1}</td>
                  <td className="py-1 pr-2">{l.code && <span className="font-mono">{l.code} </span>}{l.name}</td>
                  <td className="py-1 pr-2 font-mono">{l.hsn || '—'}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{Number(l.qty)} {l.unit ?? ''}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{l.rate == null ? '—' : money(l.rate)}</td>
                  <td className="py-1 text-right tabular-nums">{l.amount == null ? '—' : money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-3 flex flex-wrap justify-between gap-6">
          <div className="max-w-md text-xs">
            {p.totals && <p><b>Amount in words:</b> {inWords(Number(p.totals.total) || 0)}</p>}
            {p.remarks && <div className="mt-2 space-y-1">{p.remarks}</div>}
          </div>
          {p.totals && (
            <table className="text-xs">
              <tbody>
                <tr><td className="pr-6 font-semibold">Taxable value</td><td className="text-right font-semibold tabular-nums">{money(p.totals.subtotal)}</td></tr>
                {interState
                  ? <tr><td className="pr-6">IGST</td><td className="text-right tabular-nums">{money(p.totals.igst)}</td></tr>
                  : <>
                      <tr><td className="pr-6">CGST</td><td className="text-right tabular-nums">{money(p.totals.cgst)}</td></tr>
                      <tr><td className="pr-6">SGST</td><td className="text-right tabular-nums">{money(p.totals.sgst)}</td></tr>
                    </>}
                <tr className="border-t-2 border-slate-800 text-sm font-bold"><td className="pr-6 pt-1">Total</td><td className="pt-1 text-right tabular-nums">{money(p.totals.total)}</td></tr>
              </tbody>
            </table>
          )}
        </section>

        <footer className="mt-10 flex justify-between gap-6 text-xs">
          {p.receiverSignature
            ? <div className="text-center"><div className="h-12" /><p className="border-t border-slate-400 px-8 pt-1">{p.receiverSignature}</p></div>
            : <span />}
          <div className="text-center"><p>For {p.seller?.name ?? ''}</p><div className="h-12" /><p className="border-t border-slate-400 px-8 pt-1">Authorised signatory</p></div>
        </footer>
      </article>
    </div>
  )
}
