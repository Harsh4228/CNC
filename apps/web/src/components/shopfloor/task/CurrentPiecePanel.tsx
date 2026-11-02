import { Check, Hand, Lock, Play, RotateCcw, X } from 'lucide-react'
import { useElapsedSec } from '@/lib/serverClock'
import { cn } from '@/lib/utils'
import type { TaskDetail, TaskPiece } from '@/types/production'
import { ACTIVITY_LABEL, PIECE_STATE_LABEL, clock, compactNos } from './taskUi'

interface Props {
  /** The selected pieces (one in the normal flow, several with "Select many") */
  pieces: TaskPiece[]
  timer: TaskDetail['timeline']['current']
  canRecord: boolean
  okLocked: boolean
  /** Process order not met (setup running / piece not machined): OK and Rework wait, with this reason */
  orderLock?: string | null
  busy: boolean
  /** Shown under the buttons: why OK is locked, start the task first, offline … */
  note?: string | null
  /** The last result ("3 pieces OK") while nothing is selected */
  lastResult?: string | null
  /** Several ready pieces selected: start them together */
  onStartMany?: () => void
  onOk: () => void
  onReject: () => void
  onRework: () => void
}

/** "Working on piece 2": the piece in hand, its running timer, and OK / Reject / Rework right next to it */
export function CurrentPiecePanel({ pieces, timer, canRecord, okLocked, orderLock, busy, note, lastResult, onStartMany, onOk, onReject, onRework }: Props) {
  const one = pieces.length === 1 ? pieces[0] : null
  const timerOnIt = !!one && timer?.pieceId === one.id
  const sec = useElapsedSec(timerOnIt ? timer?.startedAt : null)

  if (!pieces.length) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2 text-sm">
        <Hand className="h-4 w-4 shrink-0 text-slate-400" />
        <p className="min-w-0 truncate"><span className="font-semibold text-slate-700">Tap a white piece to start it</span>
          <span className="text-muted-foreground"> · {lastResult ?? 'you can start with setup'}</span></p>
      </div>
    )
  }

  const action = 'flex h-14 flex-1 items-center justify-center gap-2 rounded-xl text-base font-bold transition-colors disabled:opacity-40 sm:text-lg'
  return (
    <div className="overflow-hidden rounded-xl border-2 border-primary/30 bg-primary/[0.03]">
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
        {/* What is in hand */}
        <div className="flex min-w-0 items-center gap-3 sm:flex-1">
          <div className="flex h-14 min-w-[3.5rem] shrink-0 items-center justify-center rounded-b-md rounded-t-2xl bg-primary px-2 text-2xl font-bold tabular-nums text-primary-foreground">
            {one ? one.pieceNo : pieces.length}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{one ? 'Working on' : 'Selected'}</p>
            <p className="truncate font-bold">{one ? `Piece ${one.pieceNo}` : `${pieces.length} pieces · ${compactNos(pieces.map((p) => p.pieceNo), 6)}`}</p>
            {one && (
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <span>{PIECE_STATE_LABEL[one.state]}</span>
                {timerOnIt && timer && (
                  <span className="flex items-center gap-1 font-semibold text-emerald-700">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />{ACTIVITY_LABEL[timer.activity]} {clock(sec)}
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        {/* Result buttons */}
        <div className="grid grid-cols-3 gap-2 sm:flex sm:w-auto sm:min-w-[24rem]">
          {onStartMany && (
            <button type="button" className={cn(action, 'col-span-3 bg-sky-600 text-white hover:bg-sky-700')} disabled={!canRecord || busy} onClick={onStartMany}>
              <Play className="h-5 w-5" />Start
            </button>
          )}
          <button type="button" className={cn(action, 'bg-emerald-600 text-white hover:bg-emerald-700')} disabled={!canRecord || okLocked || !!orderLock || busy} onClick={onOk}
            title={orderLock ?? (okLocked ? 'Locked until the first-off is approved' : undefined)}>
            {okLocked || orderLock ? <Lock className="h-5 w-5" /> : <Check className="h-5 w-5" strokeWidth={3} />}OK
          </button>
          <button type="button" className={cn(action, 'bg-red-600 text-white hover:bg-red-700')} disabled={!canRecord || busy} onClick={onReject}>
            <X className="h-5 w-5" strokeWidth={3} />Reject
          </button>
          <button type="button" className={cn(action, 'border-2 border-amber-400 bg-white text-amber-800 hover:bg-amber-50')} disabled={!canRecord || !!orderLock || busy} onClick={onRework} title={orderLock ?? undefined}>
            <RotateCcw className="h-5 w-5" />Rework
          </button>
        </div>
      </div>
      {note && <p className="border-t border-primary/10 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800">{note}</p>}
    </div>
  )
}
