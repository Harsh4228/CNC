// Printable goods receipt note (/procurement/grn/:id/print): the inward challan of what came from the vendor — print
// it or save it as PDF. Each line shows what was received, accepted and rejected, the lot it made and, on a PO receipt,
// the PO's rate and the value of what was accepted (with GST and the amount in words).
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { procurementApi } from '@/lib/api'

interface PrintGrn {
  id: string; grnNo: string; receivedDate: string; vehicleNo: string | null; challanNo: string | null; challanDate: string | null; notes: string | null
  interState: boolean
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
  vendor: { name: string; code: string; gstNumber: string | null; address: string | null; phone: string | null } | null
  po: { poNo: string; poDate: string | null } | null
  items: {
    id: string; qtyReceived: string; qtyAccepted: string; qtyRejected: string; rejectionReason: string | null; description: string | null
    drawingNo: string | null; hsnCode: string | null; unitPrice: string | null; taxPct: string | null; lotNo: string | null
    material: { name: string; code: string; unit: string | null } | null
  }[]
}

const n = (v: unknown) => Number(v ?? 0) || 0
const round2 = (v: number) => Math.round(v * 100) / 100

export default function GoodsReceiptPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const { data: g, isLoading, error } = useQuery<PrintGrn>({ queryKey: ['grn', id, 'print'], queryFn: () => procurementApi.getGRN(id) })
  useEffect(() => { if (g) document.title = `Goods receipt ${g.grnNo}` }, [g])
  if (isLoading) return <MachineLoader label="Loading goods receipt…" />
  if (error || !g) return <div className="p-10 text-center text-destructive">Unable to load the goods receipt.</div>

  // Valued only when every line has a rate (a PO receipt): accepted × rate, GST at the PO line's rate
  const priced = g.items.length > 0 && g.items.every((l) => l.unitPrice !== null && l.unitPrice !== undefined)
  const subtotal = round2(g.items.reduce((s, l) => s + n(l.qtyAccepted) * n(l.unitPrice), 0))
  const tax = round2(g.items.reduce((s, l) => s + n(l.qtyAccepted) * n(l.unitPrice) * n(l.taxPct) / 100, 0))
  const v = g.vendor

  return (
    <GstDocumentPrint
      title="Goods Receipt Note"
      number={g.grnNo}
      date={g.receivedDate}
      seller={g.company}
      party={{ label: 'Received from (vendor)', name: v?.name ?? '', gstin: v?.gstNumber ?? null, address: v?.address ?? null, extra: v?.phone ?? null }}
      refs={[
        { label: 'Vendor challan no.', value: g.challanNo },
        { label: 'Challan date', value: g.challanDate ? printDate(g.challanDate) : null },
        { label: 'Purchase order', value: g.po ? `${g.po.poNo}${g.po.poDate ? ` · ${printDate(g.po.poDate)}` : ''}` : 'Without PO' },
        { label: 'Vehicle no.', value: g.vehicleNo },
      ]}
      lines={g.items.map((l) => {
        const rejected = n(l.qtyRejected)
        const detail = [
          l.drawingNo ? `Drg no. ${l.drawingNo}` : null,
          l.lotNo ? `Lot ${l.lotNo}` : null,
          `Received ${n(l.qtyReceived)}${rejected > 0 ? ` · accepted ${n(l.qtyAccepted)} · rejected ${rejected}${l.rejectionReason ? ` (${l.rejectionReason})` : ''}` : ''}`,
        ].filter(Boolean).join(' · ')
        return {
          key: l.id, code: l.material?.code ?? null, hsn: l.hsnCode,
          name: `${l.material?.name ?? l.description ?? ''} — ${detail}`,
          qty: l.qtyAccepted, unit: l.material?.unit ?? null,
          rate: priced ? l.unitPrice : null, amount: priced ? round2(n(l.qtyAccepted) * n(l.unitPrice)) : null,
        }
      })}
      totals={priced ? {
        subtotal, cgst: g.interState ? 0 : round2(tax / 2), sgst: g.interState ? 0 : round2(tax / 2), igst: g.interState ? tax : 0,
        total: round2(subtotal + tax),
      } : undefined}
      remarks={<>
        <p>Quantity is the accepted quantity; rejected goods are returned to the vendor / debited.</p>
        {!priced && <p>Received without a purchase order: no rates on this receipt.</p>}
        {g.notes && <p className="whitespace-pre-line">{g.notes}</p>}
      </>}
      receiverSignature="Received & checked by (Stores / Quality)"
      backTo="/procurement/grn"
    />
  )
}
