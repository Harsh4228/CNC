import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownToLine, ArrowUpFromLine, BadgeCheck, ChevronDown, ChevronUp, Cog, Hourglass, MoreHorizontal, RefreshCw,
  Ruler, Scissors, Square, Timer, Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { isQueued, type Queued } from '@/lib/outbox'
import { LIVE_CLIENT_ID } from '@/lib/live'
import { serverNow, useElapsedSec } from '@/lib/serverClock'
import { cn } from '@/lib/utils'
import type { ActivityType } from '@/types'
import type { TaskDetail, TaskPiece, TimerAnswer, WorkTimer } from '@/types/production'
import { useHotkeys } from '@/hooks/useHotkeys'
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
interface Tap { activity: ActivityType | null; label?: string | null; pieceId: string | null; serialNo: string | null; clientAt: string }

interface Props {
  taskId: string
  timeline: TaskDetail['timeline']
  /** IN_PROGRESS or PAUSED (a timer on a paused task resumes it) */
  started: boolean
  /** Exactly one piece selected → per-piece activities are booked on it */
  piece: TaskPiece | null
  canAct: boolean
  /** May stop the running timer — also while the batch is on hold (the server allows it). Defaults to canAct. */
  canStop?: boolean
  /** The task has a machine (setup and first-off are booked on it). Defaults to true. */
  hasMachine?: boolean
  onChanged: () => void
  /** 'strip': one compact row for the job screen (clock + Setup · Load · Cycle · Unload · QC · Tool · Stop) */
  variant?: 'card' | 'strip'
  /** Strip laid out as a grid of buttons (job screen's main section) instead of a row / column */
  grid?: boolean
  /** Strip: idle time counts from here when no timer has run yet (the task's start) */
  idleSince?: string | null
  /** Strip: the timer buttons as set up in Admin → Operator panel (default: Setup, Load, Cycle, Unload, QC, Tool) */
  timers?: WorkTimer[]
  /** Pieces that can go into the machine: Load asks which one (its number is booked with the load, cycle, unload…) */
  loadPieces?: TaskPiece[]
  /** The piece picked for Load becomes the selected piece on the screen */
  onPiecePicked?: (piece: TaskPiece) => void
  /** Planned minutes per activity (from the routing): the running clock turns red once it goes past */
  planned?: Partial<Record<ActivityType, number>>
}

/** Clock for the narrow timer column: m:ss under an hour, "2h 05m" from an hour */
const short = (sec: number) => {
  const s = Math.max(0, Math.floor(sec))
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  const h = Math.floor(s / 3600)
  return `${h}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

/** Tailwind classes of the admin's timer colours (lit button / clock) */
export const TIMER_TONE: Record<WorkTimer['color'], string> = {
  violet: 'bg-violet-600', sky: 'bg-sky-600', emerald: 'bg-emerald-600', teal: 'bg-teal-600', amber: 'bg-amber-600',
  orange: 'bg-orange-600', rose: 'bg-rose-600', slate: 'bg-slate-600', indigo: 'bg-indigo-600', lime: 'bg-lime-600',
}
const ICON_OF: Partial<Record<ActivityType, typeof Wrench>> = {
  SETUP: Wrench, FIRST_PIECE: BadgeCheck, LOADING: ArrowDownToLine, CYCLE: Cog, UNLOADING: ArrowUpFromLine, INSPECTION: Ruler,
  DEBURRING: Scissors, TOOL_CHANGE: RefreshCw, WAITING: Hourglass, OTHER: MoreHorizontal,
}

/** The strip's buttons, in shop-floor order */
const STRIP: { key: ActivityType; label: string; icon: typeof Wrench; perPiece?: boolean }[] = [
  { key: 'SETUP', label: 'Setup', icon: Wrench },
  { key: 'LOADING', label: 'Load', icon: ArrowDownToLine, perPiece: true },
  { key: 'CYCLE', label: 'Cycle', icon: Cog, perPiece: true },
  { key: 'UNLOADING', label: 'Unload', icon: ArrowUpFromLine, perPiece: true },
  { key: 'INSPECTION', label: 'QC', icon: Ruler, perPiece: true },
  { key: 'TOOL_CHANGE', label: 'Tool', icon: RefreshCw },
]

/**
 * One running clock for the task: setup, first-off, loading, cycle … Starting one ends the previous.
 * A tap shows at once (the clock runs from the tap) while the server books it in the background; the server's
 * answer then replaces it. Clocks count on the server's clock (lib/serverClock), like the start times they show.
 */
export function TaskTimers({ taskId, timeline, started, piece, canAct, canStop = canAct, hasMachine = true, onChanged, variant = 'card', grid = false, idleSince, timers, loadPieces, onPiecePicked, planned }: Props) {
  const qc = useQueryClient()
  const current = timeline.current
  const runningSec = useElapsedSec(current?.startedAt)
  // Past the routing's planned time: the clock goes red and says by how much
  const planMin = current ? planned?.[current.activity] ?? null : null
  const overSec = planMin ? runningSec - planMin * 60 : 0
  const over = overSec > 0
  // Idle: since the last timer ended, else since the task started
  const lastEnd = timeline.recent.find((r) => !r.running && r.endedAt)?.endedAt ?? null
  const idleSec = useElapsedSec(current ? null : lastEnd ?? idleSince ?? null)
  const [showLog, setShowLog] = useState(false)
  // Load: "Which piece are you loading?" — the label of the Load button that asked
  const [askLoad, setAskLoad] = useState<string | null>(null)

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
    mutationFn: (t: Tap): Promise<TimerAnswer | Queued> => {
      const tap = { clientAt: t.clientAt, clientId: LIVE_CLIENT_ID }
      return t.activity
        ? shopfloorApi.startTaskActivity(taskId, { ...tap, activity: t.activity, label: t.label ?? null, pieceId: t.pieceId })
        : shopfloorApi.stopTaskActivity(taskId, tap)
    },
    onMutate: async (t) => {
      // First tap of a burst: remember the timeline the server last confirmed (put back if the taps fail)
      if (inFlight.current === 0) confirmed.current = qc.getQueryData<TaskDetail>(['task', taskId])?.timeline ?? null
      inFlight.current += 1
      await qc.cancelQueries({ queryKey: ['task', taskId] })   // a refetch already on the way would bring the old timer back
      setTimeline((tl) => ({
        ...tl,
        current: t.activity ? { id: 'pending', activity: t.activity, label: t.label ?? null, startedAt: t.clientAt, pieceId: t.pieceId, serialNo: t.serialNo } : null,
      }))
    },
    onSuccess: (answer) => {
      // Saved on the tablet (no network): the clock keeps running from the tap; it is sent by itself later
      if (isQueued(answer)) return
      const r = answer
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
  /** A tablet has no hover: a tap on a timer that cannot start yet says why instead of doing nothing */
  const explain = (why: string) => toast({ title: 'Not yet', description: why })
  const tap = (activity: ActivityType | null, onPiece: TaskPiece | null, label?: string | null) => timerMutation.mutate({
    activity, label: label ?? null, pieceId: onPiece?.id ?? null, serialNo: onPiece?.serialNo ?? null, clientAt: new Date(serverNow()).toISOString(),
  })
  /** Load (by kind or an admin timer named "Load…", not "Unload"): always asks which piece goes in */
  const isLoad = (x: { category: string; label: string }) =>
    x.category === 'LOADING' || (/load/i.test(x.label) && !/unload/i.test(x.label))
  /** The kind the picked Load timer books (an admin timer keeps its own kind) */
  const x0 = (label: string | null): ActivityType =>
    (stripButtons.find((b) => b.label === label)?.category as ActivityType | undefined) ?? 'LOADING'
  const booked = Object.entries(timeline.minutesByActivity).filter(([, m]) => (m ?? 0) > 0) as [ActivityType, number][]

  const stripButtons = (timers ?? STRIP.map((x) => ({ label: x.label, category: x.key, perPiece: !!x.perPiece, color: 'slate' as const, active: true })))
    .filter((x) => x.active)
  // Keyboard 1–9: the strip's buttons in order (the lit one again: stop)
  useHotkeys(Object.fromEntries(stripButtons.slice(0, 9).map((x, i) => [String(i + 1), () => {
    const runningNow = !!current && (current.label ? current.label === x.label : current.activity === x.category)
    if (runningNow) { if (canStop) tap(null, null); return }
    if (!canAct) return
    const why = !started ? 'Start the task first' : blockOf(x.category, x.perPiece)
    if (isLoad(x) && loadPieces) { if (started) setAskLoad(x.label); else explain('Start the task first'); return }
    if (why) { explain(why); return }
    tap(x.category, x.perPiece ? piece : null, x.label)
  }])), variant === 'strip', { skipWhenDialog: true })

  if (variant === 'strip') {
    const buttons = stripButtons
    // The running button: same name (admin timers), else same activity (a timer started without a name)
    const isRunning = (x: WorkTimer) => !!current && (current.label ? current.label === x.label : current.activity === x.category)
    const runningBtn = buttons.find(isRunning)
    const tone = over ? 'bg-red-600 animate-pulse' : runningBtn ? TIMER_TONE[runningBtn.color] : current ? TONE[current.activity] : started ? 'bg-slate-500' : 'bg-slate-300'
    return (
      <div style={grid ? { gridTemplateColumns: `minmax(7rem,1.1fr) repeat(${Math.ceil(buttons.length / 2)}, minmax(0,1fr))` } : undefined}
        className={grid ? 'grid flex-1 auto-rows-fr gap-2' : 'flex min-w-0 gap-1.5 lg:h-full lg:min-h-0 lg:flex-col'}>
        <Modal open={!!askLoad} onOpenChange={(o) => { if (!o) setAskLoad(null) }} title="Which piece are you loading?"
          description="Tap the piece number. Load, cycle, unload and checks are then booked on that piece.">
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {(loadPieces ?? []).map((p) => (
              <button key={p.id} type="button"
                onClick={() => { const label = askLoad; setAskLoad(null); onPiecePicked?.(p); tap(x0(label), p, label) }}
                className={cn('flex h-16 flex-col items-center justify-center rounded-lg border-2 text-lg font-black tabular-nums',
                  p.id === piece?.id ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card hover:bg-muted',
                  p.state === 'REWORK' && 'border-amber-400')}>
                {p.pieceNo}
                <span className="text-2xs font-medium text-muted-foreground">{p.state === 'REWORK' ? 'rework' : p.serialNo}</span>
              </button>
            ))}
          </div>
          {!loadPieces?.length && <p className="py-4 text-center text-sm text-muted-foreground">No piece is ready to load — every piece is done, at the vendor or waiting for material.</p>}
        </Modal>
        {/* What is being timed now (idle when nothing is) */}
        <div className={cn('flex shrink-0 flex-col items-center justify-center rounded-lg px-1 py-1.5 text-center text-white', grid ? 'row-span-2 h-full min-h-32' : 'w-24 lg:w-auto', tone)}>
          <span className="w-full truncate text-2xs font-bold uppercase tracking-wider opacity-90">
            {current ? current.label ?? runningBtn?.label ?? ACTIVITY_LABEL[current.activity] : started ? 'Idle' : 'Not started'}
          </span>
          <span className={cn('whitespace-nowrap font-mono font-black leading-tight tabular-nums', grid ? 'text-2xl' : 'text-base')}>
            {current ? short(runningSec) : started ? short(idleSec) : '--:--'}
            {over && <span className="block text-xs font-bold">+{short(overSec)} over (plan {planMin} min)</span>}
            {!over && planMin ? <span className="block text-xs opacity-80">plan {planMin} min</span> : null}
          </span>
        </div>
        {/* One tap per timer; tap another to switch, tap the lit one again to stop (idle) */}
        <div className={grid ? 'contents' : 'flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] lg:min-h-0 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto [&::-webkit-scrollbar]:hidden'}>
          {buttons.map((x) => {
            const running = isRunning(x)
            const block = running ? null : !started ? 'Start the task first' : blockOf(x.category, x.perPiece)
            const Icon = ICON_OF[x.category] ?? Timer
            // Not allowed at all → disabled; allowed but waiting for something (a piece, a machine) → greyed, a tap says why
            const off = running ? !canStop : !canAct
            return (
              <button key={x.label} type="button" disabled={off} aria-disabled={off || !!block} title={block ?? (running ? `Stop ${x.label}` : x.label)}
                onClick={() => (running ? tap(null, null)
                  : isLoad(x) && started && loadPieces ? setAskLoad(x.label)
                  : block ? explain(block) : tap(x.category, x.perPiece ? piece : null, x.label))}
                className={cn('relative flex flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border px-1 py-1.5 text-xs font-semibold leading-tight transition-colors disabled:cursor-not-allowed',
                  grid ? 'min-h-16 min-w-0 text-base' : 'h-14 min-w-[4.25rem] shrink-0 lg:h-auto lg:min-h-[3.5rem] lg:min-w-0 lg:flex-1 lg:basis-0',
                  running ? `${TIMER_TONE[x.color]} border-transparent text-white shadow-md` : 'border-border bg-card text-foreground hover:bg-muted',
                  (off || block) && !running && 'opacity-40')}>
                <Icon className="h-4 w-4 shrink-0" /><span className="w-full truncate text-center">{x.label}</span>
                {/* Keyboard key: a small corner badge, never over the name */}
                {buttons.indexOf(x) < 9 && (
                  <span className="absolute right-1 top-0.5 hidden font-mono text-2xs font-semibold leading-none opacity-50 lg:block" aria-hidden>{buttons.indexOf(x) + 1}</span>
                )}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm sm:p-4">
      <div className="space-y-0.5">
        <p className="flex items-center gap-2 text-base font-bold"><Timer className="h-5 w-5" />Work timer</p>
        <p className="text-sm text-muted-foreground">
          {piece ? <>Time goes to <b className="text-foreground">piece {piece.pieceNo}</b>. Tap what you are doing now.</> : 'Tap what you are doing now. Pick one piece above for loading, cycle and checking.'}
        </p>
      </div>

      <div className={cn('rounded-xl p-4 text-center text-white', over ? 'bg-red-600 animate-pulse' : current ? TONE[current.activity] : 'bg-slate-400')}>
        {current ? (
          <>
            <p className="text-sm uppercase tracking-widest opacity-90">
              {ACTIVITY_LABEL[current.activity]}{current.serialNo ? ` · ${current.serialNo}` : ''}
            </p>
            <p className="font-mono text-4xl font-bold tabular-nums sm:text-6xl">{clock(runningSec)}</p>
          </>
        ) : (
          <>
            <p className="text-sm uppercase tracking-widest opacity-90">No timer running</p>
            <p className="font-mono text-4xl font-bold sm:text-6xl">--:--</p>
          </>
        )}
      </div>

      {!started && <p className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">Start the task to book time.</p>}

      {started && (
        // As many columns as fit the card (it is narrow beside the pieces on a large screen, full width on a phone)
        <div className="grid grid-cols-3 gap-2 min-[480px]:grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))]">
          {ACTIVITIES.map((a) => {
            const running = current?.activity === a.key && (!a.perPiece || !piece || current?.pieceId === piece.id)
            const block = blockOf(a.key, !!a.perPiece)
            const Icon = a.icon
            return (
              <button
                key={a.key}
                type="button"
                // Off (greyed, with the reason on hover) until the rule is met; the server checks the same rule
                disabled={!canAct || running}
                aria-disabled={!canAct || running || !!block}
                title={block ?? undefined}
                onClick={() => (block ? explain(block) : tap(a.key, a.perPiece ? piece : null))}
                className={cn(
                  'flex min-h-[3.5rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 py-1.5 text-center text-xs font-semibold leading-tight sm:min-h-[4.5rem] sm:gap-1 sm:text-sm transition-colors disabled:cursor-not-allowed',
                  running ? `${TONE[a.key]} border-transparent text-white` : 'border-border bg-card text-foreground hover:border-border/80',
                  (!canAct || block) && 'opacity-40',
                )}
              >
                <Icon className="h-6 w-6 shrink-0" /><span className="break-words">{ACTIVITY_LABEL[a.key]}</span>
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
              <Button variant="ghost" size="sm" className="ml-auto h-12 min-w-[3rem]" onClick={() => setShowLog((v) => !v)}>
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
