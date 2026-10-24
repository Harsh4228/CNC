import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Coffee } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { shopfloorApi } from '@/lib/api'
import type { BreakStopReason, BreakType } from '@/types/production'
import { errMsg, timerScope, words } from './taskUi'

const BREAK_TYPES: BreakType[] = ['LUNCH', 'TEA', 'WASHROOM', 'OTHER']
/** Why the machine stops, when it does */
const STOP_REASONS: BreakStopReason[] = ['LUNCH_BREAK', 'NO_OPERATOR', 'NO_MATERIAL', 'WAITING_INSPECTION', 'OTHER']

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The task that is running right now (null: not running one) — stopping the machine pauses it */
  runningTaskId: string | null
  /** Called after the break started */
  onStarted: () => void
}

/** Start a break: which kind, and whether the machine keeps running or is stopped (and why). */
export function BreakDialog({ open, onOpenChange, runningTaskId, onStarted }: Props) {
  const [breakType, setBreakType] = useState<BreakType | ''>('')
  const [machineRunning, setMachineRunning] = useState<boolean | null>(null)
  const [stopReason, setStopReason] = useState<BreakStopReason | ''>('')
  const [notes, setNotes] = useState('')
  useEffect(() => { if (open) { setBreakType(''); setMachineRunning(runningTaskId ? null : true); setStopReason(''); setNotes('') } }, [open, runningTaskId])

  // Lunch pre-selects "Lunch break" as the reason the machine stopped
  const pickType = (t: BreakType) => { setBreakType(t); if (t === 'LUNCH' && !stopReason) setStopReason('LUNCH_BREAK') }

  const start = useMutation({
    scope: runningTaskId ? timerScope(runningTaskId) : undefined,
    mutationFn: () => shopfloorApi.startBreak({
      breakType: breakType as BreakType,
      machineRunning: machineRunning !== false,
      stopReason: machineRunning === false ? (stopReason || undefined) : undefined,
      notes: notes.trim() || undefined,
    }),
    onSuccess: () => {
      onOpenChange(false)
      toast({ title: 'Break started', description: machineRunning === false ? 'The machine is stopped. End the break when you are back.' : 'The machine keeps running. End the break when you are back.' })
      onStarted()
    },
    onError: (e) => toast({ title: 'Cannot start the break', description: errMsg(e), variant: 'destructive' }),
  })

  const ready = !!breakType && machineRunning !== null && (machineRunning || !!stopReason)

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="md" title="Take a break"
      footer={<>
        <Button variant="outline" className="h-12 px-6" onClick={() => onOpenChange(false)} disabled={start.isPending}>Cancel</Button>
        <Button className="h-12 bg-sky-600 px-6 text-base text-white hover:bg-sky-700" disabled={!ready || start.isPending} onClick={() => start.mutate()}>
          <Coffee className="mr-2 h-5 w-5" />{start.isPending ? 'Starting…' : 'Start break'}
        </Button>
      </>}>
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-sm font-semibold">Kind of break</p>
          <div className="grid grid-cols-2 gap-2">
            {BREAK_TYPES.map(t => (
              <button key={t} type="button" onClick={() => pickType(t)}
                className={cn('h-14 rounded-lg border-2 text-sm font-semibold', breakType === t ? 'border-sky-500 bg-sky-50 text-sky-900' : 'border-slate-200 hover:border-slate-400')}>
                {words(t)}
              </button>
            ))}
          </div>
        </div>

        {runningTaskId && (
          <div>
            <p className="mb-2 text-sm font-semibold">The machine during the break</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMachineRunning(true)}
                className={cn('h-16 rounded-lg border-2 px-2 text-sm font-semibold', machineRunning === true ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-slate-200 hover:border-slate-400')}>
                Keeps running
                <span className="block text-xs font-normal">the piece goes on cycling</span>
              </button>
              <button type="button" onClick={() => setMachineRunning(false)}
                className={cn('h-16 rounded-lg border-2 px-2 text-sm font-semibold', machineRunning === false ? 'border-red-400 bg-red-50 text-red-800' : 'border-slate-200 hover:border-slate-400')}>
                Stopped
                <span className="block text-xs font-normal">the task is paused</span>
              </button>
            </div>
          </div>
        )}

        {machineRunning === false && (
          <div>
            <p className="mb-2 text-sm font-semibold">Why is the machine stopped?</p>
            <div className="grid grid-cols-2 gap-2">
              {STOP_REASONS.map(r => (
                <button key={r} type="button" onClick={() => setStopReason(r)}
                  className={cn('h-12 rounded-lg border-2 text-sm font-semibold', stopReason === r ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-200 hover:border-slate-400')}>
                  {words(r)}
                </button>
              ))}
            </div>
          </div>
        )}
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Note (optional)" rows={2} className="text-base" />
      </div>
    </Modal>
  )
}
