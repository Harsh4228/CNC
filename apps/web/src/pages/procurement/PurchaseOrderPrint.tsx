// Printable purchase order (/procurement/purchase-orders/:id/print): print it or save it as PDF from the browser's
// print dialog — before it is sent to the vendor too. Rates, GST and totals as on the PO.
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { procurementApi } from '@/lib/api'

interface PrintPo {
  id: string; poNo: string; poDate: string; status: string; poType: string; amendmentNo: number; expectedDelivery: string | null; notes: string | null
  subtotal: number; taxAmount: string | number; totalAmount: string | number; interState: boolean
  vendor: { name: string; gstNumber: string | null; address: string | null; phone: string | null; email: string | null; paymentTerms: string | null } | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
  items: {
    id: string; description: string | null; qty: string; unitPrice: string; taxPct: string | null; lineSubtotal: number; notes: string | null
    material: { name: string; code: string; unit: string } | null; item: { name: string; code: string; unit: string } | null
  }[]
}

const PO_TYPE: Record<string, string> = { MATERIAL: 'Material', SERVICE: 'Service', SUBCONTRACT: 'Subcontract / job work' }

export default function PurchaseOrderPrint() {
  const { id = '' } = useParams<{ id: string }>()
  const { data: po, isLoading, error } = useQuery<PrintPo>({ queryKey: ['purchase-order', id, 'print'], queryFn: () => procurementApi.getPurchaseOrder(id) })
  useEffect(() => { if (po) document.title = `Purchase order ${po.poNo}` }, [po])
  if (isLoading) return <MachineLoader label="Loading purchase order…" />
  if (error || !po) return <div className="p-10 text-center text-destructive">Unable to load the purchase order.</div>
  const tax = Number(po.taxAmount) || 0
  const v = po.vendor
  return (
    <GstDocumentPrint
      title="Purchase Order"
      number={po.poNo}
      date={po.poDate}
      cancelled={po.status === 'CANCELLED'}
      seller={po.company}
      party={{ label: 'To (vendor)', name: v?.name ?? '', gstin: v?.gstNumber ?? null, address: v?.address ?? null, extra: [v?.phone, v?.email].filter(Boolean).join(' · ') || null }}
      refs={[
        { label: 'PO type', value: PO_TYPE[po.poType] ?? po.poType },
        // Changed after it was first sent: the vendor works to this revision
        { label: 'Amendment', value: po.amendmentNo > 0 ? `Rev ${po.amendmentNo}` : null },
        { label: 'Deliver by', value: po.expectedDelivery ? printDate(po.expectedDelivery) : null },
        { label: 'Payment terms', value: v?.paymentTerms ?? null },
      ]}
      lines={po.items.map((l) => {
        const what = l.material ?? l.item
        return {
          key: l.id, code: what?.code ?? null, name: [what?.name ?? l.description ?? '', l.notes].filter(Boolean).join(' — '),
          qty: l.qty, unit: what?.unit ?? null, rate: l.unitPrice, amount: l.lineSubtotal,
        }
      })}
      totals={{
        subtotal: po.subtotal,
        cgst: po.interState ? 0 : tax / 2, sgst: po.interState ? 0 : tax / 2, igst: po.interState ? tax : 0,
        total: po.totalAmount,
      }}
      remarks={<>
        <p>Please quote this PO number on your challan and invoice. Goods are subject to our inspection on receipt.</p>
        {po.notes && <p className="whitespace-pre-line">{po.notes}</p>}
      </>}
      backTo={`/procurement/purchase-orders/${po.id}`}
    />
  )
}
