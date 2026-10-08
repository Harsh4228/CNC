import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  ArrowDownToLine, ArrowUpFromLine, BadgeCheck, ChevronDown, ChevronUp, Cog, Hourglass, MoreHorizontal, RefreshCw,
  Ruler, Scissors, Square, Timer, Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { ActivityType } from '@/types'
import type { TaskDetail, TaskPiece } from '@/types/production'
import { ACTIVITY_LABEL, clock, errMsg, minutes } from './taskUi'

const ACTIVITIES: { key: ActivityType; icon: typeof Wrench; perPiece?: boolean }[] = [
  { key: 'SETUP', icon: Wrench },
  { key: 'FIRST_PIECE', icon: BadgeCheck, perPiece: true },
  { key: 'LOADING', icon: ArrowDownToLine, perPiece: true },
  { key: 'CYCLE', icon: Cog, perPiece: true },
  { key: 'UNLOADING', icon: ArrowUpFromLine, perPiece: true },
  { key: 'INSPECTION', icon: Ruler, perPiece: true },
  { key: 'DEBURRING', icon: Scissors, perPiece: true },
  { key: 'TOOL_CHANGE', icon: RefreshCw },
  { key: 'WAITING', icon: Hourglass },
  { key: 'OTHER', icon: MoreHorizontal },
]
/** Same tones as PieceWorkPanel */
const TONE: Record<ActivityType, string> = {
  SETUP: 'bg-violet-600', FIRST_PIECE: 'bg-violet-500', LOADING: 'bg-sky-600', CYCLE: 'bg-emerald-600',
  UNLOADING: 'bg-sky-600', INSPECTION: 'bg-teal-600', DEBURRING: 'bg-teal-500', TOOL_CHANGE: 'bg-amber-600',
  WAITING: 'bg-orange-600', OTHER: 'bg-slate-600',
}

interface Props {
  taskId: string
  timeline: TaskDetail['timeline']
  /** IN_PROGRESS or PAUSED (a timer on a paused task resumes it) */
  started: boolean
  /** Exactly one piece selected → per-piece activities are booked on it */
  piece: TaskPiece | null
  canAct: boolean
  onChanged: () => void
}

/** One running clock for the task: setup, first-off, loading, cycle … Starting one ends the previous. */
export function TaskTimers({ taskId, timeline, started, piece, canAct, onChanged }: Props) {
  const current = timeline.current
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!current) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [current])
  const runningSec = current ? (now - new Date(current.startedAt).getTime()) / 1000 : 0
  const [showLog, setShowLog] = useState(false)

  const startMutation = useMutation({
    mutationFn: (v: { activity: ActivityType; pieceId: string | null }) => shopfloorApi.startTaskActivity(taskId, v),
    onSuccess: onChanged,
    onError: (e) => toast({ title: 'Cannot start the timer', description: errMsg(e), variant: 'destructive' }),
  })
  const stopMutation = useMutation({
    mutationFn: () => shopfloorApi.stopTaskActivity(taskId),
    onSuccess: onChanged,
    onError: (e) => toast({ title: 'Cannot stop the timer', description: errMsg(e), variant: 'destructive' }),
  })
  const busy = startMutation.isPending || stopMutation.isPending
  const booked = Object.entries(timeline.minutesByActivity).filter(([, m]) => (m ?? 0) > 0) as [ActivityType, number][]

  return (
    <div className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold"><Timer className="h-5 w-5" />Time</p>
        <p className="text-sm text-muted-foreground">
          {piece ? <>Loading, cycle … are booked on <b className="text-foreground">piece {piece.pieceNo}</b></> : 'Select one piece to book loading, cycle … on it'}
        </p>
      </div>

      <div className={cn('rounded-xl p-4 text-center text-white', current ? TONE[current.activity] : 'bg-slate-400')}>
        {current ? (
          <>
            <p className="text-sm uppercase tracking-widest opacity-90">
              {ACTIVITY_LABEL[current.activity]}{current.serialNo ? ` · ${current.serialNo}` : ''}
            </p>
            <p className="font-mono text-6xl font-bold tabular-nums">{clock(runningSec)}</p>
          </>
        ) : (
          <>
            <p className="text-sm uppercase tracking-widest opacity-90">No timer running</p>
            <p className="font-mono text-6xl font-bold">--:--</p>
          </>
        )}
      </div>

      {!started && <p className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">Start the task to book time.</p>}

      {started && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {ACTIVITIES.map((a) => {
            const running = current?.activity === a.key && (!a.perPiece || !piece || current?.pieceId === piece.id)
            const Icon = a.icon
            return (
              <button
                key={a.key}
                type="button"
                disabled={!canAct || busy || running}
                onClick={() => startMutation.mutate({ activity: a.key, pieceId: a.perPiece && piece ? piece.id : null })}
                className={cn(
                  'flex h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed',
                  running ? `${TONE[a.key]} border-transparent text-white` : 'border-slate-200 bg-white text-slate-800 hover:border-slate-400',
                  !canAct && 'opacity-50',
                )}
              >
                <Icon className="h-6 w-6" />{ACTIVITY_LABEL[a.key]}
              </button>
            )
          })}
          <button
            type="button"
            disabled={!canAct || !current || busy}
            onClick={() => stopMutation.mutate()}
            className="flex h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border-2 border-slate-400 bg-slate-100 text-sm font-semibold text-slate-800 disabled:opacity-40"
          >
            <Square className="h-6 w-6" />Stop
          </button>
        </div>
      )}

      {(booked.length > 0 || timeline.recent.length > 0) && (
        <div className="space-y-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Total {minutes(timeline.totalMin)}</span>
            {booked.map(([a, m]) => (
              <span key={a} className="rounded-full bg-slate-100 px-2.5 py-0.5">{ACTIVITY_LABEL[a]} {minutes(m)}</span>
            ))}
            {timeline.recent.length > 0 && (
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setShowLog((v) => !v)}>
                {showLog ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}Log
              </Button>
            )}
          </div>
          {showLog && (
            <ul className="max-h-72 divide-y overflow-y-auto text-sm">
              {timeline.recent.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className={cn(l.running && 'font-semibold text-emerald-700')}>
                    {ACTIVITY_LABEL[l.activity]}{l.serialNo ? ` · ${l.serialNo}` : ''}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {new Date(l.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{l.operatorName ? ` · ${l.operatorName}` : ''}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">{l.running ? 'running' : clock(l.seconds)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
