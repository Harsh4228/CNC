import { useEffect, useState } from 'react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { LostReason } from '@/types'
import { toLocalDay } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

export const LOST_REASON_LABEL: Record<LostReason, string> = {
  PRICE: 'Price too high',
  DELIVERY: 'Delivery time',
  TECHNICAL: 'Technical / capability',
  NO_RESPONSE: 'No response from customer',
  OTHER: 'Other',
}

export interface LostQuoteInput { reason: LostReason; note: string | null; competitorPrice: number | null }

/** Reject = quote lost: why, a note and (optionally) the competitor's price — feeds win/loss analysis. */
export function LostQuoteDialog({ open, onOpenChange, onSubmit, isLoading }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (data: LostQuoteInput) => void
  isLoading?: boolean
}) {
  const [reason, setReason] = useState<LostReason | ''>('')
  const [note, setNote] = useState('')
  const [competitorPrice, setCompetitorPrice] = useState('')
  useEffect(() => { if (open) { setReason(''); setNote(''); setCompetitorPrice('') } }, [open])

  const noteMissing = reason === 'OTHER' && !note.trim()
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Mark Quotation Lost"
      description="If the quote came from an RFQ, the RFQ goes back to OPEN so it can be quoted again."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={!reason || noteMissing || isLoading}
            onClick={() => reason && onSubmit({ reason, note: note.trim() || null, competitorPrice: competitorPrice ? Number(competitorPrice) : null })}>
            {isLoading ? 'Saving…' : 'Mark Lost'}
          </Button>
        </>
      }>
      <div className="space-y-4">
        <FormField label="Reason" required>
          <Select value={reason} onValueChange={v => setReason(v as LostReason)}>
            <SelectTrigger><SelectValue placeholder="Why was it lost?" /></SelectTrigger>
            <SelectContent>
              {(Object.keys(LOST_REASON_LABEL) as LostReason[]).map(r => <SelectItem key={r} value={r}>{LOST_REASON_LABEL[r]}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Note" required={reason === 'OTHER'} error={noteMissing ? 'Add a note for "Other"' : undefined}>
          <Textarea value={note} onChange={e => setNote(e.target.value)} rows={3} placeholder="What the customer said…" />
        </FormField>
        <FormField label="Competitor price (₹, total)">
          <Input type="number" min="0" step="0.01" value={competitorPrice} onChange={e => setCompetitorPrice(e.target.value)} placeholder="If known" />
        </FormField>
      </div>
    </Modal>
  )
}

const isoDay = (d: Date) => toLocalDay(d)

/** Extend (or change) the valid-until date of a draft / sent quote. */
export function ValidityDialog({ open, onOpenChange, current, defaultDays, onSubmit, isLoading }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  current?: string | null
  defaultDays: number
  onSubmit: (validUntil: string) => void
  isLoading?: boolean
}) {
  const [date, setDate] = useState('')
  useEffect(() => {
    if (!open) return
    const base = new Date()
    base.setDate(base.getDate() + defaultDays)
    setDate(isoDay(base))
  }, [open, defaultDays])

  const inPast = !!date && date < isoDay(new Date())
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Quotation Validity" size="sm"
      description={current ? `Currently valid until ${current.slice(0, 10)}` : 'No validity date set'}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!date || inPast || isLoading} onClick={() => onSubmit(date)}>{isLoading ? 'Saving…' : 'Save'}</Button>
        </>
      }>
      <FormField label="Valid until" required error={inPast ? 'Pick today or a later date' : undefined}>
        <DateInput value={date} onChange={e => setDate(e.target.value)} />
      </FormField>
    </Modal>
  )
}
