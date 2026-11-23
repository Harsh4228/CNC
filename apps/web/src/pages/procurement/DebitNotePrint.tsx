// Printable debit note (Procurement → Debit notes → Print).
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { GstDocumentPrint } from '@/components/shared/GstDocumentPrint'
import { procurementApi } from '@/lib/api'
import { DEBIT_REASONS, type DebitReason } from '@/lib/gstNotes'

interface Note {
  noteNo: string; noteDate: string; status: string; reason: DebitReason; notes: string | null; vendorBillNo: string | null; grnNo: string | null
  subtotal: string; cgstAmount: string; sgstAmount: string; igstAmount: string; totalAmount: string
  vendorName: string; vendorGstNumber: string | null; vendorAddress: string | null
  company: { name: string | null; gstNumber: string | null; address: string | null; phone: string | null; email: string | null }
  items: { id: string; description: string; hsnCode: string | null; qty: string; unit: string | null; unitPrice: string; amount: string }[]
}

export default function DebitNotePrint() {
  const { id } = useParams<{ id: string }>()
  const { data: note, isLoading, error } = useQuery<Note>({
    queryKey: ['debit-note', id],
    enabled: !!id,
    queryFn: () => procurementApi.getDebitNote(id as string),
  })
  useEffect(() => { if (note) document.title = `Debit note ${note.noteNo}` }, [note])
  if (isLoading) return <MachineLoader label="Loading debit note…" />
  if (error || !note) return <div className="p-10 text-center text-destructive">Unable to load the debit note.</div>
  return (
    <GstDocumentPrint
      title="Debit Note"
      number={note.noteNo}
      date={note.noteDate}
      draft={note.status === 'DRAFT'}
      cancelled={note.status === 'CANCELLED'}
      seller={note.company}
      party={{ label: 'Issued to (vendor)', name: note.vendorName, gstin: note.vendorGstNumber, address: note.vendorAddress }}
      refs={[
        { label: 'Your bill no.', value: note.vendorBillNo },
        { label: 'Our goods receipt', value: note.grnNo },
        { label: 'Reason', value: DEBIT_REASONS[note.reason] ?? note.reason },
      ]}
      lines={note.items.map(l => ({ key: l.id, name: l.description, hsn: l.hsnCode, qty: l.qty, unit: l.unit, rate: l.unitPrice, amount: l.amount }))}
      totals={{ subtotal: note.subtotal, cgst: note.cgstAmount, sgst: note.sgstAmount, igst: note.igstAmount, total: note.totalAmount }}
      remarks={note.notes ? <p className="whitespace-pre-line">{note.notes}</p> : undefined}
      backTo="/procurement/debit-notes"
    />
  )
}
