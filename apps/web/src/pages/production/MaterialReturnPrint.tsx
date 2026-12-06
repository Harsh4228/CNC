// The challan of material going out as it is, printed in the company's own paper layout (ChallanPrint):
// - the customer's own material going back (job work): "Jobwork In Issue", with their part code, drawing, material
//   and their own challan date / no. on each line, and the e-way bill JSON button;
// - our own goods sent as they are: "Delivery Challan" (the tax invoice goes with them).
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ChallanPrint, type ChallanLine } from '@/components/shared/ChallanPrint'
import { printDate } from '@/components/shared/GstDocumentPrint'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'
import { productionApi, type MaterialReturnRow } from '@/lib/api'

type Challan = MaterialReturnRow & {
  customerGstin: string | null; customerAddress: string | null
  customerPartNo: string | null; drawingNo: string | null; materialSpec: string | null; materialName: string | null
  transportName: string | null; loadingName: string | null; loadingTime: string | null
  inwardChallans: { challanNo: string; challanDate: string; lotNo: string }[]
  salesOrder: { soNo: string; poNo: string | null } | null
  company: { name: string | null; gstNumber: string | null; address: string | null; email: string | null; phone: string | null; city: string | null; logoUrl: string | null; printLogoUrl: string | null }
}

export default function MaterialReturnPrint() {
  const { id } = useParams<{ id: string }>()
  const { data: c, isLoading, error } = useQuery<Challan>({
    queryKey: ['material-return', id],
    enabled: !!id,
    queryFn: () => productionApi.getMaterialReturn(id as string),
  })
  useEffect(() => { if (c) document.title = `Challan ${c.returnNo}` }, [c])
  if (isLoading) return <MachineLoader label="Loading challan…" />
  if (error || !c) return <div className="p-10 text-center text-destructive">Unable to load the challan.</div>

  // Our bought goods back to the supplier (purchase return)
  const toSupplier = (c as { returnType?: string }).returnType === 'SUPPLIER'
  const jobWork = !toSupplier && c.itemType === 'JOB_WORK'
  const rate = Number(c.valuePerPiece) || 0
  const material = c.materialSpec || c.materialName
  // Their challans the material came on, as the paper challan writes them
  const theirs = c.inwardChallans.filter((i) => i.challanNo)
  // "PI-189 FORK DRG NO-01-42-0910-00(JFG)": their part code, the name, the drawing
  const name = [c.customerPartNo, c.itemName, c.drawingNo ? `DRG NO-${c.drawingNo}` : null].filter(Boolean).join(' ')
  const lines: ChallanLine[] = c.lines.map((l, i) => ({
    key: String(i),
    name,
    details: [
      ...(c.drawingNo ? [['DRG NO.', `: ${c.drawingNo}`] as [string, string]] : []),
      ...(material ? [['MATERIAL', `: ${material}`] as [string, string]] : []),
      ...theirs.map((t) => ['', `Challan Dt : ${printDate(t.challanDate)}   Challan No : ${t.challanNo}`] as [string, string]),
      ['', l.stage],
    ],
    qty: l.qty,
    rate,
    amount: Math.round(rate * l.qty * 100) / 100,
  }))
  const total = lines.reduce((s, l) => s + (l.amount ?? 0), 0)
  const city = c.company.city || 'our city'

  return (
    <ChallanPrint
      title={toSupplier ? 'Delivery Challan — Return to Supplier' : jobWork ? 'Jobwork In Issue' : 'Delivery Challan'}
      copies={['Original', 'Duplicate', 'Triplicate']}
      company={c.company}
      party={{ name: c.customerName, address: c.customerAddress, gstin: c.customerGstin, reference: theirs.map((t) => t.challanNo).join(', ') || c.salesOrder?.poNo || null }}
      fields={[
        ['Challan No.', c.returnNo],
        ['Date', printDate(c.returnDate)],
        ['Transport Name', c.transportName],
        ['Transport', c.transporter],
        ['Vehicle No.', c.vehicleNo],
        ['Loading Name', c.loadingName],
        ['Time', c.loadingTime],
      ]}
      lines={lines}
      grandTotal={total}
      note={[`${c.qty} NOS ${c.lines.map((l) => l.stage.toUpperCase()).join(', ')}`, c.reason, c.notes].filter(Boolean).join(' · ')}
      terms={toSupplier
        ? ['Goods returned to the supplier (purchase return); our debit note follows.', 'Our responsibility cease as soon as the goods left our premises.', `"Subject to '${city}' Jurisdiction City. E.&.O.E."`]
        : jobWork
        ? ['This is Job Work only.', 'Our responsibility cease as soon as the goods left our premises.', `"Subject to '${city}' Jurisdiction City. E.&.O.E."`]
        : ['Goods sent in their present state; billed on our tax invoice.', 'Our responsibility cease as soon as the goods left our premises.', `"Subject to '${city}' Jurisdiction City. E.&.O.E."`]}
      backTo={c.woId ? `/production/work-orders/${c.woId}` : toSupplier ? '/procurement/grn' : '/stores/stock'}
      toolbar={jobWork || (toSupplier && c.itemId) ? <EwayBillButton url={`/production/material-returns/${id}/eway-bill`} className="inline-flex h-10 items-center gap-1 rounded-md border bg-white px-3 text-sm font-medium hover:bg-muted disabled:opacity-50" /> : null}
    />
  )
}
