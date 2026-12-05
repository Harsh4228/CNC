// A printed challan in the shop's own paper layout (the "Jobwork In Issue" challan the company uses): logo and company
// on top, a ruled box with the title and copy name, M/s. party with GSTIN on the left, challan no. / date / transport
// on the right, Sr. · Product Name · Quantity · Rate · Amount with full-height column rules, Grand Total, rupees in
// words, our GSTIN, note, terms and "For, <company> (Authorised Signatory)". Prints one page, marked with the copy
// chosen above it (Original, Duplicate…). Used by every challan we send out: job work in issue (the customer's material
// going back), goods sent as they are, job work out issue (to a vendor).
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/brand'
import { inWords } from '@/lib/amountInWords'

export interface ChallanLine {
  key: string
  /** First line, as typed on the paper challan: "PI-189 FORK DRG NO-01-42-0910-00(JFG)" */
  name: string
  /** Lines under it: DRG No., MATERIAL, Challan Dt / No., lot… — [label, value] */
  details: [string, string][]
  qty: number
  rate: number | null
  amount: number | null
}

export interface ChallanPrintProps {
  title: string
  /** The copy names to choose from (e.g. ['Original', 'Duplicate']): one page is printed, with the chosen name */
  copies: string[]
  company: { name: string | null; address: string | null; email: string | null; phone?: string | null; gstNumber: string | null; logoUrl?: string | null; printLogoUrl?: string | null }
  party: { name: string; address: string | null; gstin: string | null; /** Small, under the GSTIN: the party's own challan no. */ reference?: string | null }
  /** Right-hand block, in order: Challan No., Date, Transport Name, Transport, Vehicle No., Loading Name, Time */
  fields: [string, string | null | undefined][]
  lines: ChallanLine[]
  grandTotal: number
  note?: string | null
  terms: string[]
  backTo: string
  /** Extra buttons next to Print (e.g. E-way bill JSON) */
  toolbar?: ReactNode
}

const q3 = (n: number) => n.toFixed(3)
const r4 = (n: number | null) => (n === null ? '' : n.toFixed(4))
const a2 = (n: number | null) => (n === null ? '' : n.toFixed(2))

function Page({ p, copy }: { p: ChallanPrintProps; copy: string }) {
  // The company's document logo (Admin → Settings), else its logo
  const logo = assetUrl(p.company.printLogoUrl ?? p.company.logoUrl)
  const totalQty = p.lines.reduce((s, l) => s + l.qty, 0)
  const cell = 'border-l border-black px-2'
  return (
    <section className="challan-page mx-auto w-full max-w-[200mm] bg-white text-[12px] leading-snug text-black">
      {/* Letterhead */}
      <header className="flex items-start gap-3 pb-2">
        <div className="flex h-[22mm] w-[40mm] shrink-0 items-center">
          {logo ? <img src={logo} alt={p.company.name ?? 'Logo'} className="max-h-full max-w-full object-contain" /> : null}
        </div>
        <div className="min-w-0 flex-1 pr-[40mm] text-center">
          <h1 className="text-[26px] font-bold leading-tight">{p.company.name}</h1>
          {p.company.address && <p className="whitespace-pre-line text-[11px]">{p.company.address}</p>}
          {/* E-mail only, as on the paper challan (no phone) */}
          {p.company.email && <p className="text-[11px]">E-Mail : {p.company.email}</p>}
        </div>
      </header>

      <div className="border-2 border-black">
        {/* Title and copy */}
        <div className="relative border-b border-black py-1 text-center text-[14px] font-bold">
          {p.title}
          <span className="absolute right-2 top-1 text-[11px] font-semibold">{copy}</span>
        </div>

        {/* Party | challan details */}
        <div className="grid grid-cols-[1fr_80mm] border-b border-black">
          <div className="px-2 py-1">
            <div className="flex gap-2">
              <span className="w-10 shrink-0 font-bold">M/s.</span>
              <div className="min-w-0">
                <p className="font-bold">: {p.party.name}</p>
                {p.party.address && <p className="whitespace-pre-line pl-2 text-[11px]">{p.party.address}</p>}
              </div>
            </div>
            <p className="mt-1 font-bold">GSTIN NO.: {p.party.gstin ?? ''}</p>
            {p.party.reference && <p className="mt-1 text-center text-[11px]">{p.party.reference}</p>}
          </div>
          <div className="border-l border-black px-2 py-1">
            {p.fields.map(([label, value]) => (
              <p key={label} className="grid grid-cols-[34mm_1fr] gap-1">
                <span className="font-bold">{label}</span>
                <span className="font-semibold">: {value ?? ''}</span>
              </p>
            ))}
          </div>
        </div>

        {/* Lines: full-height column rules */}
        {/* Fixed widths: Quantity + Rate + Amount = 80mm, the width of the right-hand blocks, so their rules line up */}
        <table className="w-full table-fixed border-collapse">
          <colgroup><col className="w-[10mm]" /><col /><col className="w-[28mm]" /><col className="w-[24mm]" /><col className="w-[28mm]" /></colgroup>
          <thead>
            <tr className="border-b border-black text-[11px]">
              <th className="px-1 py-1 text-left font-bold">Sr.</th>
              <th className={`${cell} py-1 text-left font-bold`}>Product Name</th>
              <th className={`${cell} py-1 text-center font-bold`}>Quantity</th>
              <th className={`${cell} py-1 text-center font-bold`}>Rate</th>
              <th className={`${cell} py-1 text-center font-bold`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={l.key} className="align-top">
                <td className="px-1 pt-1">{i + 1}</td>
                <td className={`${cell} pt-1`}>
                  <p className="text-[11px]">{l.name}</p>
                  {l.details.map(([label, value]) => (
                    <p key={label} className="text-[11px]"><b>{label}</b>{label ? ' ' : ''}{value}</p>
                  ))}
                </td>
                <td className={`${cell} pt-1 text-right tabular-nums`}>{q3(l.qty)}</td>
                <td className={`${cell} pt-1 text-right tabular-nums`}>{r4(l.rate)}</td>
                <td className={`${cell} pt-1 text-right tabular-nums`}>{a2(l.amount)}</td>
              </tr>
            ))}
            {/* Empty body down to the total, the column rules running through it like the paper form */}
            <tr className="h-[95mm]">
              <td /><td className={cell} /><td className={cell} /><td className={cell} /><td className={cell} />
            </tr>
            <tr className="border-t border-black">
              <td /><td className={cell} />
              <td className={`${cell} py-0.5 text-right font-semibold tabular-nums`}>{q3(totalQty)}</td>
              <td className={cell} /><td className={cell} />
            </tr>
          </tbody>
        </table>

        {/* Words, GSTIN, note | grand total */}
        <div className="grid grid-cols-[1fr_80mm] border-t border-black">
          <div>
            <p className="flex min-h-[12mm] gap-2 border-b border-black px-2 py-1"><b className="w-16 shrink-0">Rupees<br />(in words)</b><span>: {p.grandTotal ? inWords(p.grandTotal) : ''}</span></p>
            <p className="border-b border-black px-2 py-1"><b>GSTIN NO. :</b> {p.company.gstNumber ?? ''}</p>
            <p className="min-h-[10mm] px-2 py-1"><b>Note :</b> {p.note ?? ''}</p>
          </div>
          <div className="border-l border-black">
            <p className="flex justify-between border-b border-black px-2 py-1 text-[13px] font-bold">
              <span>Grand Total</span><span className="tabular-nums">{a2(p.grandTotal)}</span>
            </p>
          </div>
        </div>

        {/* Terms | signature */}
        <div className="grid grid-cols-[1fr_80mm] border-t border-black">
          <ul className="px-2 py-2 text-[10px]">
            {p.terms.map((t) => <li key={t}>* {t}</li>)}
          </ul>
          <div className="flex flex-col items-end justify-between px-2 py-2">
            <p className="font-bold">For, {p.company.name}</p>
            <p className="mt-14 text-[11px]">(Authorised Signatory)</p>
          </div>
        </div>
      </div>
    </section>
  )
}

export function ChallanPrint(p: ChallanPrintProps) {
  const navigate = useNavigate()
  // One page: the copy name printed at the top right
  const [copy, setCopy] = useState(p.copies[0] ?? '')
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 8mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[200mm] flex-wrap items-center justify-between gap-2 px-4">
        <Button variant="outline" onClick={() => navigate(p.backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        {p.copies.length > 1 && (
          <div className="flex rounded-md border bg-white p-0.5 text-sm" role="group" aria-label="Which copy">
            {p.copies.map((c) => (
              <button key={c} type="button" aria-pressed={copy === c} onClick={() => setCopy(c)}
                className={`rounded px-3 py-1 ${copy === c ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{c}</button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {p.toolbar}
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save PDF</Button>
        </div>
      </div>
      <div className="bg-white p-4 shadow print:p-0 print:shadow-none"><Page p={p} copy={copy} /></div>
    </div>
  )
}
