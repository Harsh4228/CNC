// Printable credit note (Dispatch → Credit notes → Print).
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint, printDate } from '@/components/shared/GstDocumentPrint'
import { dispatchApi } from '@/lib/api'
import { CREDIT_REASONS, type CreditReason } from '@/lib/gstNotes'

interface Note {
  noteNo: string; noteDate: string; status: string; reason: CreditReason; notes: string | null
  invNo: string; invoiceDate: string; placeOfSupply: string | null
  subtotal: string; cgstAmount: string; sgstAmount: string; igstAmount: string; totalAmount: string
  customerName: string; customerGstNumber: string | null; customerAddress: string | null; customerCity: string | null; customerState: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
  irn: string | null; ackNo: string | null; ackDate: string | null; qrImage: string | null
  items: { id: string; itemCode: string | null; itemName: string | null; hsnCode: string | null; qty: string; unit: string | null; unitPrice: string; amount: string }[]
}

export default function CreditNotePrint() {
  const { id } = useParams<{ id: string }>()
  const { data: note, isLoading, error } = useQuery<Note>({
    queryKey: ['credit-note', id],
    enabled: !!id,
    queryFn: () => dispatchApi.getCreditNote(id as string),
  })
  useEffect(() => { if (note) document.title = `Credit note ${note.noteNo}` }, [note])
  if (isLoading) return <MachineLoader label="Loading credit note…" />
  if (error || !note) return <div className="p-10 text-center text-destructive">Unable to load the credit note.</div>
  return (
    <GstDocumentPrint
      title="Credit Note"
      number={note.noteNo}
      date={note.noteDate}
      draft={note.status === 'DRAFT'}
      cancelled={note.status === 'CANCELLED'}
      seller={note.company}
      party={{
        label: 'Issued to', name: note.customerName, gstin: note.customerGstNumber, address: note.customerAddress,
        extra: [note.customerCity, note.customerState].filter(Boolean).join(', ') || null,
      }}
      refs={[
        { label: 'Against invoice', value: `${note.invNo} dated ${printDate(note.invoiceDate)}` },
        { label: 'Place of supply', value: note.placeOfSupply },
        { label: 'Reason', value: CREDIT_REASONS[note.reason] ?? note.reason },
      ]}
      lines={note.items.map(l => ({ key: l.id, code: l.itemCode, name: l.itemName ?? '', hsn: l.hsnCode, qty: l.qty, unit: l.unit, rate: l.unitPrice, amount: l.amount }))}
      totals={{ subtotal: note.subtotal, cgst: note.cgstAmount, sgst: note.sgstAmount, igst: note.igstAmount, total: note.totalAmount }}
      remarks={note.notes ? <p className="whitespace-pre-line">{note.notes}</p> : undefined}
      einvoice={note.irn ? { irn: note.irn, ackNo: note.ackNo, ackDate: note.ackDate, qrImage: note.qrImage } : null}
      backTo="/dispatch/credit-notes"
    />
  )
}
