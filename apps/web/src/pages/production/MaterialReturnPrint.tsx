// Printable return challan (GST rule 55): the customer's material going back to the customer as it is — stopped
// part-way through machining, or never started. Not a sale: the value is shown because the rules ask for it.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { productionApi, type MaterialReturnRow } from '@/lib/api'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'

type Challan = MaterialReturnRow & {
  itemType: string | null
  customerGstin: string | null; customerAddress: string | null
  inwardChallans: { challanNo: string; challanDate: string; lotNo: string }[]
  salesOrder: { soNo: string; poNo: string | null } | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
}

export default function MaterialReturnPrint() {
  const { id } = useParams<{ id: string }>()
  const { data: c, isLoading, error } = useQuery<Challan>({
    queryKey: ['material-return', id],
    enabled: !!id,
    queryFn: () => productionApi.getMaterialReturn(id as string),
  })
  useEffect(() => { if (c) document.title = `Return challan ${c.returnNo}` }, [c])
  if (isLoading) return <MachineLoader label="Loading challan…" />
  if (error || !c) return <div className="p-10 text-center text-destructive">Unable to load the challan.</div>
  const rate = Number(c.valuePerPiece)
  const unit = /^pcs?$/i.test(c.unit ?? '') ? 'NOS' : (c.unit ?? 'NOS').toUpperCase()
  return (
    <GstDocumentPrint
      // The customer's own material goes back (job work); our own goods go out as they are (billed on the invoice)
      title={c.itemType === 'JOB_WORK' ? 'Delivery Challan — Return of Material' : 'Delivery Challan — Goods as they are'}
      number={c.returnNo}
      date={c.returnDate}
      seller={c.company}
      party={{ label: 'Consignee (owner of the goods)', name: c.customerName, gstin: c.customerGstin, address: c.customerAddress }}
      refs={[
        { label: 'Purpose', value: c.itemType === 'JOB_WORK' ? 'Return of the customer\'s own material' : 'Goods sent as they are (work stopped)' },
        { label: 'Your challan', value: c.inwardChallans.map((i) => `${i.challanNo} dt ${printDate(i.challanDate)}`).join(', ') || null },
        { label: 'Your order', value: c.salesOrder ? [c.salesOrder.poNo, c.salesOrder.soNo].filter(Boolean).join(' / ') : null },
        { label: 'Work order', value: c.woNo },
        { label: 'Lot', value: c.lotNo },
        { label: 'Vehicle', value: c.vehicleNo },
        { label: 'Transporter', value: c.transporter },
      ]}
      lines={c.lines.map((l, i) => ({
        key: String(i), code: c.itemCode, name: `${c.itemName} — ${l.stage}`, hsn: c.hsnCode, qty: l.qty, unit,
        rate: rate > 0 ? rate : null, amount: rate > 0 ? Math.round(rate * l.qty * 100) / 100 : null,
      }))}
      remarks={<>
        <p>{c.itemType === 'JOB_WORK' ? 'Your goods returned to you as they are (not a supply).' : 'Goods sent in their present state; the work done is billed on our tax invoice.'} Reason: {c.reason}</p>
        {c.notes && <p className="whitespace-pre-line">{c.notes}</p>}
        <p className="pt-1 font-semibold">Original — consignee · Duplicate — transporter · Triplicate — consigner</p>
      </>}
      backTo={c.woId ? `/production/work-orders/${c.woId}` : '/stores/stock'}
      // The customer's own material: its e-way bill is made on this challan (our own goods: on the tax invoice)
      toolbar={c.itemType === 'JOB_WORK' ? <EwayBillButton url={`/production/material-returns/${id}/eway-bill`} className="inline-flex h-10 items-center gap-1 rounded-md border bg-white px-3 text-sm font-medium hover:bg-muted disabled:opacity-50" /> : null}
      receiverSignature="Received by (customer)"
    />
  )
}
