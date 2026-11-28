import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, Download, Mail, Printer } from 'lucide-react'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { inWords } from '@/lib/amountInWords'
import { dispatchApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { saveBlob } from '@/lib/shiftReportFormat'
import { EinvoiceBlock } from '@/components/shared/GstDocumentPrint'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })
const num = (v: unknown) => Number(v) || 0
const money = (v: unknown) => inr.format(num(v))
const dateFmt = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

interface PrintInvoice {
  invNo: string; invoiceDate: string; dueDate: string | null; status: string; notes: string | null
  subtotal: string; discountAmount: string; taxAmount: string; cgstAmount: string; sgstAmount: string; igstAmount: string; totalAmount: string
  placeOfSupply: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null } | null
  customer: { name: string | null; gstNumber: string | null; email: string | null } | null
  salesOrder: { soNo: string } | null
  dispatchNote: { dnNo: string } | null
  customerAddress: string | null; customerCity: string | null; customerState: string | null
  vehicleNo: string | null; transporter: string | null; lrNo: string | null; ewayBillNo: string | null
  ewayBillDate: string | null; ewayBillValidUntil: string | null
  irn: string | null; ackNo: string | null; ackDate: string | null; irnCancelledAt: string | null; qrImage: string | null
  items?: { id: string; item: { code: string; name: string } | null; description: string | null; hsnCode: string | null; qty: string; unit: string | null; unitPrice: string; taxPct: string; amount: string }[]
}

/** The tax invoice (Dispatch → Invoices → Print): seller and buyer GSTIN, HSN, and the CGST / SGST or IGST split. */
export default function InvoicePrint() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data: inv, isLoading, error } = useQuery<PrintInvoice>({
    queryKey: ['invoice-print', id],
    enabled: !!id,
    queryFn: () => dispatchApi.getInvoice(id),
  })

  useEffect(() => { if (inv) document.title = `Invoice ${inv.invNo}` }, [inv])

  const download = useMutation({
    mutationFn: () => dispatchApi.getInvoicePdf(id),
    onSuccess: (blob) => saveBlob(blob, `Invoice-${inv?.invNo ?? id}.pdf`),
    onError: (e: unknown) => toast({ title: 'Could not make the PDF', description: apiMessage(e), variant: 'destructive' }),
  })
  const email = useMutation({
    mutationFn: () => {
      // The customer's address on file is used; without one the user types it in
      const typed = inv?.customer?.email ? undefined : window.prompt('This customer has no e-mail address on file. Send the invoice to:')?.trim()
      if (!inv?.customer?.email && !typed) return Promise.reject(new Error('No e-mail address entered'))
      return dispatchApi.emailInvoice(id, typed)
    },
    onSuccess: (r: { message?: string }) => toast({ title: r.message ?? 'Invoice sent' }),
    onError: (e: unknown) => toast({ title: 'Invoice not sent', description: apiMessage(e), variant: 'destructive' }),
  })

  if (isLoading) return <MachineLoader label="Loading invoice..." />
  if (error || !inv) return <div className="p-10 text-center text-destructive">Unable to load the invoice.</div>

  const lines = inv.items ?? []
  const interState = num(inv.igstAmount) > 0
  // Lines can carry different rates; then a single "@ n%" would be false, so it is left off
  const rates = new Set(lines.map((l) => num(l.taxPct)))
  const rate = (divisor: number) => (rates.size === 1 ? ` @ ${[...rates][0] / divisor}%` : '')
  const taxable = num(inv.subtotal) - num(inv.discountAmount)
  const missingHsn = lines.some((l) => !l.hsnCode)
  const company = inv.company

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 12mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-4xl justify-between gap-2 px-4">
        <Button variant="outline" onClick={() => navigate('/dispatch/invoices')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={email.isPending || inv.status === 'CANCELLED'} onClick={() => email.mutate()}>
            <Mail className="mr-2 h-4 w-4" />{email.isPending ? 'Sending...' : 'E-mail to customer'}
          </Button>
          <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
            <Download className="mr-2 h-4 w-4" />{download.isPending ? 'Making PDF...' : 'Download PDF'}
          </Button>
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print</Button>
        </div>
      </div>
      {!company?.gstNumber && <p role="alert" className="no-print mx-auto mb-4 max-w-4xl rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">Your company GSTIN is not set, so the tax split cannot be trusted. Add it in Admin → Settings.</p>}
      {missingHsn && <p role="alert" className="no-print mx-auto mb-4 max-w-4xl rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">Some lines have no HSN code. Set it on the item (Details) before the next invoice. This invoice keeps what it had when created.</p>}

      <article className="mx-auto max-w-4xl bg-white p-8 text-sm text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-800 pb-4">
          <div>
            <h1 className="text-xl font-bold">{company?.name ?? ''}</h1>
            {company?.address && <p className="whitespace-pre-line text-xs">{company.address}</p>}
            {(company?.phone || company?.email) && <p className="text-xs">{[company.phone, company.email].filter(Boolean).join(' · ')}</p>}
            {company?.gstNumber && <p className="text-xs font-semibold">GSTIN: {company.gstNumber}</p>}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">Tax Invoice</p>
            <p className="font-mono">{inv.invNo}</p>
            <p className="text-xs">Date: {dateFmt(inv.invoiceDate)}</p>
            {inv.dueDate && <p className="text-xs">Due: {dateFmt(inv.dueDate)}</p>}
            {inv.status === 'CANCELLED' && <p className="mt-1 font-bold text-red-700">CANCELLED</p>}
          </div>
        </header>

        {inv.irn && !inv.irnCancelledAt && <EinvoiceBlock irn={inv.irn} ackNo={inv.ackNo} ackDate={inv.ackDate} qrImage={inv.qrImage} />}
        <section className="grid grid-cols-1 gap-4 border-b py-3 sm:grid-cols-2 print:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Bill to</p>
            <p className="font-semibold">{inv.customer?.name}</p>
            {inv.customerAddress && <p className="whitespace-pre-line text-xs">{inv.customerAddress}</p>}
            <p className="text-xs">{[inv.customerCity, inv.customerState].filter(Boolean).join(', ')}</p>
            <p className="text-xs font-semibold">GSTIN: {inv.customer?.gstNumber || 'Unregistered'}</p>
          </div>
          <div className="text-xs sm:text-right print:text-right">
            <p><b>Place of supply:</b> {inv.placeOfSupply || '—'}</p>
            {inv.salesOrder && <p><b>Sales order:</b> {inv.salesOrder.soNo}</p>}
            {inv.dispatchNote && <p><b>Dispatch note:</b> {inv.dispatchNote.dnNo}</p>}
            {inv.vehicleNo && <p><b>Vehicle:</b> {inv.vehicleNo}</p>}
            {inv.transporter && <p><b>Transporter:</b> {inv.transporter}</p>}
            {inv.lrNo && <p><b>LR no.:</b> {inv.lrNo}</p>}
            {inv.ewayBillNo && <p><b>E-way bill:</b> {inv.ewayBillNo}{inv.ewayBillDate ? ` · ${dateFmt(inv.ewayBillDate)}` : ''}{inv.ewayBillValidUntil ? ` (valid till ${dateFmt(inv.ewayBillValidUntil)})` : ''}</p>}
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
              {lines.map((l, i) => (
                <tr key={l.id} className="border-b align-top">
                  <td className="py-1 pr-2">{i + 1}</td>
                  <td className="py-1 pr-2"><span className="font-mono">{l.item?.code}</span> {l.item?.name}{l.description ? ` · ${l.description}` : ''}</td>
                  <td className="py-1 pr-2 font-mono">{l.hsnCode || '—'}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{num(l.qty)} {l.unit ?? ''}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{money(l.unitPrice)}</td>
                  <td className="py-1 text-right tabular-nums">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-3 flex flex-wrap justify-between gap-6">
          <p className="max-w-sm text-xs"><b>Amount in words:</b> {inWords(num(inv.totalAmount))}{inv.notes ? <span className="mt-2 block whitespace-pre-line">{inv.notes}</span> : null}</p>
          <table className="text-xs">
            <tbody>
              <tr><td className="pr-6">Subtotal</td><td className="text-right tabular-nums">{money(inv.subtotal)}</td></tr>
              {num(inv.discountAmount) > 0 && <tr><td className="pr-6">Discount</td><td className="text-right tabular-nums">− {money(inv.discountAmount)}</td></tr>}
              <tr><td className="pr-6 font-semibold">Taxable value</td><td className="text-right font-semibold tabular-nums">{money(taxable)}</td></tr>
              {interState
                ? <tr><td className="pr-6">IGST{rate(1)}</td><td className="text-right tabular-nums">{money(inv.igstAmount)}</td></tr>
                : <>
                    <tr><td className="pr-6">CGST{rate(2)}</td><td className="text-right tabular-nums">{money(inv.cgstAmount)}</td></tr>
                    <tr><td className="pr-6">SGST{rate(2)}</td><td className="text-right tabular-nums">{money(inv.sgstAmount)}</td></tr>
                  </>}
              <tr className="border-t-2 border-slate-800 text-sm font-bold"><td className="pr-6 pt-1">Total</td><td className="pt-1 text-right tabular-nums">{money(inv.totalAmount)}</td></tr>
            </tbody>
          </table>
        </section>

        <footer className="mt-10 flex justify-end text-xs">
          <div className="text-center"><p>For {company?.name ?? ''}</p><div className="h-12" /><p className="border-t border-slate-400 px-8 pt-1">Authorised signatory</p></div>
        </footer>
      </article>
    </div>
  )
}
