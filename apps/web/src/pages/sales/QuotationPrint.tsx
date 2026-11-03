import { useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { salesApi } from '@/lib/api'
import type { QuotationDocument } from '@/types'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { MachineLoader } from '@/components/shared/MachineLoader'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })
const qtyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })
const dateFmt = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

// ── Amount in words (Indian numbering: thousand, lakh, crore) ──
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`)
const threeDigits = (n: number) => {
  const h = Math.floor(n / 100), r = n % 100
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ')
}
function inWords(amount: number): string {
  const rupees = Math.floor(amount)
  const paise = Math.round((amount - rupees) * 100)
  const parts: string[] = []
  let n = rupees
  const crore = Math.floor(n / 1e7); n %= 1e7
  const lakh = Math.floor(n / 1e5); n %= 1e5
  const thousand = Math.floor(n / 1e3); n %= 1e3
  if (crore) parts.push(`${threeDigits(crore)} Crore`)
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`)
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`)
  if (n) parts.push(threeDigits(n))
  const words = `Rupees ${parts.join(' ') || 'Zero'}`
  return `${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`
}

/**
 * The customer's copy of a quotation (Sales → Quotation → Print / PDF). Data comes from
 * GET /sales/quotations/:id/document, which carries prices and terms only — never costs or margins.
 */
export default function QuotationPrint() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data: doc, isLoading, error } = useQuery<QuotationDocument>({
    queryKey: ['quotation-document', id],
    queryFn: () => salesApi.quotationDocument(id!),
    enabled: !!id,
  })

  useEffect(() => {
    if (doc) document.title = `Quotation ${doc.quotation.quotNo} — ${doc.customer.name}`
  }, [doc])

  if (isLoading) return <MachineLoader label="Loading quotation..." />
  if (error || !doc) return <div className="p-10 text-center text-destructive">{(error as any)?.response?.data?.message ?? 'Quotation not found'}</div>

  const { quotation: q, company: c, customer: cu, lines, summary: s, terms } = doc
  const otherTerms = (terms.other ?? '').split('\n').map((t) => t.trim()).filter(Boolean)
  const draft = q.status === 'DRAFT'

  return (
    <div className="quote-print min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          .no-print { display: none !important; }
          .quote-sheet { box-shadow: none !important; margin: 0 !important; width: auto !important; padding: 0 !important; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          tr { page-break-inside: avoid; }
        }
      `}</style>

      <div className="no-print mx-auto mb-4 flex w-[210mm] max-w-full items-center justify-between px-2">
        <Button variant="outline" onClick={() => (window.history.length > 1 ? navigate(-1) : window.close())}>
          <ArrowLeft className="mr-2 h-4 w-4" />Back
        </Button>
        <div className="flex items-center gap-3">
          {draft && <span className="text-sm text-amber-700">Draft — not sent yet</span>}
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save as PDF</Button>
        </div>
      </div>

      <div className="quote-sheet relative mx-auto w-[210mm] max-w-full bg-white p-[12mm] text-[12px] leading-snug text-slate-900 shadow-lg">
        {draft && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
            <span className="rotate-[-30deg] text-[90px] font-bold tracking-widest text-slate-200/70">DRAFT</span>
          </div>
        )}

        {/* Letterhead */}
        <header className="relative flex items-start justify-between border-b-2 border-slate-800 pb-3">
          <div className="flex items-start gap-3">
            {c.logoUrl ? <img src={c.logoUrl} alt="" className="h-14 w-auto object-contain" /> : <BrandLogo className="h-14" />}
            <div>
              <h1 className="text-xl font-bold uppercase tracking-wide">{c.name}</h1>
              {c.address && <p className="whitespace-pre-line text-slate-600">{c.address}</p>}
              <p className="text-slate-600">
                {[c.phone && `Phone: ${c.phone}`, c.email && `Email: ${c.email}`].filter(Boolean).join(' · ')}
              </p>
              {c.gstNumber && <p className="font-medium">GSTIN: {c.gstNumber}</p>}
            </div>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold tracking-widest text-slate-800">QUOTATION</p>
            <table className="ml-auto mt-1 text-left">
              <tbody>
                <tr><td className="pr-3 text-slate-500">Quotation No.</td><td className="font-mono font-semibold">{q.quotNo}</td></tr>
                <tr><td className="pr-3 text-slate-500">Date</td><td>{dateFmt(q.date)}</td></tr>
                <tr><td className="pr-3 text-slate-500">Valid until</td><td>{dateFmt(q.validUntil)}</td></tr>
                {q.rfqNo && <tr><td className="pr-3 text-slate-500">Your enquiry</td><td className="font-mono">{q.rfqNo}</td></tr>}
              </tbody>
            </table>
          </div>
        </header>

        {/* Customer */}
        <section className="relative mt-4 grid grid-cols-2 gap-6">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">To</p>
            <p className="text-sm font-semibold">{cu.name}</p>
            {cu.address && <p className="whitespace-pre-line">{cu.address}</p>}
            {cu.state && <p>{cu.state}</p>}
            {cu.gstNumber && <p className="font-medium">GSTIN: {cu.gstNumber}</p>}
          </div>
          {(cu.contactPerson || cu.phone || cu.email) && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Kind attention</p>
              {cu.contactPerson && <p className="font-medium">{cu.contactPerson}</p>}
              {cu.phone && <p>{cu.phone}</p>}
              {cu.email && <p>{cu.email}</p>}
            </div>
          )}
        </section>

        <p className="relative mt-4">
          Dear Sir / Madam,<br />
          Thank you for your enquiry. We are pleased to quote our best prices for the following parts, manufactured as per your drawings:
        </p>

        {/* Items */}
        <table className="relative mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-slate-800 text-left text-[11px] uppercase tracking-wide text-white">
              <th className="px-2 py-1.5 w-8">Sr</th>
              <th className="px-2 py-1.5">Part description</th>
              <th className="px-2 py-1.5">Drawing / Rev</th>
              <th className="px-2 py-1.5 text-right">Qty (pcs)</th>
              <th className="px-2 py-1.5 text-right">Rate / pc</th>
              <th className="px-2 py-1.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.sr} className="border-b border-slate-200 align-top">
                <td className="px-2 py-1.5">{l.sr}</td>
                <td className="px-2 py-1.5">
                  <p className="font-medium">{l.description}</p>
                  <p className="text-[11px] text-slate-500">
                    Our code {l.itemCode}{l.customerPartNo ? ` · Your part no. ${l.customerPartNo}` : ''}
                  </p>
                </td>
                <td className="px-2 py-1.5 font-mono text-[11px]">{l.drawingNo ? `${l.drawingNo} / ${l.drawingRevision ?? '—'}` : '—'}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{qtyFmt.format(l.qty)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{inr.format(l.unitPrice)}</td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">{inr.format(l.totalPrice)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <section className="relative mt-3 flex justify-between gap-6">
          <p className="max-w-[55%] self-end text-[11px] italic text-slate-600">{inWords(s.grandTotal)}</p>
          <table className="w-[45%] text-right">
            <tbody>
              <tr><td className="py-0.5 text-slate-600">Sub-total</td><td className="py-0.5 tabular-nums">{inr.format(s.subtotal)}</td></tr>
              {s.discountAmount > 0 && (
                <tr><td className="py-0.5 text-slate-600">Discount ({s.discountPct}%)</td><td className="py-0.5 tabular-nums">− {inr.format(s.discountAmount)}</td></tr>
              )}
              {s.discountAmount > 0 && (
                <tr><td className="py-0.5 text-slate-600">Taxable value</td><td className="py-0.5 tabular-nums">{inr.format(s.taxableAmount)}</td></tr>
              )}
              <tr><td className="py-0.5 text-slate-600">GST ({s.taxPct}%)</td><td className="py-0.5 tabular-nums">{inr.format(s.taxAmount)}</td></tr>
              <tr className="border-t-2 border-slate-800 text-sm font-bold">
                <td className="pt-1">Grand total</td><td className="pt-1 tabular-nums">{inr.format(s.grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* Terms */}
        <section className="relative mt-6 break-inside-avoid">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Terms &amp; conditions</p>
          <table className="w-full">
            <tbody className="align-top">
              {terms.payment && <tr><td className="w-28 py-0.5 font-medium">Payment</td><td className="py-0.5 whitespace-pre-line">{terms.payment}</td></tr>}
              {terms.delivery && <tr><td className="py-0.5 font-medium">Delivery</td><td className="py-0.5 whitespace-pre-line">{terms.delivery}</td></tr>}
              {terms.freight && <tr><td className="py-0.5 font-medium">Freight</td><td className="py-0.5 whitespace-pre-line">{terms.freight}</td></tr>}
              <tr><td className="py-0.5 font-medium">Validity</td><td className="py-0.5">This offer is valid until {dateFmt(q.validUntil)}.</td></tr>
            </tbody>
          </table>
          {otherTerms.length > 0 && (
            <ol className="ml-5 mt-1 list-decimal space-y-0.5">{otherTerms.map((t, i) => <li key={i}>{t}</li>)}</ol>
          )}
          {q.notes && <p className="mt-2 whitespace-pre-line"><span className="font-medium">Note: </span>{q.notes}</p>}
        </section>

        <footer className="relative mt-10 flex items-end justify-between break-inside-avoid">
          <p className="text-slate-600">We look forward to your valued order.</p>
          <div className="text-center">
            <p className="font-semibold">For {c.name}</p>
            <div className="h-12" />
            <p className="border-t border-slate-400 px-6 pt-1 text-slate-600">Authorised signatory</p>
          </div>
        </footer>
      </div>
    </div>
  )
}
