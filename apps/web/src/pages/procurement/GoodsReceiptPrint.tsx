// Printable goods receipt note (/procurement/grn/:id/print) in the company's own challan layout (ChallanPrint):
// Original and Duplicate, logo and letterhead, M/s. vendor with GSTIN and its challan no., our receipt no. / date /
// transport on the right, the lines with DRG No., MATERIAL and the vendor's challan date / no., rate and amount from
// the PO (0 without a PO), Grand Total in words. Print it or "Save as PDF".
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ChallanPrint } from '@/components/shared/ChallanPrint'
import { procurementApi } from '@/lib/api'

interface PrintGrn {
  id: string; grnNo: string; receivedDate: string; vehicleNo: string | null; challanNo: string | null; challanDate: string | null; notes: string | null
  transportName: string | null; transporter: string | null; loadingName: string | null; arrivalTime: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; logoUrl: string | null; printLogoUrl: string | null }
  vendor: { name: string; code: string; gstNumber: string | null; address: string | null; phone: string | null } | null
  po: { poNo: string; poDate: string | null } | null
  items: {
    id: string; qtyReceived: string; qtyAccepted: string; qtyRejected: string; rejectionReason: string | null; description: string | null
    drawingNo: string | null; customerPartNo: string | null; materialSpec: string | null; unitPrice: string | null; lotNo: string | null
    material: { name: string; code: string; unit: string | null } | null
  }[]
}

const n = (v: unknown) => Number(v ?? 0) || 0
const round2 = (v: number) => Math.round(v * 100) / 100
/** 19/10/2026 */
const dmy = (d: string | null | undefined, short = false) => {
  if (!d) return ''
  const x = new Date(d)
  const y = String(x.getFullYear())
  return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}/${short ? y.slice(-2) : y}`
}
/** The town the courts are in: the name before the PIN code in our address ("…, Vavdi, Rajkot-360004" → Rajkot) */
const jurisdictionOf = (address: string | null) => {
  const m = address ? /([A-Za-z][A-Za-z .]+?)\s*[-,]?\s*\d{6}/.exec(address.split(/[,\n]/).slice(-2).join(',')) : null
  return m ? m[1].trim() : null
}

export default function GoodsReceiptPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const { data: g, isLoading, error } = useQuery<PrintGrn>({ queryKey: ['grn', id, 'print'], queryFn: () => procurementApi.getGRN(id) })
  useEffect(() => { if (g) document.title = `Goods receipt ${g.grnNo}` }, [g])
  if (isLoading) return <MachineLoader label="Loading goods receipt…" />
  if (error || !g) return <div className="p-10 text-center text-destructive">Unable to load the goods receipt.</div>

  const city = jurisdictionOf(g.company.address)
  const lines = g.items.map((l) => {
    const rate = n(l.unitPrice)
    const rejected = n(l.qtyRejected)
    const vendorChallan = [g.challanDate ? `Challan Dt :${dmy(g.challanDate, true)}` : null, g.challanNo ? `Challan No :${g.challanNo}` : null].filter(Boolean).join('   ')
    const details: [string, string][] = [
      ...(l.drawingNo ? [['DRG No.', `  ${l.drawingNo}`] as [string, string]] : []),
      ...(l.materialSpec ? [['MATERIAL:', ` ${l.materialSpec}`] as [string, string]] : []),
      ...(vendorChallan ? [['', vendorChallan] as [string, string]] : []),
      ...(l.lotNo ? [['Lot No.', `  ${l.lotNo}`] as [string, string]] : []),
      ...(rejected > 0 ? [['Rejected', `  ${rejected}${l.rejectionReason ? ` (${l.rejectionReason})` : ''} of ${n(l.qtyReceived)} received`] as [string, string]] : []),
    ]
    return {
      // The customer's part code first (as on the paper challan), else our code
      key: l.id, name: l.material ? `${l.customerPartNo?.trim() || l.material.code} ${l.material.name}` : (l.description ?? ''), details,
      qty: n(l.qtyAccepted), rate, amount: round2(n(l.qtyAccepted) * rate),
    }
  })
  const v = g.vendor
  return (
    <ChallanPrint
      title="Goods Receipt"
      copies={['Original', 'Duplicate']}
      company={g.company}
      party={{ name: v?.name ?? '', address: v?.address?.replace(/ · /g, '\n') ?? null, gstin: v?.gstNumber ?? null, reference: g.challanNo }}
      fields={[
        ['Challan No.', g.grnNo],
        ['Date', dmy(g.receivedDate)],
        ['Transport Name', g.transportName],
        ['Transport', g.transporter],
        ['Vehicle No.', g.vehicleNo],
        ['Loading Name', g.loadingName],
        ['Time', g.arrivalTime],
      ]}
      lines={lines}
      grandTotal={round2(lines.reduce((s, l) => s + (l.amount ?? 0), 0))}
      note={[g.po ? `Against PO ${g.po.poNo}` : null, g.notes].filter(Boolean).join(' · ') || null}
      terms={[
        'This is Goods Receipt only.',
        'Goods are received subject to our inspection and acceptance.',
        `Subject to '${city ?? 'our'}' Jurisdiction City. E.&.O.E.`,
      ]}
      backTo="/procurement/grn"
    />
  )
}
