import { BadgeCheck, Clock, Lock, Send, ShieldAlert, ShieldX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { TaskTrial } from '@/types/production'

interface Props {
  trial: TaskTrial
  /** The task is running (pieces can be made) */
  running: boolean
  /** The operator may act on the task */
  canAct: boolean
  pending?: boolean
  onSend: () => void
}

/**
 * The first N pieces of a task need setting approval before the others can be made. This banner says where the task
 * is: make the first pieces → send them → wait for the inspector and quality → approved (all pieces open) or rejected
 * (correct the setup and make them again). One button: "Send for approval".
 */
export function TrialBanner({ trial, running, canAct, pending, onSend }: Props) {
  if (trial.status === 'NOT_REQUIRED') return null

  if (trial.status === 'APPROVED') {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
        <BadgeCheck className="h-5 w-5 shrink-0" />
        <span className="font-semibold">Setting approved</span>
        {trial.approval && <span className="text-emerald-800">· {trial.approval.approvalNo}</span>}
        <span className="ml-auto font-medium">All pieces can be made.</span>
      </div>
    )
  }

  const waiting = trial.status === 'WAITING'
  // After a rejection the rejected pieces are out; once the next trial pieces are made it can be sent again
  const rejected = trial.status === 'REJECTED'
  const ready = trial.canSend
  const tone = waiting ? 'border-blue-400 bg-blue-50 text-blue-950' : rejected ? 'border-red-400 bg-red-50 text-red-950' : ready ? 'border-emerald-400 bg-emerald-50 text-emerald-950' : 'border-amber-400 bg-amber-50 text-amber-950'
  const Icon = waiting ? Clock : rejected ? ShieldX : ready ? Send : ShieldAlert
  const pct = trial.qty ? Math.min(100, Math.round((trial.made / trial.qty) * 100)) : 0

  return (
    <div className={cn('space-y-2 rounded-xl border-2 p-3', tone)}>
      <div className="flex items-start gap-3">
        <Icon className={cn('mt-0.5 h-6 w-6 shrink-0', waiting && 'animate-pulse')} />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold leading-tight">
            {waiting ? 'Waiting for setting approval' : rejected ? 'Setting rejected — pieces rejected' : ready ? `${trial.qty} piece${trial.qty === 1 ? '' : 's'} ready — send for approval` : `Make the first ${trial.qty} piece${trial.qty === 1 ? '' : 's'}`}
          </p>
          <p className="text-sm">{trial.message}</p>
          {trial.approval && (waiting || rejected) && <p className="text-xs opacity-80">Report {trial.approval.approvalNo}</p>}
        </div>
      </div>

      {!waiting && (
        <div className="flex h-2.5 overflow-hidden rounded-full bg-white/70">
          <div className="bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!waiting && <span className="text-sm font-semibold tabular-nums">{trial.made} of {trial.qty} made</span>}
        {trial.lockedCount > 0 && (
          <span className="flex items-center gap-1 text-sm"><Lock className="h-4 w-4" />{trial.lockedCount} other piece{trial.lockedCount === 1 ? '' : 's'} locked until approved</span>
        )}
        {canAct && !waiting && (
          <Button className="ml-auto h-12 bg-blue-600 px-5 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40" disabled={!running || !ready || pending} onClick={onSend}>
            <Send className="mr-2 h-5 w-5" />{pending ? 'Sending…' : 'Send for approval'}
          </Button>
        )}
      </div>
      {canAct && !waiting && !ready && (
        <p className="text-xs opacity-90">
          {!running ? 'Start the task first.' : 'Start each of the first pieces below. The button turns on when all of them are made.'}
        </p>
      )}
    </div>
  )
}
