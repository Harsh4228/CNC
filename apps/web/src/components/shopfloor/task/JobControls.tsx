import { ChevronRight, Pause, Play } from 'lucide-react'
import { cn } from '@/lib/utils'

export type JobState = 'NOT_STARTED' | 'RUNNING' | 'PAUSED'

interface Props {
  state: JobState
  onStart: () => void
  onPause: () => void
  onResume: () => void
  /** Open the job screen — breaks, hand over, breakdown, finish and the machine buttons are in there */
  onOpen: () => void
  pending?: 'start' | 'pause' | 'resume' | null
  disabled?: boolean
}

/**
 * The job's buttons on the home-screen cards: START JOB / PAUSE JOB / RESUME JOB + OPEN JOB.
 * The machine's own buttons (pause / stop machine) live inside the job screen.
 */
export function JobControls({ state, onStart, onPause, onResume, onOpen, pending, disabled }: Props) {
  const busy = !!pending || disabled
  const main = 'flex h-12 flex-1 items-center justify-center gap-2 rounded-xl px-2 text-sm font-bold text-white shadow-sm transition-colors disabled:opacity-50 sm:text-base'
  return (
    <div className="flex gap-2">
      {state === 'NOT_STARTED' && (
        <button type="button" className={cn(main, 'bg-emerald-600 hover:bg-emerald-700')} disabled={busy} onClick={onStart}>
          <Play className="h-5 w-5" />{pending === 'start' ? 'Starting…' : 'Start job'}
        </button>
      )}
      {state === 'RUNNING' && (
        <button type="button" className={cn(main, 'bg-amber-500 hover:bg-amber-600')} disabled={busy} onClick={onPause}>
          <Pause className="h-5 w-5" />{pending === 'pause' ? 'Pausing…' : 'Pause job'}
        </button>
      )}
      {state === 'PAUSED' && (
        <button type="button" className={cn(main, 'bg-emerald-600 hover:bg-emerald-700')} disabled={busy} onClick={onResume}>
          <Play className="h-5 w-5" />{pending === 'resume' ? 'Resuming…' : 'Resume job'}
        </button>
      )}
      {state !== 'NOT_STARTED' && (
        <button type="button" onClick={onOpen}
          className="flex h-12 flex-1 items-center justify-center gap-1 rounded-xl border-2 border-slate-200 bg-white px-2 text-sm font-bold text-slate-800 transition-colors hover:bg-slate-50 sm:text-base">
          Open job<ChevronRight className="h-5 w-5" />
        </button>
      )}
    </div>
  )
}
