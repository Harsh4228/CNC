// Printable job-work delivery challan (GST rule 55): goes with the pieces to the vendor. No tax is charged — the
// value is shown because the rules ask for it. Prints in triplicate: original for the job worker, duplicate for the
// transporter, triplicate kept by us.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { productionApi } from '@/lib/api'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'

interface Challan {
  challanNo: string; challanDate: string; status: string; vendorName: string; vendorGstin: string | null; vendorAddress: string | null
  itemCode: string; itemName: string; process: string | null; hsnCode: string | null; unit: string; qtySent: string
  valuePerPiece: string; taxPct: string; value: number; expectedReturn: string | null; vehicleNo: string | null; woNo: string | null; notes: string | null
  receipts: { id: string; receivedAt: string; okQty: string; rejectedQty: string }[]
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
}

export default function JobWorkChallanPrint() {
  const { id } = useParams<{ id: string }>()
  const { data: c, isLoading, error } = useQuery<Challan>({
    queryKey: ['job-work-challan', id],
    enabled: !!id,
    queryFn: () => productionApi.getJobWorkChallan(id as string),
  })
  useEffect(() => { if (c) document.title = `Job-work challan ${c.challanNo}` }, [c])
  if (isLoading) return <MachineLoader label="Loading challan…" />
  if (error || !c) return <div className="p-10 text-center text-destructive">Unable to load the challan.</div>
  return (
    <GstDocumentPrint
      title="Delivery Challan — Job Work"
      number={c.challanNo}
      date={c.challanDate}
      seller={c.company}
      party={{ label: 'Consignee (job worker)', name: c.vendorName, gstin: c.vendorGstin, address: c.vendorAddress }}
      refs={[
        { label: 'Purpose', value: `Sent for job work${c.process ? `: ${c.process}` : ''}` },
        { label: 'Work order', value: c.woNo },
        { label: 'Vehicle', value: c.vehicleNo },
        { label: 'Expected back', value: c.expectedReturn ? printDate(c.expectedReturn) : null },
        { label: 'GST rate of the goods', value: `${Number(c.taxPct)}% (not charged)` },
      ]}
      lines={[{
        key: 'goods', code: c.itemCode, name: c.itemName, hsn: c.hsnCode, qty: c.qtySent, unit: c.unit,
        rate: Number(c.valuePerPiece) > 0 ? c.valuePerPiece : null, amount: Number(c.valuePerPiece) > 0 ? c.value : null,
      }]}
      remarks={<>
        <p>Goods sent for job work under section 143 of the CGST Act, 2017 and rule 45 of the CGST Rules — not a supply.
          To be returned after processing within one year.</p>
        {c.notes && <p className="whitespace-pre-line">{c.notes}</p>}
        {c.receipts.length > 0 && <p>Received back: {c.receipts.map(r => `${Number(r.okQty) + Number(r.rejectedQty)} on ${printDate(r.receivedAt)}`).join(', ')}</p>}
        <p className="pt-1 font-semibold">Original — job worker · Duplicate — transporter · Triplicate — consigner</p>
      </>}
      backTo="/production/job-work"
      toolbar={<EwayBillButton url={`/production/job-work/challans/${id}/eway-bill`} className="inline-flex h-10 items-center gap-1 rounded-md border bg-white px-3 text-sm font-medium hover:bg-muted disabled:opacity-50" />}
      receiverSignature="Received by (job worker)"
    />
  )
}
