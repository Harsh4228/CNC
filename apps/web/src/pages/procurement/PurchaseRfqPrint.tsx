// Printable request for quotation for one vendor (/procurement/rfqs/:id/print?vendorId=…): what we want, how much
// and by when — rates are left blank for the vendor to fill in.
import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { procurementApi } from '@/lib/api'
import type { Rfq } from './PurchaseRfqDetail'

type PrintRfq = Rfq & {
  createdAt: string
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
}

export default function PurchaseRfqPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const { data: rfq, isLoading, error } = useQuery<PrintRfq>({ queryKey: ['purchase-rfq', id], queryFn: () => procurementApi.getPurchaseRfq(id) })
  useEffect(() => { if (rfq) document.title = `RFQ ${rfq.rfqNo}` }, [rfq])
  if (isLoading) return <MachineLoader label="Loading RFQ…" />
  if (error || !rfq) return <div className="p-10 text-center text-destructive">Unable to load the RFQ.</div>
  const vendor = rfq.vendors.find(v => v.vendorId === params.get('vendorId')) ?? rfq.vendors[0]
  return (
    <GstDocumentPrint
      title="Request for Quotation"
      number={rfq.rfqNo}
      date={rfq.createdAt}
      seller={rfq.company}
      party={{ label: 'To', name: vendor?.name ?? '', gstin: vendor?.gstNumber ?? null, address: vendor?.address ?? null, extra: [vendor?.phone, vendor?.email].filter(Boolean).join(' · ') || null }}
      refs={[{ label: 'For', value: rfq.title }, { label: 'Please reply by', value: rfq.replyBy ? printDate(rfq.replyBy) : null }]}
      lines={rfq.lines.map(l => ({ key: l.id, name: `${l.label}${l.neededBy ? ` — needed by ${printDate(l.neededBy)}` : ''}`, qty: l.qty, unit: l.unit, rate: null, amount: null }))}
      remarks={<>
        <p>Please quote your rate per unit before GST, the GST rate, delivery time and payment terms for each line.</p>
        {rfq.notes && <p className="whitespace-pre-line">{rfq.notes}</p>}
      </>}
      backTo={`/procurement/rfqs/${rfq.id}`}
    />
  )
}
