import { BadgeCheck, Clock, Ruler, Send, ShieldAlert, ShieldX } from 'lucide-react'
import { format } from 'date-fns'
import { Button } from '@/components/ui/button'
import type { TaskDetail, TaskPiece, TaskStatus } from '@/types/production'
import { SELECTABLE } from './taskUi'

interface Props {
  firstOff: TaskDetail['firstOff']
  taskStatus: TaskStatus
  /** Pieces currently selected in the picker */
  selected: TaskPiece[]
  /** Every piece of the task: the first one made is offered when nothing is selected */
  pieces?: TaskPiece[]
  /** Opens the measuring screen on this piece */
  onMeasure?: (pieceId: string) => void
  /** Setter / programmer: approves the first piece himself (after measuring it) */
  onSelfApprove?: (pieceId: string) => void
  selfApproving?: boolean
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
export function FirstOffBanner({ firstOff, taskStatus, selected, pieces = [], canAct, pending, onRequest, onMeasure, onSelfApprove, selfApproving }: Props) {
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
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border-2 border-blue-400 bg-blue-50 p-2.5 text-blue-950">
        <Clock className="h-5 w-5 shrink-0 animate-pulse text-blue-600" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold leading-tight">Waiting for QC to approve the first piece</p>
          <p className="text-xs">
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
  // The piece to send: the one selected, else the first piece made (in process), else the first ready piece
  const picked = selected.length === 1 && SELECTABLE.includes(selected[0].state) ? selected[0] : null
  const one = picked
    ?? (selected.length > 1 ? null : pieces.find((p) => p.state === 'IN_PROCESS') ?? pieces.find((p) => SELECTABLE.includes(p.state)) ?? null)
  const hint = !running
    ? taskStatus === 'PAUSED' ? 'Resume the task to send the first piece to QC.' : 'Start the task first.'
    : selected.length > 1 ? 'Several pieces are selected — keep only the first piece selected.'
    : !one ? 'No piece is ready yet.'
    : null

  return (
    <div className={rejected
      ? 'space-y-1.5 rounded-xl border-2 border-red-400 bg-red-50 p-2.5 text-red-950'
      : 'space-y-1.5 rounded-xl border-2 border-amber-400 bg-amber-50 p-2.5 text-amber-950'}>
      <div className="flex flex-wrap items-center gap-2.5">
        {rejected ? <ShieldX className="h-5 w-5 shrink-0 text-red-600" /> : <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />}
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-base font-bold leading-tight">{rejected ? 'QC rejected the first piece — correct the setup and send a new one' : 'First piece: QC check'}</p>
          {rejected && (firstOff.note || firstOff.by?.name) && (
            <p className="text-sm">QC{firstOff.by?.name ? ` (${firstOff.by.name})` : ''}: {firstOff.note ?? 'rejected'}</p>
          )}
          <p className="text-xs">
            <b>1.</b> Make the first piece · <b>2.</b> Measure it · <b>3.</b> Send it to QC.
            Until QC approves it, pieces cannot be marked OK (reject and rework still work).
          </p>
        </div>
        {canAct && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {onMeasure && (
              <Button variant="outline" className="h-10 border-2 border-amber-500 bg-white px-3 text-sm font-bold text-amber-900 hover:bg-amber-100"
                disabled={!one} onClick={() => one && onMeasure(one.id)}>
                <Ruler className="mr-1.5 h-4 w-4" />Measure{one ? ` piece ${one.pieceNo}` : ''}
              </Button>
            )}
            {onSelfApprove && (
              <Button className="h-10 bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700"
                disabled={!running || !one || selfApproving} onClick={() => one && onSelfApprove(one.id)}
                title="You are a setter: measure the piece, then approve it yourself">
                <BadgeCheck className="mr-1.5 h-4 w-4" />{selfApproving ? 'Approving…' : 'Approve myself'}
              </Button>
            )}
            <Button
              className="h-10 bg-blue-600 px-3 text-sm font-bold text-white hover:bg-blue-700"
              disabled={!running || !one || pending}
              onClick={() => one && onRequest(one.id)}
            >
              <Send className="mr-1.5 h-4 w-4" />{pending ? 'Sending…' : one ? `Send piece ${one.pieceNo} to QC` : 'Send to QC'}
            </Button>
          </div>
        )}
      </div>
      {canAct && hint && <p className="text-xs font-medium">{hint}</p>}
    </div>
  )
}
