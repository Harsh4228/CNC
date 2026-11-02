import { Pause, Play, Square } from 'lucide-react'
import { cn } from '@/lib/utils'

export type MachineState = 'NOT_STARTED' | 'RUNNING' | 'PAUSED'

interface Props {
  state: MachineState
  machineCode?: string | null
  onStart?: () => void
  onPause?: () => void
  onResume?: () => void
  onStop?: () => void
  /** Which button is busy */
  pending?: 'start' | 'pause' | 'resume' | 'stop' | null
  disabled?: boolean
  /** Smaller buttons and no title row: for the job cards on the home screen */
  compact?: boolean
  /** The "Machine · code · status" row (default: on unless compact) — off when the parent shows it */
  showHeader?: boolean
}

const STATE_PILL: Record<MachineState, [string, string]> = {
  NOT_STARTED: ['Not started', 'bg-slate-100 text-slate-700'],
  RUNNING: ['Running', 'bg-emerald-100 text-emerald-800'],
  PAUSED: ['Paused', 'bg-amber-100 text-amber-800'],
}

/**
 * The machine's buttons in plain words: START / PAUSE / RESUME / STOP MACHINE.
 * Only the buttons that make sense now are shown; Pause and Stop ask for the reason in a popup (set in Admin → Settings).
 */
/** "● Running" / "Paused" / "Not started" */
export function MachineStatePill({ state }: { state: MachineState }) {
  const [text, tone] = STATE_PILL[state]
  return (
    <span className={cn('flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold', tone)}>
      {state === 'RUNNING' && <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />}
      {text}
    </span>
  )
}

export function MachineControls({ state, machineCode, onStart, onPause, onResume, onStop, pending, disabled, compact, showHeader = !compact }: Props) {
  const busy = !!pending || disabled
  const btn = cn('flex flex-1 items-center justify-center gap-2 rounded-xl font-bold text-white shadow-sm transition-colors disabled:opacity-50',
    compact ? 'h-12 px-2 text-sm sm:text-base' : 'h-16 text-lg sm:text-xl')
  const icon = compact ? 'h-5 w-5' : 'h-6 w-6'

  return (
    <div className={cn(showHeader && 'space-y-2')}>
      {showHeader && (
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Machine{machineCode ? <> · <span className="font-mono normal-case text-foreground">{machineCode}</span></> : null}
          </p>
          <MachineStatePill state={state} />
        </div>
      )}
      <div className="flex gap-2">
        {state === 'NOT_STARTED' && onStart && (
          <button type="button" className={cn(btn, 'bg-emerald-600 hover:bg-emerald-700')} disabled={busy} onClick={onStart}>
            <Play className={icon} />{pending === 'start' ? 'Starting…' : 'Start machine'}
          </button>
        )}
        {state === 'RUNNING' && onPause && (
          <button type="button" className={cn(btn, 'bg-amber-500 hover:bg-amber-600')} disabled={busy} onClick={onPause}>
            <Pause className={icon} />{pending === 'pause' ? 'Pausing…' : 'Pause machine'}
          </button>
        )}
        {state === 'PAUSED' && onResume && (
          <button type="button" className={cn(btn, 'bg-emerald-600 hover:bg-emerald-700')} disabled={busy} onClick={onResume}>
            <Play className={icon} />{pending === 'resume' ? 'Resuming…' : 'Resume machine'}
          </button>
        )}
        {state === 'RUNNING' && onStop && (
          <button type="button" className={cn(btn, 'bg-red-600 hover:bg-red-700')} disabled={busy} onClick={onStop}>
            <Square className={cn(icon, 'fill-current')} />{pending === 'stop' ? 'Stopping…' : 'Stop machine'}
          </button>
        )}
      </div>
    </div>
  )
}
