import { useEffect, useState } from 'react'
import { AlertOctagon, Pause } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import type { DowntimeReason, StopReason } from '@/types/production'
import { StopReasonPicker, reasonText, useStopReasons } from './StopReasonPicker'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Pre-selected (e.g. BREAKDOWN from "Report breakdown") */
  initialReason?: DowntimeReason | ''
  pending?: boolean
  onConfirm: (reason: DowntimeReason, notes: string) => void
  /** Wording: 'machine' inside the job screen, 'job' on the home-screen cards */
  subject?: 'machine' | 'job'
}

/** Pause the machine with a reason from Admin → Settings; a BREAKDOWN reason raises a maintenance ticket. */
export function PauseTaskDialog({ open, onOpenChange, initialReason = '', pending, onConfirm, subject = 'machine' }: Props) {
  const { reasons, isLoading } = useStopReasons('PAUSE')
  const [reason, setReason] = useState<StopReason | null>(null)
  const [notes, setNotes] = useState('')
  // Fresh choice each time the popup opens (only then — not on every redraw, which would clear the operator's tap)
  useEffect(() => {
    if (open) { setReason(null); setNotes('') }
  }, [open])
  // A preset reason (e.g. Breakdown) is picked once the reasons have loaded
  useEffect(() => {
    if (open && initialReason && reasons.length) setReason((cur) => cur ?? reasons.find((r) => r.category === initialReason) ?? null)
  }, [open, initialReason, reasons])

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={`Pause the ${subject} — why?`}
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
        <Button className="h-12 bg-amber-500 px-6 text-base text-white hover:bg-amber-600" disabled={!reason || pending}
          onClick={() => reason && onConfirm(reason.category, reasonText(reason, notes.trim()))}>
          <Pause className="mr-2 h-5 w-5" />{pending ? 'Pausing…' : `Pause ${subject}`}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <StopReasonPicker reasons={reasons} value={reason} onChange={setReason} loading={isLoading} tone="amber" />
        {reason?.category === 'BREAKDOWN' && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
            A maintenance ticket is raised for this machine automatically.
          </div>
        )}
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Details (optional)" rows={2} className="text-base" />
      </div>
    </Modal>
  )
}
