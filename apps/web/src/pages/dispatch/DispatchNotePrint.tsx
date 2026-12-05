// The printed dispatch note in the company's own paper layout (ChallanPrint): "Jobwork In Issue" when the goods are
// the customer's job work (their own material, finished), else "Delivery Challan". Each line: their part code, name,
// drawing; DRG NO., MATERIAL, batch no., their inward challan date / no.; quantity, rate (order), amount.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ChallanPrint, type ChallanLine } from '@/components/shared/ChallanPrint'
import { printDate } from '@/components/shared/GstDocumentPrint'
import { dispatchApi } from '@/lib/api'

interface NotePrint {
  dnNo: string; status: string; date: string; vehicleNo: string | null; transporter: string | null; transportName: string | null
  loadingName: string | null; loadingTime: string | null; lrNo: string | null; ewayBillNo: string | null; notes: string | null; totalQty: number
  soNo: string | null; customerPoNo: string | null; customerName: string; customerAddress: string | null; customerGstin: string | null; invoiceNo: string | null
  lines: { id: string; qty: number; rate: number | null; batchNo: string | null; code: string; name: string; unit: string | null; itemType: string
    customerPartNo: string | null; drawingNo: string | null; material: string | null; inwardChallans: { challanNo: string; challanDate: string }[] }[]
  company: { name: string | null; gstNumber: string | null; address: string | null; email: string | null; phone: string | null; city: string | null; logoUrl: string | null; printLogoUrl: string | null }
}

export default function DispatchNotePrint() {
  const { id } = useParams<{ id: string }>()
  const { data: d, isLoading, error } = useQuery<NotePrint>({ queryKey: ['dispatch-note-print', id], enabled: !!id, queryFn: () => dispatchApi.getDispatchNotePrint(id as string) })
  useEffect(() => { if (d) document.title = `Dispatch note ${d.dnNo}` }, [d])
  if (isLoading) return <MachineLoader label="Loading the dispatch note…" />
  if (error || !d) return <div className="p-10 text-center text-destructive">Unable to load the dispatch note.</div>

  const jobWork = d.lines.length > 0 && d.lines.every((l) => l.itemType === 'JOB_WORK')
  const theirs = [...new Map(d.lines.flatMap((l) => l.inwardChallans ?? []).map((c) => [c.challanNo, c])).values()]
  const lines: ChallanLine[] = d.lines.map((l) => {
    const rate = l.rate === null ? null : Number(l.rate)
    return {
      key: l.id,
      name: [l.customerPartNo, l.name, l.drawingNo ? `DRG NO-${l.drawingNo}` : null].filter(Boolean).join(' ') || l.code,
      details: [
        ...(l.drawingNo ? [['DRG NO.', `: ${l.drawingNo}`] as [string, string]] : []),
        ...(l.material ? [['MATERIAL', `: ${l.material}`] as [string, string]] : []),
        ...(l.batchNo ? [['BATCH NO.', `: ${l.batchNo}`] as [string, string]] : []),
        ...(l.inwardChallans ?? []).map((c) => ['', `Challan Dt : ${printDate(c.challanDate)}   Challan No : ${c.challanNo}`] as [string, string]),
      ],
      qty: Number(l.qty),
      rate,
      amount: rate === null ? null : Math.round(rate * Number(l.qty) * 100) / 100,
    }
  })
  const total = lines.reduce((s, l) => s + (l.amount ?? 0), 0)
  const city = d.company.city || 'our city'
  return (
    <ChallanPrint
      title={jobWork ? 'Jobwork In Issue' : 'Delivery Challan'}
      copies={['Original', 'Duplicate', 'Triplicate']}
      company={d.company}
      party={{ name: d.customerName, address: d.customerAddress, gstin: d.customerGstin, reference: theirs.map((c) => c.challanNo).join(', ') || d.customerPoNo || d.soNo }}
      fields={[
        ['Challan No.', d.dnNo],
        ['Date', printDate(d.date)],
        ['Transport Name', d.transportName],
        ['Transport', d.transporter],
        ['Vehicle No.', d.vehicleNo],
        ['Loading Name', d.loadingName],
        ['Time', d.loadingTime],
      ]}
      lines={lines}
      grandTotal={total}
      note={[d.notes, d.invoiceNo ? `Invoice ${d.invoiceNo}` : null, d.ewayBillNo ? `E-way bill ${d.ewayBillNo}` : null, d.status === 'DRAFT' ? 'DRAFT — not dispatched yet' : null].filter(Boolean).join(' · ')}
      terms={jobWork
        ? ['This is Job Work only.', 'Our responsibility cease as soon as the goods left our premises.', `"Subject to '${city}' Jurisdiction City. E.&.O.E."`]
        : ['Goods once sold will not be taken back.', 'Our responsibility cease as soon as the goods left our premises.', `"Subject to '${city}' Jurisdiction City. E.&.O.E."`]}
      backTo="/dispatch/notes"
    />
  )
}
