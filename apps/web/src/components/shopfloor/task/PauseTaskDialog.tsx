import { useEffect, useState } from 'react'
import { AlertOctagon, Pause } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { cn } from '@/lib/utils'
import { useStopReasons, reasonText } from './StopReasonPicker'
import type { StopReason } from '@/types/production'
import type { DowntimeReason } from '@/types/production'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Pre-selected (e.g. BREAKDOWN from "Report breakdown") */
  initialReason?: DowntimeReason | ''
  pending?: boolean
  onConfirm: (reason: DowntimeReason, notes: string) => void
}

export const PAUSE_REASON_OPTIONS: { value: DowntimeReason; label: string }[] = [
  { value: 'NO_MATERIAL',        label: 'Material waiting' },
  { value: 'NO_OPERATOR',        label: 'Operator away' },
  { value: 'LUNCH_BREAK',        label: 'Tea break' },
  { value: 'OTHER',              label: 'Brief hold' },
  { value: 'BREAKDOWN',          label: 'Breakdown' },
  { value: 'POWER_CUT',          label: 'Power cut' },
  { value: 'CHANGEOVER',         label: 'Machine alarm' },
  { value: 'PLANNED_MAINTENANCE',label: 'Maintenance' },
  { value: 'WAITING_INSPECTION', label: 'Quality check' },
  { value: 'NO_LOAD',            label: 'No load' },
  { value: 'AIR_FAULT',          label: 'Air pressure' },
  { value: 'SCRAP_REMOVE',       label: 'Temporary stop' },
]

/** The pause reasons of Admin → Operator panel (built-in list until they are loaded or when none are set) */
export function usePauseReasons(): StopReason[] {
  const { reasons } = useStopReasons('PAUSE')
  return reasons.length ? reasons : PAUSE_REASON_OPTIONS.map((o) => ({ label: o.label, category: o.value, use: 'BOTH' as const }))
}

/** Pause with a reason from Admin → Operator panel; a BREAKDOWN reason raises a maintenance ticket. */
export function PauseTaskDialog({ open, onOpenChange, initialReason = '', pending, onConfirm }: Props) {
  const reasons = usePauseReasons()
  const [picked, setPicked] = useState<StopReason | null>(null)
  const [notes, setNotes] = useState('')
  useEffect(() => {
    if (open) { setPicked(initialReason ? reasons.find((r) => r.category === initialReason) ?? null : null); setNotes('') }
  }, [open, initialReason]) // eslint-disable-line react-hooks/exhaustive-deps
  const breakdown = picked?.category === 'BREAKDOWN'

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Pause the task — why?"
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
        <Button className="h-12 bg-amber-500 px-6 text-base text-white hover:bg-amber-600" disabled={!picked || pending}
          onClick={() => picked && onConfirm(picked.category, reasonText(picked, notes.trim()))}>
          <Pause className="mr-2 h-5 w-5" />{pending ? 'Pausing…' : 'Pause task'}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {reasons.map((r) => {
            const on = picked?.label === r.label
            const red = r.category === 'BREAKDOWN'
            return (
              <button key={r.label} type="button" onClick={() => setPicked(r)}
                className={cn('min-h-14 rounded-xl border-2 px-2 text-sm font-semibold leading-tight transition-colors',
                  on
                    ? red ? 'border-red-500 bg-red-600 text-white' : 'border-amber-500 bg-amber-50 text-amber-900'
                    : red ? 'border-red-200 text-red-700 hover:border-red-400 hover:bg-red-50' : 'border-slate-200 text-slate-700 hover:border-slate-400')}>
                {r.label}
              </button>
            )
          })}
        </div>
        {breakdown && (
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
