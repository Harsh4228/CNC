import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { onlineManager, useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, AlertOctagon, ArrowLeft, ArrowRightLeft, Calendar, Check, CheckCircle2, Coffee, Cpu, Layers, Lock, OctagonX, Pause, Play, RotateCcw,
  MoreHorizontal, Square, Truck, UserCheck, X, Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { LIVE_CLIENT_ID, useLiveEvents } from '@/lib/live'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { DowntimeReason, MyQueue, PieceResult, PieceResultResponse, TaskDetail, TaskPiece } from '@/types/production'
import { PiecePicker } from '@/components/shopfloor/task/PiecePicker'
import { TaskTimers } from '@/components/shopfloor/task/TaskTimers'
import { FirstOffBanner } from '@/components/shopfloor/task/FirstOffBanner'
import { TrialBanner } from '@/components/shopfloor/task/TrialBanner'
import { RejectReasonDialog } from '@/components/shopfloor/task/RejectReasonDialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { PauseTaskDialog } from '@/components/shopfloor/task/PauseTaskDialog'
import { BreakDialog } from '@/components/shopfloor/task/BreakDialog'
import { HandoverDialog } from '@/components/shopfloor/task/HandoverDialog'
import { UrgentStopDialog } from '@/components/shopfloor/task/UrgentStopDialog'
import { PreemptDialog } from '@/components/shopfloor/task/PreemptDialog'
import { FinishTaskDialog } from '@/components/shopfloor/task/FinishTaskDialog'
import { JobFacts, JobInfoPanel } from '@/components/shopfloor/task/JobInfoPanel'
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
  const { data, isLoading, isError, error } = useQuery<TaskDetail>({
    queryKey: ['task', id],
    queryFn: () => shopfloorApi.getTask(id!),
    enabled: !!id,
    // Waiting for QC: look often so the operator sees the approval at once
    refetchInterval: (q) => (timerBusy ? false : q.state.data?.firstOff.status === 'REQUESTED' ? 3000 : 8000),
  })

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['task', id] })
    void qc.invalidateQueries({ queryKey: ['my-queue'] })
    void qc.invalidateQueries({ queryKey: ['my-summary'] })
  }

  // Live: this task changed (another tablet, the planner, QC) or its work order moved (pieces became ready here).
  // Not the echo of this tab's own timer tap (the tap's answer already has the timeline), nor while a tap is on the way.
  useLiveEvents(TASK_LIVE_EVENTS, (_e, d) => {
    const p = d as TaskLivePayload
    if (p.clientId === LIVE_CLIENT_ID || timerBusy) return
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
      const keep = s.filter((pid) => { const p = pieceById.get(pid); return !!p && SELECTABLE.includes(p.state) })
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
  const [moreOpen, setMoreOpen] = useState(false)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [urgentOpen, setUrgentOpen] = useState(false)
  const [preemptOpen, setPreemptOpen] = useState(false)

  // The operator's open break (one at a time): shown as a bar, and the task buttons wait until it is ended
  const breakQuery = useQuery({ queryKey: ['my-break'], queryFn: () => shopfloorApi.getCurrentBreak(), refetchInterval: 30_000 })
  const onBreak = breakQuery.data ?? null
  const endBreakMutation = useMutation({
    mutationFn: () => shopfloorApi.endBreak(),
    onSuccess: (r: { taskResumed?: boolean }) => {
      toast({ title: 'Break ended', description: r?.taskResumed ? 'The task is running again.' : undefined })
      void breakQuery.refetch(); refresh()
    },
    onError: (e) => { toast({ title: 'Cannot end the break', description: errMsg(e), variant: 'destructive' }); void breakQuery.refetch() },
  })

  // ── Task actions ──
  const startMutation = useMutation({
    mutationFn: (machineId?: string) => shopfloorApi.startTask(id!, machineId ? { machineId } : {}),
    onSuccess: (r: { firstOffStatus?: string }) => {
      setMachineOpen(false)
      toast({ title: 'Task started', description: r?.firstOffStatus === 'REUSED' ? 'Same setup as the last task on this machine — no new first-off needed.' : undefined })
      refresh()
    },
    // The answer may have been lost after the server applied it — reload so the screen shows the truth at once
    onError: (e) => { toast({ title: 'Cannot start the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const takeOverMutation = useMutation({
    mutationFn: () => shopfloorApi.takeTask(id!, { machineId: data?.task.machine?.id ?? null }),
    onSuccess: () => { toast({ title: 'Task taken over', description: 'It is yours now — resume it to carry on.' }); refresh() },
    onError: (e) => { toast({ title: 'Cannot take over the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const pauseMutation = useMutation({
    // In the timer taps' queue: a timer tap sent before the pause cannot land after it (and resume the task)
    scope: timerScope(id ?? ''),
    mutationFn: (v: { reason: DowntimeReason; notes: string }) => shopfloorApi.pauseTask(id!, { reason: v.reason, notes: v.notes || undefined }),
    onSuccess: (r: { maintenanceTicketId?: string | null }, v) => {
      setPauseOpen(false)
      toast({ title: 'Task paused', description: v.reason === 'BREAKDOWN' || r?.maintenanceTicketId ? 'Maintenance ticket raised — the maintenance team is notified.' : undefined })
      refresh()
    },
    onError: (e) => { toast({ title: 'Cannot pause the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const resumeMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationFn: () => shopfloorApi.resumeTask(id!),
    onSuccess: () => { toast({ title: 'Task resumed' }); refresh() },
    onError: (e) => { toast({ title: 'Cannot resume the task', description: errMsg(e), variant: 'destructive' }); refresh() },
  })

  // ── Piece actions ──
  const startPiecesMutation = useMutation({
    mutationFn: (ids: string[]) => shopfloorApi.startTaskPieces(id!, ids) as Promise<{ started: number; skipped: number }>,
    onSuccess: (r) => {
      const text = `${r.started} piece${r.started === 1 ? '' : 's'} started${r.skipped ? ` · ${r.skipped} already in process (skipped)` : ''}`
      toast({ title: text })
      setLastResult(text)
      refresh()
    },
    onError: (e) => { toast({ title: 'Cannot start the pieces', description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const resultMutation = useMutation({
    mutationFn: (v: { ids: string[]; result: PieceResult; reason?: string }) =>
      shopfloorApi.completeTaskPieces(id!, { pieceIds: v.ids, result: v.result, reason: v.reason ?? null }),
    onSuccess: (r: PieceResultResponse) => {
      setRejectOpen(false)
      setConfirmOk(false)
      setSelected([])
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
    onError: (e) => { toast({ title: 'Cannot record the pieces', description: errMsg(e), variant: 'destructive' }); refresh() },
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

  if (isLoading) return <div className="flex h-[60vh] items-center justify-center text-xl text-muted-foreground">Loading task…</div>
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

  const remaining = counts.ready + counts.waiting + counts.inProcess + counts.rework + counts.atVendor
  const planned = Math.max(counts.planned, 1)
  const pct = Math.round((counts.ok / planned) * 100)

  const recordOk = () => {
    if (!selPieces.length) return
    if (selPieces.length > CONFIRM_OK_OVER) setConfirmOk(true)
    else resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'OK' })
  }

  // Last reload failed but the last data is still on screen
  const staleStrip = isError && (
    <div className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900 sm:px-4">
      <AlertCircle className="h-4 w-4 shrink-0" />Connection problem — showing the last data, retrying…
    </div>
  )

  // ── Header: which job, in two lines ──
  const machineText = task.machine ? `${task.machine.code ?? ''} ${task.machine.name ?? ''}`.trim() : task.isExternal ? 'Outsourced' : 'No machine yet'
  const header = (
    <div className="border-b bg-white px-3 py-2 shadow-sm">
      <div className="flex items-center gap-2">
        <Button variant="ghost" className="h-10 w-10 shrink-0 px-0" onClick={() => navigate('/shopfloor')} aria-label="Back to my work">
          <ArrowLeft className="h-6 w-6" />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold leading-tight">{task.itemName ?? data.item.name}</p>
          <p className="truncate text-xs text-muted-foreground">Op {task.sequence} {task.operationName ?? ''} · {machineText}</p>
        </div>
        <TaskStatusBadge status={task.status} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-14 text-xs text-muted-foreground">
        <span className="font-mono font-semibold text-foreground">{task.woNo}</span>
        <span className="font-mono">{task.itemCode ?? data.item.code}</span>
        {task.lotNo && <span className="flex items-center gap-1"><Layers className="h-3.5 w-3.5" />Lot <span className="font-mono">{task.lotNo}</span></span>}
        {task.operator?.name && <span className="flex items-center gap-1"><UserCheck className="h-3.5 w-3.5" />{task.operator.name}</span>}
        {task.dueDate && <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />Due {format(new Date(task.dueDate), 'dd MMM')}</span>}
        <FirstOffBadge status={firstOff.status} />
        <PriorityBadge priority={task.priority} />
      </div>
    </div>
  )

  // ── The one thing to do now (in plain words) and a "More" button for everything else ──
  const { primary, more } = controls()
  const hint = closed || task.isExternal ? null
    : task.status === 'OPEN' || task.status === 'ASSIGNED' ? 'Press START to begin this job.'
    : task.status === 'PAUSED' ? (onBreak ? 'You are on a break. End the break to carry on.' : 'The job is paused. Press RESUME to carry on.')
    : 'The job is running. Select a piece below, start its timer, and press OK when the piece is done.'
  const actionCard = !closed && !task.isExternal && (primary || more.length > 0) && (
    <div className="rounded-xl border bg-white p-3 shadow-sm">
      {hint && <p className="mb-2 text-sm text-muted-foreground">{hint}</p>}
      <div className="flex gap-2">
        {primary}
        {more.length > 0 && (
          <Button variant="outline" className={cn('h-12 border-2 px-4 text-sm font-semibold sm:h-14 sm:text-base', !primary && 'flex-1')} onClick={() => setMoreOpen(true)}>
            <MoreHorizontal className="mr-2 h-5 w-5" />More
          </Button>
        )}
      </div>
    </div>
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
          {countsStrip()}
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

        {actionCard}

        {/* The step's key facts, always in view */}
        <JobFacts operation={operation} drawingNo={data.item.drawingNo} />

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_440px]">
          {/* Left: first-off + pieces */}
          <div className="min-w-0 space-y-4">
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

            <div className="lg:hidden">{countsStrip()}</div>

            <div className="rounded-xl border bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-base font-bold">Pieces</p>
                <p className="text-xs text-muted-foreground">Tap to select</p>
              </div>
              {pieces.length ? (
                <PiecePicker
                  pieces={pieces}
                  selected={selected}
                  onChange={setSelected}
                  firstOffPieceId={firstOff.piece?.id ?? null}
                  runningPieceId={data.timeline.current?.pieceId ?? null}
                />
              ) : (
                <p className="py-6 text-center text-muted-foreground">No pieces in this task.</p>
              )}
            </div>
          </div>

          {/* Right: counts, timers, job info */}
          <div className="min-w-0 space-y-4">
            <div className="hidden lg:block">{countsStrip()}</div>
            <TaskTimers
              taskId={task.id}
              timeline={data.timeline}
              started={started}
              piece={singlePiece}
              canAct={canAct}
              canStop={mayAct && !closed && !task.isExternal}
              hasMachine={!!task.machine}
              onChanged={refresh}
            />
            <JobInfoPanel operation={operation} drawingNo={data.item.drawingNo} />
          </div>
        </div>
      </div>

      {/* Bulk actions on the selection — always in reach */}
      {!closed && (
        <div className="sticky bottom-16 z-10 border-t bg-white/95 px-3 py-2 shadow-[0_-2px_8px_rgba(0,0,0,0.08)] backdrop-blur sm:px-4 sm:py-3">
          {/* One short line: how many pieces are picked, then four big buttons in ONE row (icon above the word on a phone) */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 truncate text-sm sm:flex-none sm:text-base">
              <b className="text-lg tabular-nums">{selPieces.length}</b> piece{selPieces.length === 1 ? '' : 's'} picked
              <span className="ml-2 text-xs text-muted-foreground">{selPieces.length ? compactNos(selNos, 6) : lastResult ?? 'tap pieces above'}</span>
            </p>
            <div className="grid w-full grid-cols-4 gap-2 sm:ml-auto sm:flex sm:w-auto">
              <Button className="h-14 flex-col gap-0.5 bg-sky-600 px-1 text-xs font-semibold text-white hover:bg-sky-700 sm:h-14 sm:min-w-[7rem] sm:flex-row sm:gap-2 sm:text-lg"
                disabled={!canAct || !running || !startable.length || anyBusy}
                title={!running ? 'Start the task first' : !startable.length ? 'Select ready pieces' : undefined}
                onClick={() => startPiecesMutation.mutate(startable.map((p) => p.id))}>
                <Play className="h-5 w-5" />Start{startable.length > 0 && startable.length !== selPieces.length ? ` ${startable.length}` : ''}
              </Button>
              <Button className="h-14 flex-col gap-0.5 bg-emerald-600 px-1 text-xs font-semibold text-white hover:bg-emerald-700 sm:h-14 sm:min-w-[7rem] sm:flex-row sm:gap-2 sm:text-lg"
                disabled={!canAct || !started || okLocked || !selPieces.length || anyBusy}
                title={okLocked ? 'Locked until the first-off is approved' : undefined}
                onClick={recordOk}>
                {okLocked ? <Lock className="h-5 w-5" /> : <Check className="h-5 w-5" />}OK
              </Button>
              <Button variant="destructive" className="h-14 flex-col gap-0.5 px-1 text-xs font-semibold sm:h-14 sm:min-w-[7rem] sm:flex-row sm:gap-2 sm:text-lg"
                disabled={!canAct || !started || !selPieces.length || anyBusy}
                onClick={() => setRejectOpen(true)}>
                <X className="h-5 w-5" />Reject
              </Button>
              <Button variant="outline" className="h-14 flex-col gap-0.5 border-2 border-amber-500 px-1 text-xs font-semibold text-amber-900 hover:bg-amber-50 sm:h-14 sm:min-w-[7rem] sm:flex-row sm:gap-2 sm:text-lg"
                disabled={!canAct || !started || !selPieces.length || anyBusy}
                onClick={() => resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'REWORK' })}>
                <RotateCcw className="h-5 w-5" />Rework
              </Button>
            </div>
          </div>
          {waitingForConnection && (
            <p className="mt-1 text-sm font-medium text-amber-800">Waiting for connection — will send when back</p>
          )}
          {canAct && (recordBlock || (okLocked && selPieces.length > 0)) && (
            <p className="mt-1 text-sm font-medium text-amber-800">
              {recordBlock ?? (firstOff.status === 'REQUESTED' ? 'OK is locked — waiting for QC to approve the first-off.' : 'OK is locked — request the first-off first.')}
            </p>
          )}
        </div>
      )}

      {/* ── Dialogs ── */}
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
      <Modal open={moreOpen} onOpenChange={setMoreOpen} size="md" title="What do you want to do?">
        <div className="space-y-2">
          {more.map((a) => {
            const Icon = a.icon
            return (
              <button key={a.key} type="button" disabled={a.disabled}
                // let this sheet close before the next dialog opens
                onClick={() => { setMoreOpen(false); window.setTimeout(a.onClick, 80) }}
                className={cn('flex w-full items-center gap-3 rounded-xl border-2 p-3 text-left disabled:opacity-40',
                  a.tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : a.tone === 'sky' ? 'border-sky-300 bg-sky-50 text-sky-900' : 'border-slate-200 bg-white text-slate-900')}>
                <Icon className="h-7 w-7 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-base font-bold">{a.label}</span>
                  <span className="block text-sm font-normal opacity-80">{a.hint}</span>
                </span>
              </button>
            )
          })}
        </div>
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
            <Button key="take" className="h-12 flex-1 px-6 text-base font-bold sm:h-14 sm:text-lg" disabled={takeOverMutation.isPending} onClick={() => takeOverMutation.mutate()}>
              <UserCheck className="mr-2 h-5 w-5" />{takeOverMutation.isPending ? 'Taking over…' : 'Take over'}
            </Button>
          ),
          more,
        }
      }
      return { primary: null, more }
    }
    if (!myEmployeeId) return { primary: null, more }

    let primary: React.ReactElement | null = null
    if (task.status === 'OPEN' || task.status === 'ASSIGNED') {
      primary = (
        <Button key="start" className="h-12 flex-1 bg-emerald-600 px-6 text-base font-bold text-white hover:bg-emerald-700 sm:h-14 sm:text-xl"
          disabled={!!woBlock || startMutation.isPending}
          onClick={() => (task.machine ? startMutation.mutate(undefined) : setMachineOpen(true))}>
          <Play className="mr-2 h-6 w-6" />{startMutation.isPending ? 'Starting…' : 'Start'}
        </Button>
      )
    } else if (task.status === 'IN_PROGRESS') {
      primary = (
        <Button key="pause" className="h-12 flex-1 bg-amber-500 px-6 text-base font-bold text-white hover:bg-amber-600 sm:h-14 sm:text-xl" disabled={pauseMutation.isPending}
          onClick={() => { setPauseReason(''); setPauseOpen(true) }}>
          <Pause className="mr-2 h-6 w-6" />Pause
        </Button>
      )
    } else if (task.status === 'PAUSED') {
      primary = (
        <Button key="resume" className="h-12 flex-1 bg-emerald-600 px-6 text-base font-bold text-white hover:bg-emerald-700 sm:h-14 sm:text-xl"
          disabled={!!woBlock || resumeMutation.isPending || !!onBreak} onClick={() => resumeMutation.mutate()}>
          <Play className="mr-2 h-6 w-6" />{resumeMutation.isPending ? 'Resuming…' : 'Resume'}
        </Button>
      )
    }

    if (!onBreak) {
      more.push({ key: 'break', label: 'Take a break', hint: 'Lunch, tea or washroom — you choose if the machine keeps running', icon: Coffee, tone: 'sky', onClick: () => setBreakOpen(true) })
    }
    if (task.machine && (started || task.status === 'ASSIGNED')) {
      more.push({ key: 'handover', label: 'Hand over the machine', hint: 'Another operator or the next shift takes over', icon: ArrowRightLeft, onClick: () => setHandoverOpen(true) })
    }
    if (task.status === 'IN_PROGRESS') {
      more.push({ key: 'breakdown', label: 'Machine breakdown', hint: 'Pauses the job and calls maintenance', icon: AlertOctagon, tone: 'red', disabled: pauseMutation.isPending, onClick: () => { setPauseReason('BREAKDOWN'); setPauseOpen(true) } })
      more.push({ key: 'urgent', label: 'Urgent stop', hint: 'Stop the machine now and decide about the piece', icon: OctagonX, tone: 'red', disabled: pauseMutation.isPending, onClick: () => setUrgentOpen(true) })
      if (supervisor && task.machine) {
        more.push({ key: 'p1', label: 'Run a P1 lot first', hint: 'Pause this job and put the P1 job on the machine', icon: Zap, tone: 'red', onClick: () => setPreemptOpen(true) })
      }
    }
    if ((task.status === 'OPEN' || task.status === 'ASSIGNED') && task.machine) {
      more.push({ key: 'machine', label: 'Use another machine', hint: 'Start this job on a different machine', icon: Cpu, disabled: !!woBlock || startMutation.isPending, onClick: () => setMachineOpen(true) })
    }
    if (started) {
      more.push({ key: 'finish', label: 'Finish the job', hint: 'All pieces are done', icon: Square, disabled: !!woBlock, onClick: () => setFinishOpen(true) })
    }
    return { primary, more }
  }

  /** Live counts and progress */
  function countsStrip() {
    const tiles: [string, number, string][] = [
      ['Ready', counts.ready, 'border-slate-300 bg-white text-slate-900'],
      ['In process', counts.inProcess, 'border-sky-300 bg-sky-50 text-sky-800'],
      ['OK', counts.ok, 'border-emerald-300 bg-emerald-50 text-emerald-700'],
      ['Rejected', counts.rejected, 'border-red-300 bg-red-50 text-red-700'],
      ['Remaining', remaining, 'border-slate-200 bg-slate-100 text-slate-700'],
    ]
    return (
      <div className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
        <div className="grid grid-cols-3 gap-2 text-center min-[480px]:grid-cols-5">
          {tiles.map(([label, value, tone]) => (
            <div key={label} className={cn('min-w-0 rounded-lg border px-1 py-2', tone)}>
              <p className="text-2xl font-bold tabular-nums sm:text-3xl">{value}</p>
              <p className="break-words text-[11px] font-medium leading-tight">{label}</p>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-1 flex justify-between text-sm text-muted-foreground">
            <span>{counts.ok} OK of {counts.planned}{counts.rework ? ` · ${counts.rework} rework` : ''}{counts.waiting ? ` · ${counts.waiting} waiting` : ''}</span>
            <span className="font-semibold text-foreground">{pct}%</span>
          </div>
          <div className="flex h-4 overflow-hidden rounded-full bg-slate-100">
            <div className="bg-emerald-500 transition-all" style={{ width: `${(counts.ok / planned) * 100}%` }} />
            <div className="bg-red-500 transition-all" style={{ width: `${(counts.rejected / planned) * 100}%` }} />
            <div className="bg-sky-400 transition-all" style={{ width: `${(counts.inProcess / planned) * 100}%` }} />
            <div className="bg-amber-400 transition-all" style={{ width: `${(counts.rework / planned) * 100}%` }} />
          </div>
        </div>
        {counts.rejectedEarlier > 0 && (
          <p className="text-xs text-muted-foreground">{counts.rejectedEarlier} piece{counts.rejectedEarlier === 1 ? ' was' : 's were'} rejected at another operation.</p>
        )}
        {task.status === 'DONE' && <p className="flex items-center gap-1 text-sm font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" />Task finished</p>}
      </div>
    )
  }
}

function Notice({ tone, children }: { tone: 'amber' | 'red' | 'slate'; children: React.ReactNode }) {
  const cls = tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : tone === 'amber' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-300 bg-slate-100 text-slate-800'
  return (
    <div className={cn('flex items-start gap-2 rounded-xl border p-3 text-sm', cls)}>
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" /><p>{children}</p>
    </div>
  )
}


/** One entry of the "More" list: an action that is not the main button */
interface MoreAction {
  key: string
  label: string
  hint: string
  icon: React.ElementType
  tone?: 'red' | 'sky'
  disabled?: boolean
  onClick: () => void
}
