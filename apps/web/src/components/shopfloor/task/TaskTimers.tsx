import { format } from 'date-fns'
import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownToLine, ArrowUpFromLine, BadgeCheck, ChevronDown, ChevronUp, Cog, Hourglass, MoreHorizontal, RefreshCw,
  Ruler, Scissors, Square, Timer, Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { LIVE_CLIENT_ID } from '@/lib/live'
import { serverNow, useElapsedSec } from '@/lib/serverClock'
import { cn } from '@/lib/utils'
import type { ActivityType } from '@/types'
import type { TaskDetail, TaskPiece, TimerAnswer } from '@/types/production'
import { ACTIVITY_LABEL, clock, errMsg, minutes, timerMutationKey, timerScope } from './taskUi'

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

/** A timer tap: start an activity, or stop the running one (activity null). clientAt: the tap on the server clock. */
interface Tap { activity: ActivityType | null; pieceId: string | null; serialNo: string | null; clientAt: string }

interface Props {
  taskId: string
  timeline: TaskDetail['timeline']
  /** IN_PROGRESS or PAUSED (a timer on a paused task resumes it) */
  started: boolean
  /** Exactly one piece selected → per-piece activities are booked on it */
  piece: TaskPiece | null
  canAct: boolean
  /** May stop the running timer — also while the work order is on hold (the server allows it). Defaults to canAct. */
  canStop?: boolean
  /** The task has a machine (setup and first-off are booked on it). Defaults to true. */
  hasMachine?: boolean
  onChanged: () => void
  /** The big clock — off when the page shows <TimerClock> elsewhere */
  showClock?: boolean
  className?: string
}

/**
 * One running clock for the task: setup, first-off, loading, cycle … Starting one ends the previous.
 * A tap shows at once (the clock runs from the tap) while the server books it in the background; the server's
 * answer then replaces it. Clocks count on the server's clock (lib/serverClock), like the start times they show.
 */
export function TaskTimers({ taskId, timeline, started, piece, canAct, canStop = canAct, hasMachine = true, onChanged, showClock = true, className }: Props) {
  const qc = useQueryClient()
  const current = timeline.current
  const [showLog, setShowLog] = useState(false)

  const setTimeline = (fn: (t: TaskDetail['timeline']) => TaskDetail['timeline']) =>
    qc.setQueryData<TaskDetail>(['task', taskId], (d) => d && { ...d, timeline: fn(d.timeline) })
  // Taps not answered yet: only the answer to the last one replaces what the screen shows
  const inFlight = useRef(0)
  // Something besides the time changed (task resumed, piece started) or a tap failed: reload the task after the last answer
  const reload = useRef(false)
  // The timeline as the server last answered it (before / during a burst of taps)
  const confirmed = useRef<TaskDetail['timeline'] | null>(null)

  const timerMutation = useMutation({
    mutationKey: timerMutationKey(taskId),
    // Sent one after another in tap order: a quick Loading → Cycle reaches the server as Loading, then Cycle
    scope: timerScope(taskId),
    mutationFn: (t: Tap): Promise<TimerAnswer> => {
      const tap = { clientAt: t.clientAt, clientId: LIVE_CLIENT_ID }
      return t.activity
        ? shopfloorApi.startTaskActivity(taskId, { ...tap, activity: t.activity, pieceId: t.pieceId })
        : shopfloorApi.stopTaskActivity(taskId, tap)
    },
    onMutate: async (t) => {
      // First tap of a burst: remember the timeline the server last confirmed (put back if the taps fail)
      if (inFlight.current === 0) confirmed.current = qc.getQueryData<TaskDetail>(['task', taskId])?.timeline ?? null
      inFlight.current += 1
      await qc.cancelQueries({ queryKey: ['task', taskId] })   // a refetch already on the way would bring the old timer back
      setTimeline((tl) => ({
        ...tl,
        current: t.activity ? { id: 'pending', activity: t.activity, startedAt: t.clientAt, pieceId: t.pieceId, serialNo: t.serialNo } : null,
      }))
    },
    onSuccess: (r) => {
      if (r.taskChanged) reload.current = true
      confirmed.current = r.timeline
      if (inFlight.current === 1) setTimeline(() => r.timeline)
    },
    onError: (e, t) => {
      reload.current = true
      // Last tap on the way failed: undo the optimistic clock, else a fake clock keeps running if the reload fails too
      // (with a later tap still on the way, that tap's answer decides what shows)
      if (inFlight.current === 1 && confirmed.current) { const back = confirmed.current; setTimeline(() => back) }
      toast({ title: t.activity ? 'Cannot start the timer' : 'Cannot stop the timer', description: errMsg(e), variant: 'destructive' })
    },
    onSettled: () => {
      inFlight.current -= 1
      if (inFlight.current === 0 && reload.current) {
        reload.current = false
        onChanged()
      }
    },
  })
  /** Why an activity cannot start (same rule as the server): a piece activity needs a piece, setup needs a machine */
  const blockOf = (key: ActivityType, perPiece: boolean) =>
    perPiece && !piece ? `Select a piece first — ${ACTIVITY_LABEL[key].toLowerCase()} is booked on a piece`
      : (key === 'SETUP' || key === 'FIRST_PIECE') && !hasMachine ? `Pick a machine first — ${ACTIVITY_LABEL[key].toLowerCase()} is booked on a machine`
      : null
  const tap = (activity: ActivityType | null, onPiece: TaskPiece | null) => timerMutation.mutate({
    activity, pieceId: onPiece?.id ?? null, serialNo: onPiece?.serialNo ?? null, clientAt: new Date(serverNow()).toISOString(),
  })
  const booked = Object.entries(timeline.minutesByActivity).filter(([, m]) => (m ?? 0) > 0) as [ActivityType, number][]

  return (
    <div className={cn('space-y-2.5 rounded-xl border bg-card p-3 shadow-sm sm:p-4', className)}>
      <div className="space-y-0.5">
        <p className="flex items-center gap-2 text-lg font-bold"><Timer className="h-5 w-5" />Work timer</p>
        <p className="text-sm text-muted-foreground">
          {piece ? <>Time goes to <b className="text-foreground">piece {piece.pieceNo}</b>. Tap what you are doing now.</> : 'Tap what you are doing now. Pick one piece above for loading, cycle and checking.'}
        </p>
      </div>

      {showClock && <TimerClock current={current} started={started} />}

      {!started && <p className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">Start the task to book time.</p>}

      {started && (
        // As many columns as fit the card (it is narrow beside the pieces on a large screen, full width on a phone)
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
          {ACTIVITIES.map((a) => {
            const running = current?.activity === a.key && (!a.perPiece || !piece || current?.pieceId === piece.id)
            const block = blockOf(a.key, !!a.perPiece)
            const Icon = a.icon
            return (
              <button
                key={a.key}
                type="button"
                // Off (greyed, with the reason on hover) until the rule is met; the server checks the same rule
                disabled={!canAct || running || !!block}
                title={block ?? undefined}
                onClick={() => tap(a.key, a.perPiece ? piece : null)}
                className={cn(
                  'flex min-h-[3.5rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 py-1.5 text-center text-xs font-semibold leading-tight sm:min-h-[4.5rem] sm:gap-1 sm:text-sm transition-colors disabled:cursor-not-allowed',
                  running ? `${TONE[a.key]} border-transparent text-white` : 'border-border bg-card text-foreground hover:border-border/80',
                  (!canAct || block) && 'opacity-40',
                )}
              >
                <Icon className="h-6 w-6 shrink-0" /><span className="w-full truncate">{ACTIVITY_LABEL[a.key]}</span>
              </button>
            )
          })}
          <button
            type="button"
            disabled={!canStop || !current}
            onClick={() => tap(null, null)}
            className="flex min-h-[3.5rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 border-border bg-muted px-1 py-1.5 text-xs font-semibold sm:min-h-[4.5rem] sm:text-sm text-foreground disabled:opacity-40"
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
              <span key={a} className="rounded-full bg-muted px-2.5 py-0.5">{ACTIVITY_LABEL[a]} {minutes(m)}</span>
            ))}
            {timeline.recent.length > 0 && (
              <Button variant="ghost" size="sm" className="ml-auto h-10 min-w-[2.5rem]" onClick={() => setShowLog((v) => !v)}>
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

/** The running work timer: activity, big time, start time — or an empty clock. Reads the same task timeline. */
export function TimerClock({ current, started, className }: { current: TaskDetail['timeline']['current']; started: boolean; className?: string }) {
  const runningSec = useElapsedSec(current?.startedAt)
  return (
    <div className={cn('flex min-h-[7.5rem] flex-col justify-center rounded-xl px-4 py-3 text-center',
      current ? cn(TONE[current.activity], 'text-white shadow-sm') : 'border bg-white text-slate-400 shadow-sm', className)}>
      {current ? (
        <>
          <p className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-widest text-white/90">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/70" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-white" />
            </span>
            {ACTIVITY_LABEL[current.activity]}{current.serialNo ? ` · ${current.serialNo}` : ''}
          </p>
          <p className="mt-1 font-mono text-5xl font-bold leading-none tabular-nums sm:text-6xl">{clock(runningSec)}</p>
          <p className="mt-1.5 text-xs text-white/80">since {format(new Date(current.startedAt), 'HH:mm')}</p>
        </>
      ) : (
        <>
          <p className="text-xs font-semibold uppercase tracking-widest">No timer running</p>
          <p className="mt-1 font-mono text-5xl font-bold leading-none tabular-nums text-slate-300 sm:text-6xl">00:00</p>
          <p className="mt-1.5 text-xs">{started ? 'Tap an activity in Work timer to start' : 'Start the machine first'}</p>
        </>
      )}
    </div>
  )
}
