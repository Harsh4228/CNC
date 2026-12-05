// Job-work delivery challan (GST rule 55) in the company's own paper layout (ChallanPrint), "Jobwork Out Issue":
// goes with the pieces to the vendor. No tax is charged — the value is shown because the rules ask for it. Each line
// carries the part code, drawing, material, the work the vendor does and, for a customer's job, their own challan.
// Original for the job worker, duplicate for the transporter, triplicate kept by us; E-way bill JSON next to Print.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ChallanPrint, type ChallanLine } from '@/components/shared/ChallanPrint'
import { printDate } from '@/components/shared/GstDocumentPrint'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'
import { productionApi } from '@/lib/api'

interface Challan {
  challanNo: string; challanDate: string; status: string; vendorName: string; vendorGstin: string | null; vendorAddress: string | null
  itemCode: string; itemName: string; process: string | null; hsnCode: string | null; unit: string; qtySent: string
  valuePerPiece: string; taxPct: string; value: number; expectedReturn: string | null; vehicleNo: string | null; woNo: string | null; notes: string | null
  customerPartNo: string | null; drawingNo: string | null; materialSpec: string | null; materialName: string | null
  transporter: string | null; transportName: string | null; loadingName: string | null; loadingTime: string | null
  inwardChallans: { challanNo: string; challanDate: string }[]
  receipts: { id: string; receivedAt: string; okQty: string; rejectedQty: string }[]
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; city: string | null; logoUrl: string | null; printLogoUrl: string | null }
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

  const qty = Number(c.qtySent)
  const rate = Number(c.valuePerPiece) || 0
  const material = c.materialSpec || c.materialName
  const theirs = (c.inwardChallans ?? []).filter((t) => t.challanNo)
  const line: ChallanLine = {
    key: 'goods',
    name: [c.customerPartNo, c.itemName, c.drawingNo ? `DRG NO-${c.drawingNo}` : null].filter(Boolean).join(' ') || c.itemCode,
    details: [
      ...(c.drawingNo ? [['DRG NO.', `: ${c.drawingNo}`] as [string, string]] : []),
      ...(material ? [['MATERIAL', `: ${material}`] as [string, string]] : []),
      ...(c.process ? [['WORK', `: ${c.process}`] as [string, string]] : []),
      ...theirs.map((t) => ['', `Challan Dt : ${printDate(t.challanDate)}   Challan No : ${t.challanNo}`] as [string, string]),
      ...(c.hsnCode ? [['HSN', `: ${c.hsnCode}`] as [string, string]] : []),
    ],
    qty,
    rate,
    amount: Math.round(qty * rate * 100) / 100,
  }
  const city = c.company.city || 'our city'
  return (
    <ChallanPrint
      title="Jobwork Out Issue"
      copies={['Original', 'Duplicate', 'Triplicate']}
      company={c.company}
      party={{ name: c.vendorName, address: c.vendorAddress, gstin: c.vendorGstin, reference: c.woNo }}
      fields={[
        ['Challan No.', c.challanNo],
        ['Date', printDate(c.challanDate)],
        ['Transport Name', c.transportName],
        ['Transport', c.transporter],
        ['Vehicle No.', c.vehicleNo],
        ['Loading Name', c.loadingName],
        ['Time', c.loadingTime],
      ]}
      lines={[line]}
      grandTotal={line.amount ?? 0}
      note={[`${qty} NOS FOR ${(c.process ?? 'JOB WORK').toUpperCase()}`, c.expectedReturn ? `Expected back ${printDate(c.expectedReturn)}` : null, c.notes].filter(Boolean).join(' · ')}
      terms={[
        'Sent for job work under section 143 of the CGST Act — not a supply. To be returned after processing within one year.',
        'Our responsibility cease as soon as the goods left our premises.',
        `"Subject to '${city}' Jurisdiction City. E.&.O.E."`,
      ]}
      backTo="/production/job-work"
      toolbar={<EwayBillButton url={`/production/job-work/challans/${id}/eway-bill`} className="inline-flex h-10 items-center gap-1 rounded-md border bg-white px-3 text-sm font-medium hover:bg-muted disabled:opacity-50" />}
    />
  )
}
