import { BadgeCheck, Clock, Send, ShieldAlert, ShieldX } from 'lucide-react'
import { format } from 'date-fns'
import { Button } from '@/components/ui/button'
import type { TaskDetail, TaskPiece, TaskStatus } from '@/types/production'
import { SELECTABLE } from './taskUi'

interface Props {
  firstOff: TaskDetail['firstOff']
  taskStatus: TaskStatus
  /** Pieces currently selected in the picker */
  selected: TaskPiece[]
  /** The operator may act on the task */
  canAct: boolean
  pending?: boolean
  onRequest: (pieceId: string) => void
}

const at = (iso: string | null) => (iso ? format(new Date(iso), 'HH:mm') : '')

/**
 * First piece after the setup must be approved by QC before pieces can be recorded OK.
 * PENDING / REJECTED: select one piece → Request first-off. REQUESTED: waiting for QC. Cleared: a small note.
 */
export function FirstOffBanner({ firstOff, taskStatus, selected, canAct, pending, onRequest }: Props) {
  const { status } = firstOff
  if (status === 'NOT_REQUIRED') return null

  if (status === 'APPROVED' || status === 'OVERRIDDEN' || status === 'REUSED') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
        <BadgeCheck className="h-5 w-5 shrink-0" />
        <span className="font-semibold">
          {status === 'APPROVED' ? 'First-off approved' : status === 'OVERRIDDEN' ? 'First-off overridden by supervisor' : 'Same setup — first-off reused'}
        </span>
        <span className="text-emerald-800">
          {firstOff.piece && status === 'APPROVED' ? `piece ${firstOff.piece.pieceNo}` : ''}
          {firstOff.by?.name ? ` · ${firstOff.by.name}` : ''}{firstOff.at ? ` · ${at(firstOff.at)}` : ''}
          {status === 'REUSED' && firstOff.reusedFrom ? ` · from ${firstOff.reusedFrom.taskNo}` : ''}
          {firstOff.note && status !== 'REUSED' ? ` · ${firstOff.note}` : ''}
        </span>
        <span className="ml-auto font-medium">Pieces can be recorded OK.</span>
      </div>
    )
  }

  if (status === 'REQUESTED') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-blue-400 bg-blue-50 p-4 text-blue-950">
        <Clock className="h-8 w-8 shrink-0 animate-pulse text-blue-600" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">Waiting for QC to approve the first piece</p>
          <p className="text-sm">
            {firstOff.piece ? <>Piece <b>{firstOff.piece.pieceNo}</b> <span className="font-mono">({firstOff.piece.serialNo})</span></> : 'First piece'}
            {firstOff.requestedAt ? ` · sent at ${at(firstOff.requestedAt)}` : ''}. OK stays locked until it is approved — reject and rework still work.
          </p>
        </div>
      </div>
    )
  }

  // PENDING or REJECTED
  const rejected = status === 'REJECTED'
  const running = taskStatus === 'IN_PROGRESS'
  const one = selected.length === 1 && SELECTABLE.includes(selected[0].state) ? selected[0] : null
  const hint = !running
    ? taskStatus === 'PAUSED' ? 'Resume the task to request the first-off.' : 'Start the task, make the first piece, then request the first-off.'
    : !selected.length ? 'Select the piece you made (tap it below), then tap "Request first-off".'
    : !one ? 'Select exactly one piece for the first-off.'
    : null

  return (
    <div className={rejected
      ? 'space-y-3 rounded-xl border-2 border-red-400 bg-red-50 p-4 text-red-950'
      : 'space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950'}>
      <div className="flex flex-wrap items-start gap-3">
        {rejected ? <ShieldX className="h-8 w-8 shrink-0 text-red-600" /> : <ShieldAlert className="h-8 w-8 shrink-0 text-amber-600" />}
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{rejected ? 'First-off rejected — correct the setup and send a new piece' : 'First piece needs approval'}</p>
          {rejected && (firstOff.note || firstOff.by?.name) && (
            <p className="text-sm">QC{firstOff.by?.name ? ` (${firstOff.by.name})` : ''}: {firstOff.note ?? 'rejected'}</p>
          )}
          <p className="text-sm">OK is locked until QC approves the first piece. Reject and rework still work.</p>
        </div>
        {canAct && (
          <Button
            className="h-14 bg-blue-600 px-6 text-lg font-bold text-white hover:bg-blue-700"
            disabled={!running || !one || pending}
            onClick={() => one && onRequest(one.id)}
          >
            <Send className="mr-2 h-5 w-5" />{pending ? 'Sending…' : one ? `Request first-off · piece ${one.pieceNo}` : 'Request first-off'}
          </Button>
        )}
      </div>
      {canAct && hint && <p className="text-sm font-medium">{hint}</p>}
    </div>
  )
}
