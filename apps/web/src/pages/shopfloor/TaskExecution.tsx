import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { onlineManager, useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, AlertOctagon, ArrowLeft, ArrowRightLeft, Calendar, Check, CheckCircle2, Coffee, Cpu, Hash, Info, Layers, Lock, OctagonX, Pause, Play, RotateCcw,
  Package, ShieldCheck, Truck, UserCheck, Wrench, X, Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { serverNow } from '@/lib/serverClock'
import { LIVE_CLIENT_ID, useLiveEvents } from '@/lib/live'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import { useOperatorHeaderSlot } from '@/layouts/operatorHeader'
import type { DowntimeReason, MyQueue, PieceResult, PieceResultResponse, TaskDetail, TaskPiece } from '@/types/production'
import { PiecePicker } from '@/components/shopfloor/task/PiecePicker'
import { CurrentPiecePanel } from '@/components/shopfloor/task/CurrentPiecePanel'
import { TaskTimers, TimerClock } from '@/components/shopfloor/task/TaskTimers'
import { TaskProgress } from '@/components/shopfloor/task/TaskProgress'
import { FirstOffBanner } from '@/components/shopfloor/task/FirstOffBanner'
import { TrialBanner } from '@/components/shopfloor/task/TrialBanner'
import { RejectReasonDialog } from '@/components/shopfloor/task/RejectReasonDialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { PauseTaskDialog } from '@/components/shopfloor/task/PauseTaskDialog'
import { BreakDialog } from '@/components/shopfloor/task/BreakDialog'
import { HandoverDialog } from '@/components/shopfloor/task/HandoverDialog'
import { UrgentStopDialog } from '@/components/shopfloor/task/UrgentStopDialog'
import { MachineControls, MachineStatePill } from '@/components/shopfloor/task/MachineControls'
import { PreemptDialog } from '@/components/shopfloor/task/PreemptDialog'
import { FinishTaskDialog } from '@/components/shopfloor/task/FinishTaskDialog'
import { JobFacts, JobInfoPanel, type JobFact } from '@/components/shopfloor/task/JobInfoPanel'
import { FirstOffBadge, PriorityBadge, TaskStatusBadge } from '@/components/shopfloor/task/TaskBadges'
import {
  SELECTABLE, STARTABLE, TASK_LIVE_EVENTS, compactNos, errMsg, timerMutationKey, timerScope, type TaskLivePayload,
} from '@/components/shopfloor/task/taskUi'

/** OK above this many pieces asks for a confirmation */
const CONFIRM_OK_OVER = 20
const WO_BLOCKED: Record<string, string> = {
  PLANNED: 'is not released yet', ON_HOLD: 'is on hold', CANCELLED: 'is cancelled', CLOSED: 'is closed', COMPLETED: 'is completed',
}

/**
 * The operator's task screen (/shopfloor/task/:id): one set of pieces of one lot at one operation on one machine.
 * Start / pause / resume / finish the task, pick the pieces (ready from the previous operation), record them in bulk
 * (start, OK, reject, rework), first-off request, and the activity timers.
 */
export default function TaskExecution() {
  const { id } = useParams<{ id: string }>()
  // A fresh screen per task: going from one task to another (only :id changes) must not carry over the selection,
  // the last result line or an open dialog
  return <TaskScreen key={id} id={id} />
}

function TaskScreen({ id }: { id: string | undefined }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const { can } = usePermissions()

  // A timer tap on the way: no refetch meanwhile — it could bring back the timer from before the tap
  const timerBusy = useIsMutating({ mutationKey: timerMutationKey(id ?? '') }) > 0
  // A piece action on the way (shown on screen at once): no reload meanwhile either — it would flash the old state
  const pieceKey = ['task-piece-action', id ?? '']
  const pieceBusy = useIsMutating({ mutationKey: pieceKey }) > 0
  const actionBusy = timerBusy || pieceBusy
  const { data, isLoading, isError, error } = useQuery<TaskDetail>({
    queryKey: ['task', id],
    queryFn: () => shopfloorApi.getTask(id!),
    enabled: !!id,
    // Waiting for QC: look often so the operator sees the approval at once
    refetchInterval: (q) => (actionBusy ? false : q.state.data?.firstOff.status === 'REQUESTED' ? 3000 : 8000),
  })

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['task', id] })
    void qc.invalidateQueries({ queryKey: ['my-queue'] })
    void qc.invalidateQueries({ queryKey: ['my-summary'] })
  }

  /** Show an action on screen at once; the server's answer (refresh) then confirms it, or onError puts it back. */
  const patchTask = async (fn: (d: TaskDetail) => TaskDetail) => {
    await qc.cancelQueries({ queryKey: ['task', id] })
    const prev = qc.getQueryData<TaskDetail>(['task', id])
    if (prev) qc.setQueryData<TaskDetail>(['task', id], fn(prev))
    return { prev }
  }
  const rollback = (ctx?: { prev?: TaskDetail }) => { if (ctx?.prev) qc.setQueryData(['task', id], ctx.prev) }

  // Live: this task changed (another tablet, the planner, QC) or its work order moved (pieces became ready here).
  // Not the echo of this tab's own timer tap (the tap's answer already has the timeline), nor while a tap is on the way.
  useLiveEvents(TASK_LIVE_EVENTS, (_e, d) => {
    const p = d as TaskLivePayload
    if (p.clientId === LIVE_CLIENT_ID || actionBusy) return
    if (p.taskId === id || (data && p.woId === data.task.woId)) void qc.invalidateQueries({ queryKey: ['task', id] })
  })

  // Browser offline: a press waits (paused) and is sent when the connection is back — say so instead of a silent
  // "Saving…". (A mutation queued behind a timer tap is also "paused", hence the online check.)
  const pausedCount = useMutationState({ filters: { predicate: (m) => m.state.isPaused }, select: (m) => m.mutationId }).length
  const waitingForConnection = pausedCount > 0 && !onlineManager.isOnline()

  // ── Selection ──
  const [selected, setSelected] = useState<string[]>([])
  const pieces = data?.pieces ?? []
  const pieceById = useMemo(() => new Map(pieces.map((p) => [p.id, p])), [pieces])
  // Pieces finished / moved elsewhere drop out of the selection
  useEffect(() => {
    setSelected((s) => {
      const keep = s.filter((pid) => { const p = pieceById.get(pid); return !!p && SELECTABLE.includes(p.state) && !p.lockedReason })
      return keep.length === s.length ? s : keep
    })
  }, [pieceById])
  const selPieces = selected.map((pid) => pieceById.get(pid)).filter((p): p is TaskPiece => !!p && SELECTABLE.includes(p.state) && !p.lockedReason)
  const singlePiece = selPieces.length === 1 ? selPieces[0] : null
  const [lastResult, setLastResult] = useState<string | null>(null)
  useEffect(() => { if (selected.length) setLastResult(null) }, [selected.length])

  // ── Dialogs ──
  const [machineOpen, setMachineOpen] = useState(false)
  const [pauseOpen, setPauseOpen] = useState(false)
  const [pauseReason, setPauseReason] = useState<DowntimeReason | ''>('')
  const [finishOpen, setFinishOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [confirmOk, setConfirmOk] = useState(false)
  const [breakOpen, setBreakOpen] = useState(false)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [urgentOpen, setUrgentOpen] = useState(false)
  const [preemptOpen, setPreemptOpen] = useState(false)
  const [factsOpen, setFactsOpen] = useState(false)
  const headerSlot = useOperatorHeaderSlot()

  // The operator's open break (one at a time): shown as a bar, and the task buttons wait until it is ended
  const breakQuery = useQuery({ queryKey: ['my-break'], queryFn: () => shopfloorApi.getCurrentBreak(), refetchInterval: 30_000 })
  const onBreak = breakQuery.data ?? null
  const endBreakMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationKey: pieceKey,
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['my-break'] })
      const prevBreak = qc.getQueryData(['my-break'])
      qc.setQueryData(['my-break'], null)
      return { prevBreak }
    },
    mutationFn: () => shopfloorApi.endBreak(),
    onSuccess: (r: { taskResumed?: boolean }) => {
      toast({ title: 'Break ended', description: r?.taskResumed ? 'The task is running again.' : undefined })
      void breakQuery.refetch(); refresh()
    },
    onError: (e, _v, ctx) => { qc.setQueryData(['my-break'], ctx?.prevBreak ?? null); toast({ title: 'Cannot end the break', description: errMsg(e), variant: 'destructive' }); void breakQuery.refetch() },
  })

  // ── Task actions ──
  // Start / pause / resume show at once (status, buttons, clock); timer taps queue behind them
  const startMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationKey: pieceKey,
    onMutate: () => { setMachineOpen(false); return patchTask((d) => ({ ...d, task: { ...d.task, status: 'IN_PROGRESS' } })) },
    mutationFn: (machineId?: string) => shopfloorApi.startTask(id!, machineId ? { machineId } : {}),
    onSuccess: (r: { firstOffStatus?: string }) => {
      toast({ title: 'Task started', description: r?.firstOffStatus === 'REUSED' ? 'Same setup as the last task on this machine — no new first-off needed.' : undefined })
      refresh()
    },
    // The answer may have been lost after the server applied it — reload so the screen shows the truth at once
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot start the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const takeOverMutation = useMutation({
    mutationFn: () => shopfloorApi.takeTask(id!, { machineId: data?.task.machine?.id ?? null }),
    onSuccess: () => { toast({ title: 'Task taken over', description: 'It is yours now — resume it to carry on.' }); refresh() },
    onError: (e) => { toast({ title: 'Cannot take over the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const pauseMutation = useMutation({
    // In the timer taps' queue: a timer tap sent before the pause cannot land after it (and resume the task)
    scope: timerScope(id ?? ''),
    mutationKey: pieceKey,
    // The running timer stops with the pause
    onMutate: () => {
      setPauseOpen(false)
      return patchTask((d) => ({ ...d, task: { ...d.task, status: 'PAUSED' }, timeline: { ...d.timeline, current: null } }))
    },
    mutationFn: (v: { reason: DowntimeReason; notes: string }) => shopfloorApi.pauseTask(id!, { reason: v.reason, notes: v.notes || undefined }),
    onSuccess: (r: { maintenanceTicketId?: string | null }, v) => {
      toast({ title: 'Task paused', description: v.reason === 'BREAKDOWN' || r?.maintenanceTicketId ? 'Maintenance ticket raised — the maintenance team is notified.' : undefined })
      refresh()
    },
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot pause the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const resumeMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationKey: pieceKey,
    onMutate: () => patchTask((d) => ({ ...d, task: { ...d.task, status: 'IN_PROGRESS' } })),
    mutationFn: () => shopfloorApi.resumeTask(id!),
    onSuccess: () => { toast({ title: 'Task resumed' }); refresh() },
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot resume the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })

  // ── Piece actions ──
  const startPiecesMutation = useMutation({
    mutationKey: pieceKey,
    onMutate: (ids: string[]) => patchTask((d) => withPieceStates(d, ids, 'IN_PROCESS', (p) => STARTABLE.includes(p.state))),
    mutationFn: (ids: string[]) => shopfloorApi.startTaskPieces(id!, ids) as Promise<{ started: number; skipped: number }>,
    onSuccess: (r) => {
      const text = `${r.started} piece${r.started === 1 ? '' : 's'} started${r.skipped ? ` · ${r.skipped} already in process (skipped)` : ''}`
      toast({ title: text })
      setLastResult(text)
      refresh()
    },
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot start the pieces', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const resultMutation = useMutation({
    mutationKey: pieceKey,
    mutationFn: (v: { ids: string[]; result: PieceResult; reason?: string }) =>
      shopfloorApi.completeTaskPieces(id!, { pieceIds: v.ids, result: v.result, reason: v.reason ?? null }),
    // The pieces turn green / red / amber at once, the running per-piece timer ends with them
    onMutate: (v) => {
      setRejectOpen(false)
      setConfirmOk(false)
      setSelected([])
      return patchTask((d) => {
        const n = withPieceStates(d, v.ids, v.result, (p) => p.state !== v.result)
        const cur = n.timeline.current
        return cur?.pieceId && v.ids.includes(cur.pieceId) ? { ...n, timeline: { ...n.timeline, current: null } } : n
      })
    },
    onSuccess: (r: PieceResultResponse) => {
      const verb = r.result === 'OK' ? 'OK' : r.result === 'REJECTED' ? 'rejected' : 'sent to rework'
      const parts = [
        r.skipped ? `${r.skipped} already recorded — skipped` : null,
        r.ncrNo ? `NCR ${r.ncrNo} raised` : null,
        r.woStatus === 'COMPLETED' ? 'Work order complete' : null,
      ].filter(Boolean)
      const title = `${r.changed} piece${r.changed === 1 ? '' : 's'} ${verb}`
      toast({ title, description: parts.join(' · ') || undefined })
      setLastResult([title, ...parts].join(' · '))
      refresh()
    },
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot record the pieces', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const sendTrialMutation = useMutation({
    mutationFn: () => shopfloorApi.sendTrial(id!),
    onSuccess: (r) => {
      toast({ title: 'Sent for setting approval', description: `Report ${r.approvalNo}. The other pieces stay locked until it is approved.` })
      refresh()
    },
    onError: (e) => { toast({ title: 'Cannot send the first pieces', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const firstOffMutation = useMutation({
    mutationFn: (pieceId: string) => shopfloorApi.requestFirstOff(id!, pieceId),
    onSuccess: () => { toast({ title: 'First-off requested', description: 'QC is notified. OK unlocks when they approve.' }); setSelected([]); refresh() },
    onError: (e) => toast({ title: 'Cannot request the first-off', description: errMsg(e), variant: 'destructive' }),
  })

  // ── One-piece flow: tap a piece → start it (with or without setup); another piece before OK / reject → confirm ──
  const [startAsk, setStartAsk] = useState<TaskPiece | null>(null)
  const [switchAsk, setSwitchAsk] = useState<TaskPiece | null>(null)
  const pieceStartMutation = useMutation({
    // In the timer taps' queue, like the timer buttons
    scope: timerScope(id ?? ''),
    mutationKey: pieceKey,
    mutationFn: async (v: { piece: TaskPiece; withSetup: boolean }) => {
      const t = qc.getQueryData<TaskDetail>(['task', id])?.task
      // Machine not started yet: start it first (a paused task resumes with the timer tap)
      if (t && (t.status === 'OPEN' || t.status === 'ASSIGNED')) await shopfloorApi.startTask(id!, {})
      const tap = { clientAt: new Date(serverNow()).toISOString(), clientId: LIVE_CLIENT_ID }
      if (v.withSetup) {
        // Setup is booked on the machine, not the piece (the tap also resumes a paused task). The piece stays
        // ready and selected — it goes in process when the operator taps Cycle after the setup.
        return shopfloorApi.startTaskActivity(id!, { ...tap, activity: 'SETUP', pieceId: null })
      }
      // The cycle timer on a ready piece puts it in process
      return shopfloorApi.startTaskActivity(id!, { ...tap, activity: 'CYCLE', pieceId: v.piece.id })
    },
    // The clock starts and (cycle) the piece turns blue at once
    onMutate: (v) => {
      setSelected([v.piece.id]); setStartAsk(null); setSwitchAsk(null)
      return patchTask((d) => {
        const n = v.withSetup ? d : withPieceStates(d, [v.piece.id], 'IN_PROCESS', (p) => STARTABLE.includes(p.state))
        return {
          ...n,
          task: { ...n.task, status: 'IN_PROGRESS' },
          timeline: {
            ...n.timeline,
            current: {
              id: 'pending', activity: v.withSetup ? 'SETUP' : 'CYCLE', startedAt: new Date(serverNow()).toISOString(),
              pieceId: v.withSetup ? null : v.piece.id, serialNo: v.withSetup ? null : v.piece.serialNo,
            },
          },
        }
      })
    },
    onSuccess: (_r, v) => {
      toast(v.withSetup
        ? { title: 'Setup started', description: `Setup timer running on the machine. Piece ${v.piece.pieceNo} waits — tap Cycle when the setup is done to start it.` }
        : { title: `Piece ${v.piece.pieceNo} started`, description: 'Cycle timer running.' })
      refresh()
    },
    onError: (e, _v, ctx) => { rollback(ctx); toast({ title: 'Cannot start the piece', description: errMsg(e), variant: 'destructive' }); refresh() },
  })

  if (isLoading) return <div className="flex h-[60vh] items-center justify-center"><MachineLoader label="Loading task..." /></div>
  const notFound = isError && (error as { response?: { status?: number } })?.response?.status === 404
  // Full error page only with nothing to show (or the task is gone). A failed background reload keeps the screen
  // (and any open dialog) and shows the strip below instead.
  if (!data || notFound) {
    return (
      <div className="space-y-4 p-6 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-red-500" />
        <p className="text-lg font-semibold">{notFound ? 'Task not found' : 'Could not load the task'}</p>
        <p className="text-sm text-muted-foreground">{errMsg(error)}</p>
        <Button size="lg" className="h-12" onClick={() => navigate('/shopfloor')}><ArrowLeft className="mr-2 h-5 w-5" />Back to my work</Button>
      </div>
    )
  }

  const { task, counts, firstOff, operation } = data
  const myEmployeeId = user?.employeeId ?? null
  const supervisor = can('production.edit')
  const assignedToOther = !!task.operator && task.operator.id !== myEmployeeId
  const mayAct = !!myEmployeeId && (!assignedToOther || supervisor)
  const closed = task.status === 'DONE' || task.status === 'CANCELLED'
  const woBlock = WO_BLOCKED[task.woStatus]
  const canAct = mayAct && !closed && !woBlock && !task.isExternal
  const running = task.status === 'IN_PROGRESS'
  const started = running || task.status === 'PAUSED'
  const myQueue = qc.getQueryData<MyQueue>(['my-queue'])
  const myMachineIds = (myQueue?.machines ?? []).map((g) => g.machine?.id).filter((x): x is string => !!x)

  const startable = selPieces.filter((p) => STARTABLE.includes(p.state))
  const selNos = selPieces.map((p) => p.pieceNo)
  const anyBusy = startPiecesMutation.isPending || resultMutation.isPending || firstOffMutation.isPending
  const recordBlock = !canAct ? null : !started ? 'Start the task first' : null
  const okLocked = !firstOff.cleared
  // Proper order on the machine: setup → machine the piece (cycle) → record it. The server checks the same.
  const setupRunning = data.timeline.current?.activity === 'SETUP'
  const notMachined = selPieces.filter((p) => STARTABLE.includes(p.state))
  const orderLock = !started || !selPieces.length ? null
    : setupRunning
      ? `Setup is running — no piece is OK during setup. When the setup is done, tap Cycle on the Work timer to machine ${selPieces.length === 1 ? `piece ${selPieces[0].pieceNo}` : 'the piece'}, then record it.`
    : notMachined.length
      ? (selPieces.length === 1
        ? `Piece ${notMachined[0].pieceNo} is not machined yet — tap Cycle on the Work timer to machine it, then record OK.`
        : `${notMachined.length} of the selected pieces are not started — press Start, machine them, then record OK.`)
    : null

  const remaining = counts.ready + counts.waiting + counts.inProcess + counts.rework + counts.atVendor

  const recordOk = () => {
    if (!selPieces.length) return
    if (selPieces.length > CONFIRM_OK_OVER) setConfirmOk(true)
    else resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'OK' })
  }

  /** The piece in hand: the selected one, else the one the timer runs on — while it has no result yet */
  const inHand = [singlePiece, pieces.find((p) => p.id === data.timeline.current?.pieceId)]
    .find((p): p is TaskPiece => !!p && p.state === 'IN_PROCESS') ?? null
  const onPieceTap = (p: TaskPiece) => {
    if (selected.length === 1 && selected[0] === p.id) return
    if (inHand && inHand.id !== p.id) { setSwitchAsk(p); return }
    if (p.state === 'IN_PROCESS') { setSelected([p.id]); return }
    setStartAsk(p)
  }
  /** Change to another piece: an in-process one is just picked up, a ready one starts on the cycle timer */
  const switchTo = (p: TaskPiece) => {
    if (p.state === 'IN_PROCESS') { setSelected([p.id]); setSwitchAsk(null) }
    else pieceStartMutation.mutate({ piece: p, withSetup: false })
  }

  // Last reload failed but the last data is still on screen
  const staleStrip = isError && (
    <div className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900 sm:px-4">
      <AlertCircle className="h-4 w-4 shrink-0" />Connection problem — showing the last data, retrying…
    </div>
  )

  // ── Header: back · which job · ⓘ — shown in the layout's top header (falls back to a card above the page) ──
  const machineText = task.machine ? task.machine.code ?? task.machine.name ?? '' : task.isExternal ? 'Outsourced' : 'No machine yet'
  const jobTitle = (
    <div className="flex min-w-0 items-center gap-1.5">
      <Button variant="ghost" className="h-10 w-10 shrink-0 px-0" onClick={() => navigate('/shopfloor')} aria-label="Back to my work">
        <ArrowLeft className="h-5 w-5" />
      </Button>
      <div className="min-w-0 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate text-base font-bold leading-tight">{task.itemName ?? data.item.name}</p>
          <TaskStatusBadge status={task.status} />
          <PriorityBadge priority={task.priority} />
        </div>
        <p className="flex min-w-0 items-center gap-1.5 text-sm text-slate-600">
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">OP {task.sequence}</span>
          <span className="truncate">{task.operationName ?? ''}{machineText && <> · <span className="font-mono">{machineText}</span></>}</span>
        </p>
      </div>
      <button type="button" onClick={() => setFactsOpen(true)} aria-label="Job details" title="Job details"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:text-slate-700">
        <Info className="h-6 w-6" />
      </button>
    </div>
  )
  const header = headerSlot
    ? createPortal(jobTitle, headerSlot)
    : <div className="px-3 pt-3 sm:px-4 sm:pt-4"><div className="w-fit max-w-full rounded-lg border border-slate-200 bg-white py-2 pl-1 pr-2 shadow-sm">{jobTitle}</div></div>

  // ── Job details (popup from the ⓘ in the header) — the process facts are added by JobFacts ──
  const overdue = !!task.dueDate && new Date(task.dueDate) < new Date()
  const jobFacts: JobFact[] = [
    { icon: Hash, label: 'Work order', value: <span className="font-mono">{task.woNo}</span> },
    { icon: Package, label: 'Item code', value: <span className="font-mono">{task.itemCode ?? data.item.code}</span> },
    ...(task.lotNo ? [{ icon: Layers, label: 'Lot', value: <span className="font-mono">{task.lotNo}</span> }] : []),
    ...(task.dueDate ? [{ icon: Calendar, label: overdue ? 'Due · late' : 'Due', value: format(new Date(task.dueDate), 'dd MMM yyyy'), alert: overdue }] : []),
    { icon: Cpu, label: 'Machine', value: task.machine ? `${task.machine.code ?? ''} ${task.machine.name ?? ''}`.trim() : machineText },
    ...(task.operator?.name ? [{ icon: UserCheck, label: 'Operator', value: task.operator.name }] : []),
    { icon: ShieldCheck, label: 'First-off', value: <FirstOffBadge status={firstOff.status} showNotRequired /> },
  ]
  const jobSummary = (
    <div className="rounded-xl bg-slate-50 p-4">
      <p className="text-lg font-bold leading-snug text-slate-900">{task.itemName ?? data.item.name}</p>
      <p className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-slate-600">
        <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">OP {task.sequence}</span>
        <span className="truncate">{task.operationName ?? ''}</span>
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <TaskStatusBadge status={task.status} />
        <PriorityBadge priority={task.priority} />
        {overdue && <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">Late</span>}
      </div>
    </div>
  )

  // ── Machine buttons + every other action as its own button, and one line saying what to do now ──
  const machineState = task.status === 'IN_PROGRESS' ? 'RUNNING' : task.status === 'PAUSED' ? 'PAUSED' : 'NOT_STARTED'
  const { primary, more } = controls()
  const hint = closed || task.isExternal ? null
    : task.status === 'OPEN' || task.status === 'ASSIGNED' ? 'Press START MACHINE to begin this job.'
    : task.status === 'PAUSED' ? (onBreak ? 'You are on a break. End the break to carry on.' : 'The machine is paused. Press RESUME MACHINE to carry on.')
    : 'The machine is running. Select a piece below, start its timer, and press OK when the piece is done.'
  // Every action is its own button — press it, the popup asks the reason / details, confirm, done. No hidden menu.
  const actionCard = !closed && !task.isExternal && (primary || more.length > 0) && (
    <section aria-label="Job controls" className="overflow-hidden rounded-xl border bg-white shadow-sm">
      {/* Which machine, its state, and what to do now */}
      <header className="flex items-center gap-3 border-b bg-slate-50/70 px-3 py-2">
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Machine</span>
          <span className="font-mono text-sm font-bold">{task.machine?.code ?? task.machine?.name ?? '—'}</span>
          <MachineStatePill state={machineState} />
        </div>
        {hint && <p className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground" title={hint}>{hint}</p>}
      </header>
      <div className="space-y-2 p-3">
        {primary}
        {more.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {more.map((a) => {
              const Icon = a.icon
              return (
                <button key={a.key} type="button" disabled={a.disabled} onClick={a.onClick} title={a.hint}
                  className={cn('flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-xl border-2 px-2 text-sm font-bold transition-colors disabled:opacity-40',
                    a.tone === 'red' ? 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                      : a.tone === 'sky' ? 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100'
                      : a.tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50')}>
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="truncate">{a.label}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )

  // ── Outsourced: not worked on the tablet ──
  if (task.isExternal) {
    return (
      <div className="min-h-screen bg-slate-50">
        {header}
        {staleStrip}
        <div className="space-y-4 p-4">
          <div className="flex items-start gap-3 rounded-xl border-2 border-violet-300 bg-violet-50 p-5 text-violet-950">
            <Truck className="h-8 w-8 shrink-0 text-violet-600" />
            <div>
              <p className="text-xl font-bold">Outsourced to {task.vendor?.name ?? 'a vendor'} — handled by the planner</p>
              <p className="mt-1 text-sm">
                Nothing to do on the machine for this step.
                {task.challanNo ? ` Challan ${task.challanNo}.` : ''}
                {task.sentAt ? ` Sent ${format(new Date(task.sentAt), 'dd MMM')}${task.sentQty ? ` (${task.sentQty} pcs)` : ''}.` : ''}
                {task.expectedReturn ? ` Expected back ${format(new Date(task.expectedReturn), 'dd MMM')}.` : ''}
              </p>
            </div>
          </div>
          {progressCard()}
        </div>
      </div>
    )
  }

  // On a break: the whole task screen waits; the operator ends the break to carry on
  const breakStrip = onBreak && (
    <div className="space-y-2 border-b border-sky-300 bg-sky-50 px-3 py-3 text-sky-900 sm:flex sm:items-center sm:justify-between sm:space-y-0 sm:px-4">
      <div>
        <p className="flex items-center gap-2 text-lg font-bold"><Coffee className="h-6 w-6" />You are on a {onBreak.breakType.toLowerCase()} break</p>
        <p className="text-sm">Since {format(new Date(onBreak.startedAt), 'HH:mm')} · machine {onBreak.machineRunning ? 'keeps running' : 'is stopped'}</p>
      </div>
      <Button className="h-14 w-full bg-sky-600 px-6 text-lg font-bold text-white hover:bg-sky-700 sm:w-auto" disabled={endBreakMutation.isPending} onClick={() => endBreakMutation.mutate()}>
        {endBreakMutation.isPending ? 'Ending…' : 'End break — I am back'}
      </Button>
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-50">
      {header}
      {staleStrip}
      {breakStrip}

      <div className="space-y-4 p-3 sm:p-4">
        {/* Why the operator cannot act */}
        {!myEmployeeId && (
          <Notice tone="amber">Your user account is not linked to an employee record — ask the admin to link it before working on tasks.</Notice>
        )}
        {woBlock && <Notice tone="red">Work order {task.woNo} {woBlock} — pieces cannot be recorded{task.woStatus === 'ON_HOLD' ? ' until the planner resumes it' : ''}.</Notice>}
        {closed && <Notice tone="slate">This task is {task.status === 'DONE' ? 'finished' : 'cancelled'}{task.completedAt ? ` (${format(new Date(task.completedAt), 'dd MMM HH:mm')})` : ''}.</Notice>}
        {assignedToOther && !supervisor && !closed && (
          <Notice tone="amber">
            This task is assigned to <b>{task.operator?.name ?? 'another operator'}</b>.
            {task.status === 'PAUSED' ? ' It is paused — you can take it over (shift handover).' : ' Ask the planner to give it to you.'}
          </Notice>
        )}

        {/* Top row: job controls (left half) · piece progress + running timer (right half) */}
        <div className="grid gap-4 lg:grid-cols-2">
          {actionCard}
          <div className={cn('grid gap-3 min-[1400px]:grid-cols-2', !actionCard && 'lg:col-span-2')}>
            {progressCard()}
            <TimerClock current={data.timeline.current} started={started} />
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Left: first-off + pieces */}
          <div className="flex min-w-0 flex-col gap-4">
            {data.trial && data.trial.status !== 'NOT_REQUIRED' ? (
              <TrialBanner trial={data.trial} running={running} canAct={canAct} pending={sendTrialMutation.isPending} onSend={() => sendTrialMutation.mutate()} />
            ) : (
              <FirstOffBanner
                firstOff={firstOff}
                taskStatus={task.status}
                selected={selPieces}
                canAct={canAct}
                pending={firstOffMutation.isPending}
                onRequest={(pieceId) => firstOffMutation.mutate(pieceId)}
              />
            )}

            <div className="flex-1 rounded-xl border bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-lg font-bold">Pieces</p>
                <p className="text-sm text-muted-foreground">Tap a piece to start it · long-press for the serial number</p>
              </div>
              {!closed && (
                <div className="mb-3">
                  <CurrentPiecePanel
                    pieces={selPieces}
                    timer={data.timeline.current}
                    canRecord={canAct && started}
                    okLocked={okLocked}
                    orderLock={canAct ? orderLock : null}
                    busy={anyBusy || pieceStartMutation.isPending}
                    lastResult={lastResult}
                    note={waitingForConnection ? 'Waiting for connection — will send when back'
                      : canAct && (recordBlock || orderLock || (okLocked && selPieces.length > 0))
                        ? recordBlock ?? orderLock ?? (firstOff.status === 'REQUESTED' ? 'OK is locked — waiting for QC to approve the first-off.' : 'OK is locked — request the first-off first.')
                        : null}
                    onStartMany={selPieces.length > 1 && startable.length > 0 && running ? () => startPiecesMutation.mutate(startable.map((p) => p.id)) : undefined}
                    onOk={recordOk}
                    onReject={() => setRejectOpen(true)}
                    onRework={() => resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'REWORK' })}
                  />
                </div>
              )}
              {pieces.length ? (
                <PiecePicker
                  pieces={pieces}
                  selected={selected}
                  onChange={setSelected}
                  onTap={canAct ? onPieceTap : undefined}
                  firstOffPieceId={firstOff.piece?.id ?? null}
                  runningPieceId={data.timeline.current?.pieceId ?? null}
                />
              ) : (
                <p className="py-6 text-center text-muted-foreground">No pieces in this task.</p>
              )}
            </div>
          </div>

          {/* Right: counts, timers, job info */}
          <div className="flex min-w-0 flex-col gap-4">
            <TaskTimers
              taskId={task.id}
              timeline={data.timeline}
              started={started}
              piece={singlePiece}
              canAct={canAct}
              canStop={mayAct && !closed && !task.isExternal}
              hasMachine={!!task.machine}
              onChanged={refresh}
              showClock={false}
              className="flex-1"
            />
            <JobInfoPanel operation={operation} drawingNo={data.item.drawingNo} />
          </div>
        </div>
      </div>

      {/* ── Dialogs ── */}
      <Modal open={!!startAsk} onOpenChange={(o) => { if (!o) setStartAsk(null) }} size="md"
        title={startAsk ? `Start piece ${startAsk.pieceNo}` : 'Start piece'} description="Does the machine need a setup before this piece?">
        <div className="grid gap-3 sm:grid-cols-2">
          <button type="button" disabled={pieceStartMutation.isPending}
            onClick={() => startAsk && pieceStartMutation.mutate({ piece: startAsk, withSetup: true })}
            className="flex flex-col items-start gap-1 rounded-xl border-2 border-violet-300 bg-violet-50 p-4 text-left transition-colors hover:border-violet-500 disabled:opacity-50">
            <span className="flex items-center gap-2 text-lg font-bold text-violet-900"><Wrench className="h-5 w-5" />Start with setup</span>
            <span className="text-sm text-violet-800">Only the setup timer starts (on the machine). The piece waits — tap <b>Cycle</b> when the setup is done to start it.</span>
          </button>
          <button type="button" disabled={pieceStartMutation.isPending}
            onClick={() => startAsk && pieceStartMutation.mutate({ piece: startAsk, withSetup: false })}
            className="flex flex-col items-start gap-1 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 text-left transition-colors hover:border-emerald-500 disabled:opacity-50">
            <span className="flex items-center gap-2 text-lg font-bold text-emerald-900"><Play className="h-5 w-5" />Start without setup</span>
            <span className="text-sm text-emerald-800">Setup is already done — the cycle timer starts now.</span>
          </button>
        </div>
      </Modal>
      <Modal open={!!switchAsk} onOpenChange={(o) => { if (!o) setSwitchAsk(null) }} size="sm"
        title={switchAsk ? `Change to piece ${switchAsk.pieceNo}?` : 'Change piece?'}
        footer={<>
          <Button variant="outline" className="h-12 px-6" onClick={() => setSwitchAsk(null)} disabled={pieceStartMutation.isPending}>No, stay</Button>
          <Button className="h-12 px-6 text-base" disabled={pieceStartMutation.isPending} onClick={() => switchAsk && switchTo(switchAsk)}>
            {pieceStartMutation.isPending ? 'Changing…' : 'Yes, change'}
          </Button>
        </>}>
        <p className="text-base">
          Piece <b>{inHand?.pieceNo}</b> has no result yet (OK / Reject). It stays <b>in process</b>
          {switchAsk?.state === 'IN_PROCESS' ? '.' : <> and piece <b>{switchAsk?.pieceNo}</b> starts now.</>}
        </p>
      </Modal>
      <MachinePickerDialog
        open={machineOpen}
        onOpenChange={setMachineOpen}
        machineType={task.machineType}
        preferredIds={myMachineIds}
        title={`Start ${task.taskNo} on which machine?`}
        confirmLabel="Start task"
        pending={startMutation.isPending}
        onPick={(machineId) => startMutation.mutate(machineId)}
      />
      <PauseTaskDialog
        open={pauseOpen}
        onOpenChange={setPauseOpen}
        initialReason={pauseReason}
        pending={pauseMutation.isPending}
        onConfirm={(reason, notes) => pauseMutation.mutate({ reason, notes })}
      />
      {/* Job and process details — popup from the ⓘ in the header */}
      <Modal open={factsOpen} onOpenChange={setFactsOpen} size="lg" title="Job details">
        <JobFacts summary={jobSummary} job={jobFacts} operation={operation} drawingNo={data.item.drawingNo} />
      </Modal>

      <BreakDialog open={breakOpen} onOpenChange={setBreakOpen} runningTaskId={running ? task.id : null}
        onStarted={() => { void breakQuery.refetch(); refresh() }} />
      {task.machine && (
        <HandoverDialog open={handoverOpen} onOpenChange={setHandoverOpen} taskId={task.id} machineId={task.machine.id}
          currentOperator={task.operator} onDone={refresh} />
      )}
      <UrgentStopDialog open={urgentOpen} onOpenChange={setUrgentOpen} taskId={task.id} onDone={refresh} />
      {task.machine && (
        <PreemptDialog open={preemptOpen} onOpenChange={setPreemptOpen} runningTaskId={task.id} machineId={task.machine.id}
          machineType={task.machineType} onDone={refresh} />
      )}
      <FinishTaskDialog
        open={finishOpen}
        onOpenChange={setFinishOpen}
        taskId={task.id}
        taskNo={task.taskNo}
        counts={counts}
        onFinished={() => { setFinishOpen(false); refresh(); navigate('/shopfloor') }}
        onChanged={refresh}
      />
      <RejectReasonDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        pieceNos={selNos}
        pending={resultMutation.isPending}
        onConfirm={(reason) => resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'REJECTED', reason })}
      />
      <Modal open={confirmOk} onOpenChange={setConfirmOk} size="sm" title={`Record ${selPieces.length} pieces OK?`}
        footer={<>
          <Button variant="outline" className="h-12 px-6" onClick={() => setConfirmOk(false)} disabled={resultMutation.isPending}>Cancel</Button>
          <Button className="h-12 bg-emerald-600 px-6 text-base text-white hover:bg-emerald-700" disabled={resultMutation.isPending}
            onClick={() => resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'OK' })}>
            <Check className="mr-2 h-5 w-5" />{resultMutation.isPending ? 'Saving…' : `${selPieces.length} pieces OK`}
          </Button>
        </>}>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="font-semibold">Pieces {compactNos(selNos, 20)}</p>
          <p className="mt-1">Recorded OK at Op {task.sequence} — they become ready for the next operation.</p>
        </div>
      </Modal>
    </div>
  )

  /** The main button (start / pause / resume / take over) and the other actions, listed under "More" */
  function controls(): { primary: React.ReactElement | null; more: MoreAction[] } {
    const more: MoreAction[] = []
    if (closed) return { primary: null, more }
    if (assignedToOther && !supervisor) {
      if (task.status === 'PAUSED' && myEmployeeId && !woBlock) {
        return {
          primary: (
            <Button key="take" className="h-14 flex-1 px-6 text-lg font-bold" disabled={takeOverMutation.isPending} onClick={() => takeOverMutation.mutate()}>
              <UserCheck className="mr-2 h-5 w-5" />{takeOverMutation.isPending ? 'Taking over…' : 'Take over'}
            </Button>
          ),
          more,
        }
      }
      return { primary: null, more }
    }
    if (!myEmployeeId) return { primary: null, more }

    // The machine's own buttons: Start / Pause / Resume / Stop machine — Pause and Stop ask the reason in a popup
    const primary = (
      <div key="machine" className="flex-1">
        <MachineControls
          state={machineState}
          showHeader={false}
          disabled={(machineState !== 'RUNNING' && !!woBlock) || (machineState === 'PAUSED' && !!onBreak)}
          pending={null}
          onStart={() => (task.machine ? startMutation.mutate(undefined) : setMachineOpen(true))}
          onPause={() => { setPauseReason(''); setPauseOpen(true) }}
          onResume={() => resumeMutation.mutate()}
          onStop={() => setUrgentOpen(true)}
        />
      </div>
    )

    if (!onBreak) {
      more.push({ key: 'break', label: 'Break', hint: 'Lunch, tea or washroom — you choose if the machine keeps running', icon: Coffee, tone: 'sky', onClick: () => setBreakOpen(true) })
    }
    if (task.machine && (started || task.status === 'ASSIGNED')) {
      more.push({ key: 'handover', label: 'Hand over', hint: 'Another operator or the next shift takes over', icon: ArrowRightLeft, onClick: () => setHandoverOpen(true) })
    }
    if (task.status === 'IN_PROGRESS') {
      more.push({ key: 'breakdown', label: 'Breakdown', hint: 'Pauses the job and calls maintenance', icon: AlertOctagon, tone: 'red', disabled: pauseMutation.isPending, onClick: () => pauseMutation.mutate({ reason: 'BREAKDOWN', notes: 'Machine breakdown' }) })
      if (supervisor && task.machine) {
        more.push({ key: 'p1', label: 'Run P1 first', hint: 'Pause this job and put the P1 job on the machine', icon: Zap, tone: 'red', onClick: () => setPreemptOpen(true) })
      }
    }
    if ((task.status === 'OPEN' || task.status === 'ASSIGNED') && task.machine) {
      more.push({ key: 'machine', label: 'Other machine', hint: 'Start this job on a different machine', icon: Cpu, disabled: !!woBlock || startMutation.isPending, onClick: () => setMachineOpen(true) })
    }
    if (started) {
      more.push({ key: 'finish', label: 'Finish job', hint: 'All pieces are done', icon: CheckCircle2, tone: 'green', disabled: !!woBlock, onClick: () => setFinishOpen(true) })
    }
    return { primary, more }
  }

  /** Live piece progress: donut + counts (beside the clock in the Work timer card) */
  function progressCard() {
    return (
      <div className="flex flex-col gap-1.5">
        <TaskProgress className="flex-1" c={{ planned: counts.planned, ok: counts.ok, rejected: counts.rejected, inProcess: counts.inProcess, rework: counts.rework, ready: counts.ready, waiting: counts.waiting, remaining }} />
        {counts.rejectedEarlier > 0 && (
          <p className="px-1 text-xs text-muted-foreground">{counts.rejectedEarlier} piece{counts.rejectedEarlier === 1 ? ' was' : 's were'} rejected at another operation.</p>
        )}
        {task.status === 'DONE' && <p className="flex items-center gap-1 px-1 text-sm font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" />Task finished</p>}
      </div>
    )
  }
}

/** The task with some pieces moved to a new state (those passing `when`), and its counts redone — for showing an
 * action on screen before the server answers. */
function withPieceStates(d: TaskDetail, ids: string[], state: TaskPiece['state'], when: (p: TaskPiece) => boolean): TaskDetail {
  const set = new Set(ids)
  const now = new Date().toISOString()
  const done = state === 'OK' || state === 'REJECTED' || state === 'REWORK'
  const pieces = d.pieces.map((p) => (set.has(p.id) && when(p)
    ? { ...p, state, startedAt: p.startedAt ?? now, completedAt: done ? now : null }
    : p))
  const c = { ...d.counts, ready: 0, waiting: 0, inProcess: 0, ok: 0, rejected: 0, rework: 0, atVendor: 0 }
  for (const p of pieces) {
    if (p.state === 'READY') c.ready++
    else if (p.state === 'WAITING') c.waiting++
    else if (p.state === 'IN_PROCESS') c.inProcess++
    else if (p.state === 'OK') c.ok++
    else if (p.state === 'REJECTED') c.rejected++
    else if (p.state === 'REWORK') c.rework++
    else if (p.state === 'AT_VENDOR') c.atVendor++
  }
  return { ...d, pieces, counts: c }
}

function Notice({ tone, children }: { tone: 'amber' | 'red' | 'slate'; children: React.ReactNode }) {
  const cls = tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : tone === 'amber' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-300 bg-slate-100 text-slate-800'
  return (
    <div className={cn('flex items-start gap-2 rounded-xl border p-3 text-sm', cls)}>
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><p>{children}</p>
    </div>
  )
}


/** One side action beside the machine buttons (break, breakdown, hand over, finish…) */
interface MoreAction {
  key: string
  label: string
  hint: string
  icon: React.ElementType
  tone?: 'red' | 'sky' | 'green'
  disabled?: boolean
  onClick: () => void
}
