import { useEffect, useMemo, useRef, useState } from 'react'
import { itemRefParts } from '@/components/shared/ItemRefs'
import { useHotkeys } from '@/hooks/useHotkeys'
import { useNavigate, useParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { useOperatorHeaderSlot } from '@/layouts/operatorHeader'
import { onlineManager, useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, AlertOctagon, Keyboard, Ruler, ArrowLeft, ArrowRightLeft, CheckCircle2, Clipboard,
  Coffee, Cpu, Droplets, Lock, LogOut, OctagonX, Pause, Play, RotateCcw,
  MoreHorizontal, Square, Truck, Wrench, Zap, Maximize2, ChevronLeft, ChevronRight, ChevronUp, ChevronDown,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { isQueued } from '@/lib/outbox'
import { LIVE_CLIENT_ID, useLiveEvents } from '@/lib/live'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { DowntimeReason, MyQueue, PieceResult, PieceResultResponse, StateTotals, TaskDetail, TaskPiece, TaskPieceState, TaskStatus } from '@/types/production'
import { TaskTimers } from '@/components/shopfloor/task/TaskTimers'
import { FirstOffBanner } from '@/components/shopfloor/task/FirstOffBanner'
import { TrialBanner } from '@/components/shopfloor/task/TrialBanner'
import { RejectReasonDialog } from '@/components/shopfloor/task/RejectReasonDialog'
import { workTypeOf } from '@/lib/workType'
import { hasKey, useT, type MessageKey } from '@/lib/i18n'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { MeasureDialog } from '@/components/shopfloor/task/MeasureDialog'
import { PiecesDoneDialog } from '@/components/shopfloor/task/PiecesDoneDialog'
import { PauseTaskDialog, usePauseReasons } from '@/components/shopfloor/task/PauseTaskDialog'
import { reasonTone } from '@/components/shopfloor/task/StopReasonPicker'
import { BreakDialog } from '@/components/shopfloor/task/BreakDialog'
import { HandoverDialog } from '@/components/shopfloor/task/HandoverDialog'
import { UrgentStopDialog } from '@/components/shopfloor/task/UrgentStopDialog'
import { ToolChangeDialog, type ToolChangeType } from '@/components/shopfloor/task/ToolChangeDialog'
import { PreemptDialog } from '@/components/shopfloor/task/PreemptDialog'
import { FinishTaskDialog } from '@/components/shopfloor/task/FinishTaskDialog'
import { JobFacts } from '@/components/shopfloor/task/JobInfoPanel'
import { TaskStatusBadge } from '@/components/shopfloor/task/TaskBadges'
import {
  ACTIVITY_LABEL, HEADER_GRID, SELECTABLE, STARTABLE, TASK_LIVE_EVENTS, clock, errMsg, targetPiecesPerHour, quickPiece, timerMutationKey, timerScope, type TaskLivePayload,
} from '@/components/shopfloor/task/taskUi'
import { confirmAction } from '@/lib/confirmAction'

const WO_BLOCKED: Record<string, MessageKey> = {
  PLANNED: 'task.wo.PLANNED', ON_HOLD: 'task.wo.ON_HOLD', CANCELLED: 'task.wo.CANCELLED', CLOSED: 'task.wo.CLOSED', COMPLETED: 'task.wo.COMPLETED',
}

/** Planned minutes per timer from the routing step (setup for the setup, the rest per piece) */
const plannedTimes = (op: { setupTimeMin?: string | null; cycleTimeMin?: string | null; loadUnloadTimeMin?: string | null; unloadTimeMin?: string | null; measureTimeMin?: string | null } | null | undefined) => {
  const n = (v?: string | null) => (v != null && Number(v) > 0 ? Number(v) : undefined)
  return { SETUP: n(op?.setupTimeMin), CYCLE: n(op?.cycleTimeMin), LOADING: n(op?.loadUnloadTimeMin), UNLOADING: n(op?.unloadTimeMin), INSPECTION: n(op?.measureTimeMin) }
}

export default function TaskExecution() {
  const { id = '' } = useParams<{ id: string }>()
  return <TaskScreen key={id} id={id} />
}

// ── Timer display ─────────────────────────────────────────────────────────────


// ── Main component ────────────────────────────────────────────────────────────

function TaskScreen({ id }: { id: string }) {
  // The operator layout's top header: the task's status (and the machine, when the tablet is not signed in at one) goes there
  const headerSlot = useOperatorHeaderSlot()
  const tabletMachine = (() => { try { return !!sessionStorage.getItem('tablet-machine-code') } catch { return false } })()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user, logout } = useAuth()
  const { can } = usePermissions()
  const t = useT()

  const timerBusy = useIsMutating({ mutationKey: timerMutationKey(id) }) > 0
  const { data, isLoading, isError, error } = useQuery<TaskDetail>({
    queryKey: ['task', id],
    queryFn: () => shopfloorApi.getTask(id),
    enabled: !!id,
    refetchInterval: (q) => (timerBusy ? false : q.state.data?.firstOff.status === 'REQUESTED' ? 3000 : 8000),
  })

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['my-queue'] })
    void qc.invalidateQueries({ queryKey: ['my-summary'] })
    return qc.invalidateQueries({ queryKey: ['task', id] })
  }
  const confirmStatus = async (status: TaskStatus) => {
    await qc.cancelQueries({ queryKey: ['task', id] })
    qc.setQueryData<TaskDetail>(['task', id], (current) => current && {
      ...current,
      task: { ...current.task, status },
      timeline: status === 'PAUSED' ? { ...current.timeline, current: null } : current.timeline,
    })
    void refresh()
  }

  useLiveEvents(TASK_LIVE_EVENTS, (_e, d) => {
    const p = d as TaskLivePayload
    if (p.clientId === LIVE_CLIENT_ID || timerBusy) return
    if (p.taskId === id || (data && p.woId === data.task.woId)) void qc.invalidateQueries({ queryKey: ['task', id] })
  })

  const pausedCount = useMutationState({ filters: { predicate: (m) => m.state.isPaused }, select: (m) => m.mutationId }).length
  const waitingForConnection = pausedCount > 0 && !onlineManager.isOnline()

  // ── Selection ──
  const [selected, setSelected] = useState<string[]>([])
  const pieces = useMemo(() => data?.pieces ?? [], [data])
  const pieceById = useMemo(() => new Map(pieces.map((p) => [p.id, p])), [pieces])
  useEffect(() => {
    setSelected((s) => {
      const keep = s.filter((pid) => { const p = pieceById.get(pid); return !!p && SELECTABLE.includes(p.state) })
      return keep.length === s.length ? s : keep
    })
  }, [pieceById])
  const selPieces = selected.map((pid) => pieceById.get(pid)).filter((p): p is TaskPiece => !!p && SELECTABLE.includes(p.state) && !p.lockedReason)

  // Count verification state
  const [countVerified, setCountVerified] = useState(false)

  // ── Dialogs ──
  const [machineOpen, setMachineOpen] = useState(false)
  const [pauseOpen, setPauseOpen] = useState(false)
  const [pauseReason, setPauseReason] = useState<DowntimeReason | ''>('')
  const [finishOpen, setFinishOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [breakOpen, setBreakOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [urgentOpen, setUrgentOpen] = useState(false)
  const [preemptOpen, setPreemptOpen] = useState(false)
  // Calculator screen: type a piece's readings
  const [measureOpen, setMeasureOpen] = useState(false)
  // +1: "how many pieces done?"
  const [doneOpen, setDoneOpen] = useState(false)
  // After +1: "enter this piece's measurements now, or skip" (later: Measure → tap the piece)
  const [askMeasure, setAskMeasure] = useState<TaskPiece[]>([])
  // +1 with a piece in the machine: that piece's OK / reject / measure, or "another piece"
  const [oneDone, setOneDone] = useState<TaskPiece | null>(null)
  // Setter / programmer: approves his own first piece (measured, all in limits)
  const selfApproveMutation = useMutation({
    mutationFn: (pieceId: string) => shopfloorApi.selfApproveSetup(id, pieceId),
    onSuccess: () => { toast({ title: t('task.settingApproved'), description: t('task.piecesCanBeOk') }); void qc.invalidateQueries({ queryKey: ['task', id] }) },
    onError: (e) => toast({ title: t('task.cannotApprove'), description: errMsg(e), variant: 'destructive' }),
  })
  // The work timer buttons (Admin → Operator panel)
  const { data: workTimers } = useQuery({ queryKey: ['work-timers'], queryFn: shopfloorApi.getWorkTimers, staleTime: 5 * 60_000 })
  /** Piece the measuring screen opens on (the first-off piece), else the selected one */
  const [measurePiece, setMeasurePiece] = useState<string | null>(null)
  // Corner change / insert change / tool change (tied to the tool crib stock)
  const [toolChange, setToolChange] = useState<ToolChangeType | null>(null)
  // Stopped from this screen with a reason button: stay here, "Start machine" carries straight on (no count check)
  const [pausedHere, setPausedHere] = useState(false)
  // The pause reasons as set in Admin → Operator panel
  const pauseReasons = usePauseReasons()
  const [fluidOilOpen, setFluidOilOpen] = useState(false)
  const [countChecked, setCountChecked] = useState(false)
  // Collapsible panels of the job screen: the stop column folds to a narrow strip, recent events fold to one line
  const [stopOpen, setStopOpen] = useState(true)
  const [eventsOpen, setEventsOpen] = useState(true)

  const breakQuery = useQuery({ queryKey: ['my-break'], queryFn: () => shopfloorApi.getCurrentBreak(), refetchInterval: 30_000 })
  const onBreak = breakQuery.data ?? null
  const endBreakMutation = useMutation({
    mutationFn: () => shopfloorApi.endBreak(),
    onSuccess: (r: { taskResumed?: boolean }) => {
      toast({ title: t('task.breakEnded'), description: r?.taskResumed ? t('task.runningAgain') : undefined })
      void breakQuery.refetch(); refresh()
    },
    onError: (e) => { toast({ title: t('task.cannotEndBreak'), description: errMsg(e), variant: 'destructive' }); void breakQuery.refetch() },
  })

  // ── Task actions ──
  const startMutation = useMutation({
    mutationFn: (machineId?: string) => shopfloorApi.startTask(id, machineId ? { machineId } : {}),
    onSuccess: (r: { status: TaskStatus; firstOffStatus?: string }) => {
      setMachineOpen(false)
      toast({ title: t('task.started'), description: r?.firstOffStatus === 'REUSED' ? t('task.sameSetupReused') : undefined })
      return confirmStatus(r.status)
    },
    onError: (e) => { toast({ title: t('task.cannotStart'), description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const pauseMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationFn: (v: { reason: DowntimeReason; notes: string }) => shopfloorApi.pauseTask(id, { reason: v.reason, notes: v.notes || undefined }),
    onSuccess: (answer, v) => {
      setPauseOpen(false)
      // Saved on the tablet (no network): it is sent by itself later
      if (isQueued(answer)) { toast({ title: t('task.paused'), description: t('outbox.saved') }); return }
      const r = answer as { status: TaskStatus; maintenanceTicketId?: string | null }
      toast({ title: t('task.paused'), description: v.reason === 'BREAKDOWN' || r?.maintenanceTicketId ? t('task.ticketRaised') : undefined })
      return confirmStatus(r.status)
    },
    onError: (e) => { setPausedHere(false); toast({ title: t('task.cannotPause'), description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  // End of shift: pause and leave the job on the machine (no operator) — the next shift continues it from the machine
  const endShiftMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationFn: () => shopfloorApi.pauseTask(id, { reason: 'NO_OPERATOR', notes: 'Shift end — left on the machine for the next shift', endShift: true }),
    onSuccess: () => {
      toast({ title: 'Shift ended', description: 'The job is paused on the machine. The next operator continues it from this machine.' })
      void qc.invalidateQueries({ queryKey: ['task', id] })
      navigate('/shopfloor')
    },
    onError: (e) => toast({ title: 'Could not end the shift', description: errMsg(e), variant: 'destructive' }),
  })
  const resumeMutation = useMutation({
    scope: timerScope(id ?? ''),
    mutationFn: () => shopfloorApi.resumeTask(id),
    onSuccess: (answer) => {
      setPausedHere(false)
      if (isQueued(answer)) { toast({ title: t('task.resumed'), description: t('outbox.saved') }); return }
      toast({ title: t('task.resumed') }); return confirmStatus((answer as { status: TaskStatus }).status)
    },
    onError: (e) => { toast({ title: t('task.cannotResume'), description: errMsg(e), variant: 'destructive' }); refresh() },
  })

  // ── Piece actions ──
  const startPiecesMutation = useMutation({
    mutationFn: (ids: string[]) => shopfloorApi.startTaskPieces(id, ids),
    onSuccess: (answer) => {
      if (isQueued(answer)) { toast({ title: t('outbox.saved') }); return }
      const r = answer
      const text = `${t.p('task.piecesStarted', r.started)}${r.skipped ? ` · ${t('task.skippedInProcess', { n: r.skipped })}` : ''}`
      toast({ title: text })
      void refresh()
    },
    onError: (e) => { toast({ title: t('task.cannotStartPieces'), description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const resultMutation = useMutation({
    // One request: pieces not started yet are started and recorded together
    mutationFn: (v: { ids: string[]; result: PieceResult; reason?: string; startFirst?: boolean }) =>
      shopfloorApi.completeTaskPieces(id, { pieceIds: v.ids, result: v.result, reason: v.reason ?? null, startFirst: !!v.startFirst }),
    // The screen shows the result at once; the server's answer (or its refusal) follows
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['task', id] })
      const before = qc.getQueryData<TaskDetail>(['task', id])
      if (before) {
        const next: TaskPieceState = v.result === 'OK' ? 'OK' : v.result === 'REJECTED' ? 'REJECTED' : 'REWORK'
        const key: Partial<Record<TaskPieceState, keyof StateTotals>> = { READY: 'ready', WAITING: 'waiting', IN_PROCESS: 'inProcess', OK: 'ok', REJECTED: 'rejected', REWORK: 'rework', AT_VENDOR: 'atVendor' }
        const counts = { ...before.counts }
        const pieces = before.pieces.map((p) => {
          if (!v.ids.includes(p.id) || p.state === next) return p
          const from = key[p.state]
          const to = key[next]
          if (from) counts[from] = Math.max(0, counts[from] - 1)
          if (to) counts[to] += 1
          return { ...p, state: next, completedAt: new Date().toISOString() }
        })
        qc.setQueryData<TaskDetail>(['task', id], { ...before, pieces, counts })
      }
      return { before }
    },
    onSuccess: (answer) => {
      setRejectOpen(false)
      setSelected([])
      // Saved on the tablet: the screen already shows the result; the server gets it when the network is back
      if (isQueued(answer)) return
      const r: PieceResultResponse = answer
      const parts = [
        r.skipped ? t('task.skippedRecorded', { n: r.skipped }) : null,
        r.ncrNo ? t('task.ncrRaised', { ncr: r.ncrNo }) : null,
        r.woStatus === 'COMPLETED' ? t('task.woComplete') : null,
      ].filter(Boolean)
      const title = t.p(r.result === 'OK' ? 'task.piecesOk' : r.result === 'REJECTED' ? 'task.piecesRejected' : 'task.piecesRework', r.changed)
      toast({ title, description: parts.join(' · ') || undefined })
      void refresh()
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(['task', id], ctx.before)   // back to what the server has
      toast({ title: t('task.cannotRecord'), description: errMsg(e), variant: 'destructive' })
      void refresh()
    },
  })
  // A piece already OK / rejected here, changed from the measure screen (found bad later, or good after all)
  const changeResultMutation = useMutation({
    mutationFn: (v: { pieceId: string; result: 'OK' | 'REJECTED'; reason?: string }) =>
      shopfloorApi.changePieceResult(id, v.pieceId, { result: v.result, reason: v.reason ?? null }),
    onSuccess: (answer, v) => {
      const no = pieces.find((p) => p.id === v.pieceId)?.pieceNo
      if (isQueued(answer)) { toast({ title: `Piece ${no}: saved on the tablet`, description: 'Sent when the network is back' }); return }
      toast({ title: v.result === 'OK' ? `Piece ${no} is now OK` : `Piece ${no} rejected`, description: answer.ncrNo ? t('task.ncrRaised', { ncr: answer.ncrNo }) : undefined })
      void refresh()
      void qc.invalidateQueries({ queryKey: ['measure-sheet', id] })
    },
    onError: (e) => toast({ title: 'Could not change the piece', description: errMsg(e), variant: 'destructive' }),
  })
  const sendTrialMutation = useMutation({
    mutationFn: () => shopfloorApi.sendTrial(id),
    onSuccess: (r) => {
      toast({ title: t('task.sentForApproval'), description: t('task.sentForApprovalHint', { report: r.approvalNo }) })
      refresh()
    },
    onError: (e) => { toast({ title: t('task.cannotSendFirst'), description: errMsg(e), variant: 'destructive' }); refresh() },
  })
  const firstOffMutation = useMutation({
    mutationFn: (pieceId: string) => shopfloorApi.requestFirstOff(id, pieceId),
    onSuccess: () => { toast({ title: t('task.firstOffRequested'), description: t('task.firstOffRequestedHint') }); setSelected([]); refresh() },
    onError: (e) => toast({ title: t('task.cannotRequestFirstOff'), description: errMsg(e), variant: 'destructive' }),
  })

  // ── Loading / error ──
  // ── Keyboard: one key per main action (wired below, once the task is loaded); quiet while a pop-up is open ──
  const keyActions = useRef<Record<string, () => void>>({})
  const [keysOpen, setKeysOpen] = useState(false)
  useHotkeys(Object.fromEntries(['+', '=', 'space', 'm', 's', 'p', 'r', 'f', '?'].map((k) => [k, () => keyActions.current[k]?.()])), true, { skipWhenDialog: true })

  if (isLoading) {
    return (
      <div className="flex min-h-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-700 border-t-primary" />
          <p className="text-muted-foreground">{t('task.loading')}</p>
        </div>
      </div>
    )
  }
  const notFound = isError && (error as { response?: { status?: number } })?.response?.status === 404
  if (!data || notFound) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <AlertCircle className="h-10 w-10 text-red-700" />
        <p className="text-lg font-semibold text-foreground">{notFound ? t('task.notFound') : t('task.loadFailed')}</p>
        <p className="text-sm text-muted-foreground">{errMsg(error)}</p>
        <Button size="lg" className="h-12 bg-muted text-foreground hover:bg-slate-600" onClick={() => navigate('/shopfloor')}>
          <ArrowLeft className="mr-2 h-5 w-5" />{t('task.backToWork')}
        </Button>
      </div>
    )
  }

  const { task, counts, firstOff, operation } = data
  const myEmployeeId = user?.employeeId ?? null
  const supervisor = can('production.edit')
  const assignedToOther = !!task.operator && task.operator.id !== myEmployeeId
  // The job belongs to the machine: any operator signed in here can work it (the server books the work on whoever does it)
  const mayAct = !!myEmployeeId
  const closed = task.status === 'DONE' || task.status === 'CANCELLED'
  const woBlock = WO_BLOCKED[task.woStatus]
  const canAct = mayAct && !closed && !woBlock && !task.isExternal
  const running = task.status === 'IN_PROGRESS'
  const started = running || task.status === 'PAUSED'
  const myQueue = qc.getQueryData<MyQueue>(['my-queue'])
  const myMachineIds = (myQueue?.machines ?? []).map((g) => g.machine?.id).filter((x): x is string => !!x)

  const selNos = selPieces.map((p) => p.pieceNo)
  const anyBusy = startPiecesMutation.isPending || resultMutation.isPending || firstOffMutation.isPending
    || startMutation.isPending || pauseMutation.isPending || resumeMutation.isPending || timerBusy
  const okLocked = !firstOff.cleared

  const remaining = counts.ready + counts.waiting + counts.inProcess + counts.rework + counts.atVendor
  const planned = Math.max(counts.planned, 1)
  const pct = Math.round((counts.ok / planned) * 100)

  // +1 quick action
  // +1: asks how many pieces are done, then records that many OK (pieces in process first, then the next ready ones)
  const doable = [
    ...pieces.filter((p) => p.state === 'IN_PROCESS' && !p.lockedReason),
    ...pieces.filter((p) => STARTABLE.includes(p.state) && !p.lockedReason),
  ]
  const quickPlusOne = () => {
    if (anyBusy) return
    // The piece in the machine (loaded / picked): no question which one — OK / reject it straight away
    const inMachine = pieces.find((p) => p.id === data?.timeline.current?.pieceId && SELECTABLE.includes(p.state) && !p.lockedReason)
      ?? (selPieces.length === 1 ? selPieces[0] : undefined)
    if (inMachine) { setOneDone(inMachine); return }
    if (doable.length) { setDoneOpen(true); return }
    toast({ title: t('task.noPiecesToRecord'), description: t('task.noPiecesToRecordHint') })
  }
  const recordDone = (ids: string[]) => {
    const chosen = pieces.filter((p) => ids.includes(p.id))
    if (!chosen.length) return
    resultMutation.mutate({ ids: chosen.map((p) => p.id), result: 'OK', startFirst: chosen.some((p) => STARTABLE.includes(p.state)) })
    setDoneOpen(false)
    setAskMeasure(chosen)
  }

  const staleStrip = isError && (
    <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-800">
      <AlertCircle className="h-4 w-4 shrink-0" />{t('task.connectionProblem')}
    </div>
  )

  // In-house work (deburring, inspection…) runs without a machine
  const manual = workTypeOf(task) === 'MANUAL'
  const machineText = task.machine ? `${task.machine.code ?? ''} ${task.machine.name ?? ''}`.trim() : task.isExternal ? t('task.outsourced') : manual ? t('home.inHouseNoMachine') : t('task.noMachineYet')

  // ── Outsourced ──
  if (task.isExternal) {
    return (
      <div className="min-h-full bg-background">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <button className="flex h-12 w-12 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => navigate('/shopfloor')}>
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-foreground">{task.itemName ?? data.item.name}</p>
            <p className="truncate text-xs text-muted-foreground">{t('common.op')} {task.sequence} {task.operationName ?? ''} · {machineText}</p>
          </div>
          <TaskStatusBadge status={task.status} />
        </div>
        {staleStrip}
        <div className="space-y-4 p-4">
          <div className="flex items-start gap-3 rounded-2xl border border-violet-200 bg-violet-50 p-5 text-violet-200">
            <Truck className="h-8 w-8 shrink-0 text-violet-700" />
            <div>
              <p className="text-xl font-bold">{t('task.outsourcedTo', { vendor: task.vendor?.name ?? t('task.aVendor') })}</p>
              <p className="mt-1 text-sm text-violet-700">
                {t('task.nothingOnMachine')}
                {task.challanNo ? ` ${t('task.challan', { no: task.challanNo })}` : ''}
                {task.sentAt ? ` ${t('task.sentOn', { date: format(new Date(task.sentAt), 'dd MMM') })}${task.sentQty ? ` (${task.sentQty} ${t('common.pcs')})` : ''}.` : ''}
                {task.expectedReturn ? ` ${t('task.expectedBack', { date: format(new Date(task.expectedReturn), 'dd MMM') })}` : ''}
              </p>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── Controls (for more menu) ──
  function controls(): { primary: React.ReactElement | null; more: MoreAction[] } {
    const more: MoreAction[] = []
    if (closed) return { primary: null, more }
    if (!myEmployeeId) return { primary: null, more }
    if (!onBreak) {
      more.push({ key: 'break', label: t('more.break'), hint: t('more.breakHint'), icon: Coffee, tone: 'sky', onClick: () => setBreakOpen(true) })
    }
    if (task.machine && (started || task.status === 'ASSIGNED')) {
      more.push({ key: 'handover', label: t('more.handover'), hint: t('more.handoverHint'), icon: ArrowRightLeft, onClick: () => setHandoverOpen(true) })
    }
    // Shift over, job not finished: it stays paused on the machine — the next shift's operator continues it there
    if (task.machine && (task.status === 'IN_PROGRESS' || task.status === 'PAUSED')) {
      more.push({
        key: 'endShift', label: 'End shift', hint: 'Leave the job on the machine for the next shift', icon: LogOut, disabled: endShiftMutation.isPending,
        onClick: () => { void confirmAction('End your shift? The job stays paused on this machine and the next operator continues it.').then((ok) => { if (ok) endShiftMutation.mutate() }) },
      })
    }
    if (task.status === 'IN_PROGRESS') {
      more.push({ key: 'breakdown', label: t('more.breakdown'), hint: t('more.breakdownHint'), icon: AlertOctagon, tone: 'red', disabled: pauseMutation.isPending, onClick: () => { setPauseReason('BREAKDOWN'); setPauseOpen(true) } })
      more.push({ key: 'urgent', label: t('more.urgent'), hint: t('more.urgentHint'), icon: OctagonX, tone: 'red', disabled: pauseMutation.isPending, onClick: () => setUrgentOpen(true) })
      if (supervisor && task.machine) {
        more.push({ key: 'p1', label: t('more.p1'), hint: t('more.p1Hint'), icon: Zap, tone: 'red', onClick: () => setPreemptOpen(true) })
      }
    }
    if ((task.status === 'OPEN' || task.status === 'ASSIGNED') && task.machine) {
      more.push({ key: 'machine', label: t('more.machine'), hint: t('more.machineHint'), icon: Cpu, disabled: !!woBlock || startMutation.isPending, onClick: () => setMachineOpen(true) })
    }
    return { primary: null, more }
  }

  const { more } = controls()

  // ── COUNT VERIFICATION SCREEN (Screen 2) ──
  if (task.status === 'PAUSED' && !countVerified && !pausedHere) {
    const left = counts.planned - counts.ok
    return (
      <div className="min-h-full bg-background">
        {/* Header */}
        <div className="border-b border-border px-4 py-4">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t('count.continueWork')}</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">{t('count.pickUp')}</h1>
        </div>

        <div className="space-y-4 p-4">
          {/* Job card */}
          <div className="rounded-2xl border-2 border-border bg-card p-4 shadow-sm">
            <div className="mb-2 flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-muted-foreground">{task.taskNo}</span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">{t('status.running')}</span>
            </div>
            <p className="text-xl font-bold text-foreground">{task.itemName ?? data.item.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('common.op')} {task.sequence}{task.operationName ? ` · ${task.operationName}` : ''}</p>
          </div>

          {/* 3 stat boxes */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-emerald-50 p-4 text-center">
              <p className="text-3xl font-bold tabular-nums text-emerald-600">{counts.ok}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-emerald-600">{t('count.done')}</p>
            </div>
            <div className="rounded-2xl bg-indigo-50 p-4 text-center">
              <p className="text-3xl font-bold tabular-nums text-indigo-600">{left}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-indigo-600">{t('count.left')}</p>
            </div>
            <div className="rounded-2xl bg-muted p-4 text-center">
              <p className="text-3xl font-bold tabular-nums text-foreground">{counts.rejected}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('count.rejected')}</p>
            </div>
          </div>

          {/* Progress bar */}
          <div>
            <div className="mb-1 flex items-center justify-between text-sm">
              <div className="h-3 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
              </div>
              <span className="ml-3 shrink-0 font-semibold text-muted-foreground">{t('count.pctOf', { pct, n: counts.planned })}</span>
            </div>
          </div>

          {/* Warning card */}
          <div className="flex items-start gap-3 rounded-2xl border-2 border-amber-200 bg-amber-50 p-4">
            <span className="text-xl">⚠️</span>
            <div>
              <p className="font-bold text-amber-900">{t('count.checkFirst')}</p>
              <p className="mt-1 text-sm text-amber-700">{t('count.systemShows', { n: counts.ok })}</p>
            </div>
          </div>

          {/* Checkbox */}
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-card p-4">
            <input
              type="checkbox"
              checked={countChecked}
              onChange={(e) => setCountChecked(e.target.checked)}
              className="h-5 w-5 rounded accent-emerald-600"
            />
            <span className="font-medium text-foreground">{t('count.matches')}</span>
          </label>

          {/* Continue button */}
          <button
            type="button"
            disabled={!countChecked}
            onClick={() => setCountVerified(true)}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-bold text-white transition-all hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground">
            <Clipboard className="h-5 w-5" />
            {countChecked ? t('count.continue') : t('count.confirmFirst')}
          </button>

          <button
            type="button"
            onClick={() => navigate('/shopfloor')}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> {t('task.backToWork')}
          </button>
        </div>

        {/* Dialogs */}
        <AllDialogs />
      </div>
    )
  }

  // ── JOB DONE SCREEN ──
  if ((task.status as string) === 'DONE' || (task.status as string) === 'COMPLETED') {
    const firstName = user?.name?.split(' ')[0] ?? t('home.operator')
    const machineInitials = task.machine?.code?.slice(0, 2).toUpperCase() ?? (manual ? 'IH' : 'M')
    return (
      <div className="fixed inset-0 flex flex-col bg-background overflow-hidden">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-background text-sm font-black text-foreground">{machineInitials}</div>
            <div className="leading-tight">
              <p className="text-sm font-bold text-foreground">{task.machine?.name ?? (manual ? t('done.inHouseWork') : t('done.machine'))}</p>
              {task.machine?.code && <p className="text-xs text-muted-foreground">{task.machine.code}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" strokeWidth={2.5} />
            <span className="text-xs font-semibold text-emerald-700">{t('done.complete', { task: task.taskNo })}</span>
          </div>
          <div className="w-20" />
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-8">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-50">
            <CheckCircle2 className="h-10 w-10 text-emerald-500" strokeWidth={1.5} />
          </div>
          <div className="text-center">
            <p className="text-3xl font-bold text-foreground">{t('done.title')}</p>
            <p className="mt-1 text-lg text-muted-foreground">{t('done.niceWork', { name: firstName })}</p>
          </div>

          {/* Stats */}
          <div className="w-full max-w-sm rounded-2xl border border-border bg-muted/50 p-4">
            <div className="grid grid-cols-3 gap-4 text-center">
              <div>
                <p className="text-2xl font-bold text-foreground">{counts.ok}</p>
                <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('done.piecesMade')}</p>
              </div>
              <div className="border-x border-border">
                <p className="text-2xl font-bold text-foreground">{(() => {
                  const cycMin = operation?.cycleTimeMin ? parseFloat(String(operation.cycleTimeMin)) : null
                  if (!cycMin || !counts.ok) return '—'
                  const totalSec = Math.round(cycMin * 60 * counts.ok)
                  const avgSec = Math.round(totalSec / counts.ok)
                  return `${avgSec}s`
                })()}</p>
                <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('done.avgCycle')}</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{counts.planned}</p>
                <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('done.totalPlan')}</p>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex w-full max-w-sm flex-col gap-3">
            <button
              type="button"
              onClick={() => navigate('/shopfloor')}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-background text-base font-bold text-foreground hover:bg-card transition-colors">
              <Play className="h-5 w-5" />
              {t('done.startNext')}
            </button>
            <button
              type="button"
              onClick={() => void logout?.()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border text-sm font-semibold text-muted-foreground hover:bg-accent/50 transition-colors">
              <LogOut className="h-4 w-4" />
              {t('done.clockOut')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── PAUSED SCREEN (OpeEye style) ──
  if (task.status === 'PAUSED' && countVerified && !pausedHere) {
    const stoppedAt = data.timeline.current?.startedAt
    return (
      <div className="fixed inset-0 flex flex-col bg-background overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <button className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            onClick={() => navigate('/shopfloor')}>
            <ArrowLeft className="h-4 w-4" />
          </button>
          <span className="hidden min-w-0 truncate font-mono text-sm font-semibold text-foreground sm:inline">{machineText}</span>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">⏸ {t('status.paused')}</span>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-amber-50 border border-amber-200">
            <Pause className="h-10 w-10 text-amber-800" />
          </div>
          <div>
            <p className="text-3xl font-bold text-foreground">{t('paused.title')}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {stoppedAt ? t('paused.stoppedAt', { time: format(new Date(stoppedAt), 'HH:mm') }) : t('paused.stoppedNow')}
            </p>
          </div>

          {/* Resume button */}
          <button
            type="button"
            disabled={!canAct || resumeMutation.isPending || !!woBlock}
            onClick={() => resumeMutation.mutate()}
            className="flex h-16 w-full max-w-sm items-center justify-center gap-3 rounded-2xl bg-emerald-600 text-lg font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors">
            <Play className="h-6 w-6" />
            {resumeMutation.isPending ? t('common.resuming') : t('common.resume')}
          </button>

          {/* Secondary actions */}
          <div className="flex w-full max-w-sm flex-col gap-2">
            {canAct && (
              <button
                type="button"
                onClick={() => setFinishOpen(true)}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-muted transition-colors">
                <Square className="h-4 w-4" />
                {t('task.finishJob')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors">
              <MoreHorizontal className="h-4 w-4" />
              {t('task.moreOptions')}
            </button>
          </div>
        </div>

        <AllDialogs />
      </div>
    )
  }

  // ── MAIN EXECUTION SCREEN (Screen 3) ──

  // QC check needed
  const qcDue = firstOff.status === 'REQUESTED' || firstOff.status === 'PENDING'

  // Break strip
  const breakStrip = onBreak && (
    <div className="flex items-center justify-between gap-3 border-b border-sky-300/30 bg-sky-50 px-4 py-3">
      <div>
        <p className="flex items-center gap-2 font-bold text-sky-700"><Coffee className="h-5 w-5" />{t('break.onBreak', { kind: hasKey(`break.type.${onBreak.breakType}`) ? t(`break.type.${onBreak.breakType}` as MessageKey) : onBreak.breakType.toLowerCase() })}</p>
        <p className="text-xs text-sky-700">{t('break.since', { time: format(new Date(onBreak.startedAt), 'HH:mm') })} · {onBreak.machineRunning ? t('break.machineKeepsRunning') : t('break.machineStopped')}</p>
      </div>
      <button
        className="flex h-11 shrink-0 items-center gap-2 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800 disabled:opacity-50"
        disabled={endBreakMutation.isPending}
        onClick={() => endBreakMutation.mutate()}>
        {endBreakMutation.isPending ? t('break.ending') : t('break.end')}
      </button>
    </div>
  )

  // The keys of this screen (also listed in the "?" window)
  const canStart = (task.status === 'OPEN' || task.status === 'ASSIGNED') && canAct && !woBlock && !task.heldAt
  keyActions.current = {
    '+': () => { if (canAct && started) quickPlusOne() },
    '=': () => { if (canAct && started) quickPlusOne() },
    space: () => { if (canAct && started) quickPlusOne() },
    m: () => setMeasureOpen(true),
    s: () => {
      if (!canStart) return
      if (task.machine || manual) startMutation.mutate(undefined)
      else setMachineOpen(true)
    },
    p: () => { if (canAct && running) { setPauseReason(''); setPauseOpen(true) } },
    r: () => { if (canAct && task.status === 'PAUSED') resumeMutation.mutate() },
    f: () => { if (canAct && started && !woBlock) setFinishOpen(true) },
    '?': () => setKeysOpen(true),
  }

  const statusBadge = (
    <span className={cn(
      'shrink-0 rounded-full px-2 py-0.5 text-xs font-bold',
      running ? 'bg-emerald-100 text-emerald-700' : task.status === 'PAUSED' ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground',
    )}>
      {running ? `● ${t('status.running')}` : task.status === 'PAUSED' ? `⏸ ${t('status.paused')}` : t(`taskStatus.${task.status}`)}
    </span>
  )
  // The piece in the machine: the one the running timer is on, else the one picked on the screen
  const loadedPiece = pieces.find((p) => p.id === data.timeline.current?.pieceId) ?? (selPieces.length === 1 ? selPieces[0] : null)
  // Finish the job — whenever the operator decides it is done
  const finishButton = started && canAct ? (
    <button type="button" disabled={!!woBlock} onClick={() => setFinishOpen(true)}
      className={cn('flex h-14 shrink-0 items-center gap-2 rounded-lg px-5 text-base font-bold transition-colors disabled:opacity-50',
        remaining === 0 ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border-2 border-emerald-600 text-emerald-700 hover:bg-emerald-50')}>
      <CheckCircle2 className="h-5 w-5" />{t('task.finishJobShort')}
    </button>
  ) : null
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[hsl(var(--page))]">
      {/* ── Two header rows on one set of columns (HEADER_GRID): the job, then its facts ── */}
      <div className="shrink-0 border-b border-border bg-card">
        <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2', HEADER_GRID)}>
          <div className="flex min-w-0 items-center gap-4 lg:pr-5">
            <button className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t('task.backToWork')} onClick={() => navigate('/shopfloor')}>
              <ArrowLeft className="h-5 w-5" />
            </button>
            {/* Machine and status are in the top header (OperatorLayout); on a desktop without that slot they sit here */}
            {headerSlot && createPortal(
              <span className="flex min-w-0 items-center gap-2">
                {!tabletMachine && <span className="truncate font-mono text-sm font-semibold text-foreground">{machineText}</span>}
                {statusBadge}
              </span>, headerSlot)}
            {!headerSlot && <><span className="font-mono text-sm font-semibold text-foreground">{machineText}</span>{statusBadge}</>}
            <div className="min-w-0">
              <p className="text-2xs font-bold uppercase tracking-widest text-muted-foreground">{t('task.job')}</p>
              <p className="truncate text-xl font-extrabold leading-tight text-foreground" title={`${task.taskNo} · ${task.itemName ?? data.item.name}`}>{task.taskNo} · {task.itemName ?? data.item.name}</p>
            </div>
          </div>
          {/* Part · customer part · drawing · lot · setup: label over value, one column each (a missing one shows a dash) */}
          {(() => {
            const refs = Object.fromEntries(itemRefParts({ ...data.item, drawingNo: data.item.drawingNo ?? operation?.drawingNo }))
            const cols: [string, string | null][] = [
              ['Part', refs.Part ?? null], ['Customer', refs.Cust ?? null], ['Drawing', refs.Drg ?? refs.Rev ?? null], ['Lot', task.lotNo ?? null],
              ['Setup', `${t('common.op')} ${task.sequence}${task.operationName ? ` · ${task.operationName}` : ''}`],
            ]
            return cols.map(([label, value]) => (
              <div key={label} className="min-w-0 border-l border-border pl-5">
                <p className="text-2xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
                <p className={cn('truncate font-mono text-lg font-bold leading-tight', !value && 'text-muted-foreground')} title={value ?? undefined}>{value ?? '—'}</p>
              </div>
            ))
          })()}
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            {loadedPiece && <span className="mr-auto rounded-lg bg-primary/10 px-3 py-1 font-mono text-base font-bold text-primary">Piece {loadedPiece.pieceNo}</span>}
            <button type="button" title={`${t('keys.title')} (?)`} aria-label={t('keys.title')} onClick={() => setKeysOpen(true)}
              className="hidden h-12 w-12 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground md:flex">
              <Keyboard className="h-5 w-5" />
            </button>
            <button className="flex h-12 w-12 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t('common.refresh')} title={t('common.refresh')} onClick={() => void qc.invalidateQueries({ queryKey: ['task', id] })}>
              <RotateCcw className="h-5 w-5" />
            </button>
            <button className="hidden h-12 w-12 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:flex"
              aria-label={t('task.fullScreen')} title={t('task.fullScreen')} onClick={() => { try { void document.documentElement.requestFullscreen() } catch { /* ignore */ } }}>
              <Maximize2 className="h-5 w-5" />
            </button>
            <span className="min-w-14 text-right font-mono text-lg font-bold tabular-nums text-foreground">{format(new Date(), 'HH:mm')}</span>
          </div>
        </div>
        <div className="border-t border-border px-3 py-2">
          {operation ? (
            <JobFacts operation={operation} drawingNo={data.item.drawingNo} compact header trailing={finishButton} />
          ) : <div className="flex justify-end">{finishButton}</div>}
        </div>
      </div>

      {staleStrip}
      {breakStrip}

      {/* ── Body: three columns on a tablet / desktop (work · log a change · stop), one column on a phone ── */}
      <div className={cn('grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:overflow-hidden',
        // Two rows shared by all columns: the cards of different columns start and end on the same lines
        'lg:grid-rows-[minmax(0,1fr)_auto]',
        stopOpen ? 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(15rem,20rem)]' : 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_6rem]')}>
        {/* ── Column A, row 1: count and work timers ── */}
        <div className="order-1 flex min-w-0 flex-col gap-3 lg:col-start-1 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
          {/* Count: big labelled numbers and the bar */}
          {(() => {
            const pcHr = targetPiecesPerHour(operation)
            const label = 'text-xs font-bold uppercase tracking-wide text-muted-foreground'
            const big = 'text-4xl font-black tabular-nums leading-none xl:text-5xl'
            return (
              <div className="rounded-xl border border-border bg-card p-4">
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  <div><p className={label}>Done</p><p className={big}>{counts.ok}<span className="text-lg font-semibold text-muted-foreground"> / {counts.planned}</span></p></div>
                  <div><p className={label}>Left to make</p><p className={cn(big, remaining === 0 && 'text-emerald-600')}>{remaining}</p></div>
                  <div><p className={label}>Rejected</p><p className={cn(big, counts.rejected > 0 && 'text-red-700')}>{counts.rejected}</p></div>
                  <div><p className={label} title="Pieces per hour: cycle + load + unload + measuring time of one piece">Target speed</p><p className={big}>{pcHr ?? '—'}<span className="text-base font-semibold text-muted-foreground"> pcs / h</span></p></div>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <div className="h-4 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} /></div>
                  <span className="text-sm font-bold tabular-nums text-muted-foreground">{pct}% done</span>
                </div>
              </div>
            )
          })()}

          {/* Work timers: what the operator is doing now (Setup · Load · Cycle · Unload · QC · Tool), else idle */}
          <div className="flex flex-col rounded-xl border border-border bg-card p-4 lg:flex-1">
            <TaskTimers
              variant="strip"
              grid
              timers={workTimers}
              taskId={task.id}
              timeline={data.timeline}
              started={started}
              piece={selPieces.length === 1 ? selPieces[0] : (pieces.find((p) => p.id === data.timeline.current?.pieceId) ?? quickPiece(pieces) ?? null)}
              canAct={canAct}
              canStop={mayAct && !closed}
              hasMachine={!!task.machine || manual}
              idleSince={task.startedAt}
              loadPieces={pieces.filter((p) => SELECTABLE.includes(p.state) && !p.lockedReason)}
              onPiecePicked={(p) => setSelected([p.id])}
              onChanged={() => void qc.invalidateQueries({ queryKey: ['task', id] })}
              planned={plannedTimes(data.operation)}
            />
          </div>
        </div>

        {/* ── Column A, row 2: piece done (big) with Measure beside it; once every piece is done it says so (Finish job is in the header) ── */}
          <div className="order-2 grid min-h-40 grid-cols-[2fr_1fr] gap-3 lg:col-start-1 lg:row-start-2">
            {started && remaining === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl bg-emerald-600 px-4 py-3 text-center text-white">
                <CheckCircle2 className="h-9 w-9" />
                <p className="mt-1 text-xl font-black">{t('task.allDone', { n: counts.planned })}</p>
                <p className="text-sm font-semibold opacity-90">{t('task.tapFinish')}</p>
              </div>
            ) : (
              <button
                type="button"
                aria-busy={resultMutation.isPending}
                disabled={!canAct || !started || okLocked || anyBusy}
                onClick={quickPlusOne}
                className="flex flex-col items-center justify-center rounded-2xl bg-primary px-4 py-3 text-center shadow transition-all hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.99]">
                <p className="text-6xl font-black leading-none text-primary-foreground xl:text-7xl">+1</p>
                <p aria-live="polite" className="mt-2 text-xl font-bold text-primary-foreground">{resultMutation.isPending ? t('common.saving') : t('task.pieceDone')}</p>
                {okLocked && <p className="mt-1 flex items-center gap-1 text-sm text-primary-foreground"><Lock className="h-4 w-4" />{t('task.firstOffPending')}</p>}
              </button>
            )}
            <button type="button" onClick={() => setMeasureOpen(true)}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-primary/30 bg-primary/5 px-2 text-center font-bold text-primary transition-colors hover:bg-primary/10">
              <Ruler className="h-9 w-9" /><span className="text-lg leading-tight">{t('task.measure')}</span>
            </button>
          </div>

        {/* ── Column B, row 1: notices and log a change ── */}
        <div className="order-3 flex min-w-0 flex-col gap-3 lg:col-start-2 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
          {/* Notices */}
          {assignedToOther && (
            <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>Started by <b>{task.operator?.name ?? 'another operator'}</b>. When you carry on, your work is booked on you; theirs stays booked on them.</p>
            </div>
          )}
          {!myEmployeeId && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{t('task.notLinked')}</p>
            </div>
          )}
          {woBlock && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{t(woBlock, { wo: task.woNo })}</p>
            </div>
          )}
          {waitingForConnection && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">
              {t('task.waitingConnection')}
            </div>
          )}

          {/* QC check alert */}
          {qcDue && (
            <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
              <AlertCircle className="h-5 w-5 shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-amber-900">{t('task.qcDue')}</p>
                {firstOff.at && <p className="text-xs text-amber-700">{t('task.lastOkAt', { time: format(new Date(firstOff.at), 'hh:mm aa') })}</p>}
              </div>
              <button type="button" className="shrink-0 rounded-lg bg-amber-600 px-3 py-2 text-sm font-bold text-white hover:bg-amber-700"
                onClick={() => setMeasureOpen(true)}>
                {t('task.measureBtn')} &gt;
              </button>
            </div>
          )}

          {/* Trial batch / first-off */}
          {data.trial && data.trial.status !== 'NOT_REQUIRED' ? (
            <TrialBanner trial={data.trial} running={running} canAct={canAct} pending={sendTrialMutation.isPending} onSend={() => sendTrialMutation.mutate()} />
          ) : (
            <FirstOffBanner
              firstOff={firstOff}
              taskStatus={task.status}
              selected={selPieces}
              pieces={pieces}
              canAct={canAct}
              pending={firstOffMutation.isPending}
              onRequest={(pieceId) => firstOffMutation.mutate(pieceId)}
              onMeasure={(pieceId) => { setMeasurePiece(pieceId); setMeasureOpen(true) }}
              onSelfApprove={can('shopfloor.approve_own_setup') ? (pieceId) => selfApproveMutation.mutate(pieceId) : undefined}
              selfApproving={selfApproveMutation.isPending}
            />
          )}

          {/* Log a change: corner / insert / tool change come off the tool crib stock; fluid / oil is logged as a note */}
          <div className="flex flex-col rounded-xl border border-border bg-card p-4 lg:min-h-48 lg:flex-1">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Log a change</p>
            <div className="grid flex-1 grid-cols-2 auto-rows-fr gap-2">
              {([['CORNER', 'Corner change', 'Index to a new edge'], ['INSERT', 'Insert change', 'Insert and reason'], ['TOOL', 'Tool change', 'Which tool and why']] as const).map(([k, label, hint]) => (
                <button key={k} type="button" disabled={!canAct || !task.machine} onClick={() => setToolChange(k)}
                  title={!task.machine ? 'The job is not on a machine yet' : undefined}
                  className="flex min-h-20 flex-col items-center justify-center gap-0.5 rounded-xl border-2 border-border bg-card px-2 text-center font-bold text-foreground hover:bg-muted disabled:opacity-40">
                  <span className="flex items-center gap-1.5 text-base"><Wrench className="h-4 w-4 shrink-0" />{label}</span>
                  <span className="text-xs font-medium text-muted-foreground">{hint}</span>
                </button>
              ))}
              <button type="button" onClick={() => setFluidOilOpen(true)}
                className="flex min-h-20 flex-col items-center justify-center gap-0.5 rounded-xl border-2 border-border bg-card px-2 text-center font-bold text-foreground hover:bg-muted">
                <span className="flex items-center gap-1.5 text-base"><Droplets className="h-4 w-4 shrink-0" />{t('task.fluidOil')}</span>
                <span className="text-xs font-medium text-muted-foreground">Top-up or change</span>
              </button>
            </div>
          </div>
        </div>

        {/* ── Column B, row 2: recent events (the last timers booked on this job) ── */}
          {data.timeline.recent.length > 0 && (
            <div className="order-4 min-w-0 rounded-xl border border-border bg-card p-4 lg:col-start-2 lg:row-start-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Recent events</p>
                <button type="button" aria-expanded={eventsOpen} onClick={() => setEventsOpen((v) => !v)}
                  className="flex h-11 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                  {eventsOpen ? <><ChevronUp className="h-4 w-4" />Collapse</> : <><ChevronDown className="h-4 w-4" />Expand</>}
                </button>
              </div>
              <ul className="divide-y divide-border text-sm">
                {data.timeline.recent.slice(0, eventsOpen ? 5 : 1).map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate">
                      <span className="mr-2 font-mono text-xs text-muted-foreground">{format(new Date(l.startedAt), 'HH:mm')}</span>
                      <span className={cn(l.running && 'font-semibold text-emerald-700')}>{ACTIVITY_LABEL[l.activity]}{l.serialNo ? ` · ${l.serialNo}` : ''}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{l.running ? 'running' : clock(l.seconds)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

        {/* ── Column C (both rows): stop the machine, break, hand over, urgent stop ── */}
        <div className="order-5 flex min-w-0 flex-col gap-3 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
          {/* Folded: a narrow strip with Stop machine (opens the reasons), Break and Urgent stop */}
          {!stopOpen && (
            <div className="hidden min-h-0 flex-1 flex-col gap-2 lg:flex">
              <button type="button" onClick={() => setStopOpen(true)}
                aria-expanded={false} aria-label="Expand the stop panel"
                className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border-2 border-red-300 bg-red-50 p-0 font-black uppercase tracking-wide text-red-800 hover:bg-red-100">
                <ChevronLeft className="h-5 w-5 shrink-0" />
                <span className="[writing-mode:vertical-rl]">{task.status === 'PAUSED' ? 'Machine stopped' : 'Stop machine'}</span>
              </button>
              {more.filter((x) => x.key === 'break' || x.key === 'urgent').map((x) => (
                <button key={x.key} type="button" disabled={x.disabled} onClick={x.onClick} title={x.hint} aria-label={x.label}
                  className={cn('flex min-h-16 items-center justify-center rounded-xl border-2 px-1 text-xs font-bold disabled:opacity-40',
                    x.key === 'urgent' ? 'border-red-900 bg-red-700 text-white hover:bg-red-800' : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100')}>
                  {x.key === 'urgent' ? 'URGENT STOP' : x.label}
                </button>
              ))}
            </div>
          )}
          <div className={cn('flex min-w-0 flex-col gap-3 [&>*]:shrink-0', !stopOpen && 'lg:hidden')}>
          {/* Machine stop: one tap on the reason stops the clock; Start machine carries on */}
          {task.status === 'PAUSED' ? (
            <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-center">
              <div className="flex items-center justify-between gap-2"><p className="text-lg font-bold text-amber-900">Machine stopped</p><button type="button" aria-expanded={stopOpen} aria-label="Collapse the stop panel" onClick={() => setStopOpen(false)}
                  className="-my-1 hidden h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground lg:flex">Collapse<ChevronRight className="h-4 w-4" /></button></div>
              <button type="button" disabled={!canAct || resumeMutation.isPending || !!woBlock} onClick={() => resumeMutation.mutate()}
                className="flex h-16 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xl font-black text-white hover:bg-emerald-700 disabled:opacity-50">
                <Play className="h-6 w-6" />{resumeMutation.isPending ? t('common.resuming') : 'Start machine'}
              </button>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-red-200 bg-red-50 p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="text-lg font-black uppercase leading-tight text-red-800">Stop machine</p>
                <p className="mb-2 text-xs font-medium text-red-800">Tap the reason. The clock stops at once.</p></div>
                <button type="button" aria-expanded={stopOpen} aria-label="Collapse the stop panel" onClick={() => setStopOpen(false)}
                  className="-my-1 hidden h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground lg:flex">Collapse<ChevronRight className="h-4 w-4" /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {pauseReasons.map((r) => (
                  <button key={r.label} type="button" disabled={!canAct || !running || pauseMutation.isPending}
                    onClick={() => { setPausedHere(true); pauseMutation.mutate({ reason: r.category, notes: r.label }) }}
                    className={cn('min-h-14 rounded-lg border px-1 text-sm font-bold leading-tight transition-colors disabled:opacity-40', reasonTone(r))}>
                    {pauseMutation.isPending && pauseMutation.variables?.notes === r.label ? t('common.saving') : r.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Break, hand over, end shift, machine … (breakdown is one of the reasons above; urgent stop is last, in red) */}
          {(() => {
            const rest = more.filter((x) => x.key !== 'breakdown' && x.key !== 'urgent')
            const urgent = more.find((x) => x.key === 'urgent')
            const tone = (x: MoreAction) => x.tone === 'red' ? 'border-red-300 text-red-700 hover:bg-red-50' : x.tone === 'sky' ? 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100' : 'border-border bg-card text-foreground hover:bg-muted'
            return (
              <>
                {rest.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {rest.map((x) => {
                      const Icon = x.icon
                      return (
                        <button key={x.key} type="button" disabled={x.disabled} onClick={x.onClick} title={x.hint}
                          className={cn('flex min-h-14 items-center justify-center gap-1.5 rounded-xl border-2 px-2 text-sm font-bold disabled:opacity-40', tone(x), x.tone === 'sky' && 'col-span-2 min-h-16 text-base')}>
                          <Icon className="h-5 w-5 shrink-0" /><span className="truncate">{x.label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
                {urgent && (
                  <button type="button" disabled={urgent.disabled} onClick={urgent.onClick} title={urgent.hint}
                    className="flex min-h-20 items-center justify-center gap-2 rounded-xl border-2 border-red-900 bg-red-700 px-2 text-xl font-black uppercase text-white hover:bg-red-800 disabled:opacity-40">
                    <OctagonX className="h-6 w-6 shrink-0" />{urgent.label}
                  </button>
                )}
              </>
            )
          })()}

          {/* Start task (if not started) */}
          {(task.status === 'OPEN' || task.status === 'ASSIGNED') && canAct && (
            <button
              type="button"
              disabled={!!woBlock || !!task.heldAt || startMutation.isPending}
              onClick={() => (task.machine || manual ? startMutation.mutate(undefined) : setMachineOpen(true))}
              className="flex min-h-16 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-lg font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50">
              <Play className="h-5 w-5" />
              {startMutation.isPending ? t('common.starting') : task.heldAt ? `${t('home.onHold')}${task.holdReason ? ` — ${task.holdReason}` : ''}` : t('task.startTask')}
            </button>
          )}
          </div>
        </div>
      </div>


      <Modal open={keysOpen} onOpenChange={setKeysOpen} size="sm" title={t('keys.title')}>
        <div className="space-y-3 text-sm">
          {([
            [t('keys.jobScreen'), [['+  /  Space', t('keys.piecesDone')], ['M', t('task.measure')], ['S', t('keys.startJob')], ['P', t('task.pause')], ['R', t('common.resume')], ['F', t('task.finishJob')], ['1 – 9', t('keys.timers')], ['?', t('keys.thisList')]]],
            [t('keys.piecesDone'), [['0 – 9', t('keys.pickPiece')], ['A', t('keys.allLeft')], ['Enter', t('common.done')], ['Esc', t('common.close')]]],
            [t('keys.measure'), [['0–9  .  −', t('keys.typeReading')], ['Backspace', t('common.delete')], ['Enter  /  →', t('keys.nextDim')], ['←', t('keys.prevDim')], ['[  ]  /  PgUp PgDn', t('keys.prevNextPiece')], ['N', t('keys.nominal')], ['O', t('keys.pieceOk')], ['Esc', t('common.close')]]],
          ] as [string, [string, string][]][]).map(([group, rows]) => (
            <div key={group}>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">{group}</p>
              <div className="divide-y rounded-lg border">
                {rows.map(([k, what]) => (
                  <div key={k} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span>{what}</span><kbd className="shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold">{k}</kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>
      <Modal open={!!oneDone} onOpenChange={(o) => { if (!o) setOneDone(null) }}
        title={oneDone ? `Piece ${oneDone.pieceNo} — done?` : ''}
        description={oneDone ? `${oneDone.serialNo} · the piece in the machine` : undefined}>
        {oneDone && (
          <div className="space-y-2">
            <button type="button" autoFocus disabled={okLocked || resultMutation.isPending}
              onClick={() => { const p = oneDone; setOneDone(null); recordDone([p.id]) }}
              className="flex h-16 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xl font-black text-white disabled:opacity-40">
              <CheckCircle2 className="h-6 w-6" />Piece {oneDone.pieceNo} OK
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { const p = oneDone; setOneDone(null); setSelected([p.id]); setRejectOpen(true) }}
                className="flex h-14 items-center justify-center gap-1.5 rounded-xl border-2 border-red-500 font-bold text-red-700">
                <AlertOctagon className="h-5 w-5" />Reject
              </button>
              <button type="button" onClick={() => { const p = oneDone; setOneDone(null); setMeasurePiece(p.id); setMeasureOpen(true) }}
                className="flex h-14 items-center justify-center gap-1.5 rounded-xl border-2 font-bold">
                <Ruler className="h-5 w-5" />Measure first
              </button>
            </div>
            <button type="button" onClick={() => { setOneDone(null); setDoneOpen(true) }}
              className="h-11 w-full rounded-xl text-sm font-semibold text-muted-foreground hover:bg-muted">Another piece / several pieces…</button>
          </div>
        )}
      </Modal>
      <Modal open={askMeasure.length > 0} onOpenChange={(o) => { if (!o) setAskMeasure([]) }}
        title={askMeasure.length === 1 ? `Piece ${askMeasure[0].pieceNo} done — enter its measurements?` : `${askMeasure.length} pieces done — enter measurements?`}
        description="You can also do it later: Measure → tap the piece number."
        footer={(
          <>
            <Button variant="outline" size="lg" onClick={() => setAskMeasure([])}>Skip for now</Button>
            <Button size="lg" autoFocus onClick={() => { setMeasurePiece(askMeasure[0].id); setAskMeasure([]); setMeasureOpen(true) }}>
              <Ruler className="mr-2 h-5 w-5" />Enter measurements
            </Button>
          </>
        )}>
        {askMeasure.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {askMeasure.map((p) => (
              <button key={p.id} type="button" onClick={() => { setMeasurePiece(p.id); setAskMeasure([]); setMeasureOpen(true) }}
                className="h-14 min-w-14 rounded-lg border-2 px-3 text-lg font-black tabular-nums hover:bg-muted">{p.pieceNo}</button>
            ))}
          </div>
        )}
      </Modal>
      <PiecesDoneDialog taskId={task.id} open={doneOpen} onOpenChange={setDoneOpen} pieces={pieces} pending={resultMutation.isPending} onSave={recordDone}
        onReject={(ids) => { setDoneOpen(false); setSelected(ids); setRejectOpen(true) }} />
      <MeasureDialog
        taskId={task.id}
        open={measureOpen}
        onOpenChange={(o) => { setMeasureOpen(o); if (!o) setMeasurePiece(null) }}
        pieceId={measurePiece ?? selPieces[0]?.id ?? data.timeline.current?.pieceId ?? null}
        canRecord={canAct && started}
        onOk={(pid) => resultMutation.mutate({ ids: [pid], result: 'OK', startFirst: pieces.find((p) => p.id === pid)?.state === 'READY' })}
        onReject={(pid, reason) => resultMutation.mutate({ ids: [pid], result: 'REJECTED', reason, startFirst: false })}
        onRework={(pid, reason) => resultMutation.mutate({ ids: [pid], result: 'REWORK', reason, startFirst: pieces.find((p) => p.id === pid)?.state === 'READY' })}
        onChangeResult={(pid, result, reason) => changeResultMutation.mutate({ pieceId: pid, result, reason })}
        canSelfApprove={can('shopfloor.approve_own_setup')}
        setupOpen={!['APPROVED', 'OVERRIDDEN', 'REUSED', 'NOT_REQUIRED'].includes(firstOff.status)}
        onSelfApproved={() => void qc.invalidateQueries({ queryKey: ['task', id] })}
        pieceStates={Object.fromEntries(pieces.map((p) => [p.id, p.state]))}
      />
      <AllDialogs />
    </div>
  )

  // Inner component for all dialogs (avoids repetition)
  function AllDialogs() {
    return (
      <>
        <MachinePickerDialog
          open={machineOpen}
          onOpenChange={setMachineOpen}
          machineType={task.machineType}
          preferredIds={myMachineIds}
          title={t('task.startOnWhich', { task: task.taskNo })}
          confirmLabel={t('task.startTask')}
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
        <Modal open={moreOpen} onOpenChange={setMoreOpen} size="md" title={t('more.title')}>
          <div className="space-y-2">
            {more.map((a) => {
              const Icon = a.icon
              return (
                <button key={a.key} type="button" disabled={a.disabled}
                  onClick={() => { setMoreOpen(false); window.setTimeout(a.onClick, 80) }}
                  className={cn('flex w-full items-center gap-3 rounded-xl border-2 p-3 text-left disabled:opacity-40',
                    a.tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : a.tone === 'sky' ? 'border-sky-300 bg-sky-50 text-sky-900' : 'border-border bg-card text-foreground')}>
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
        <ToolChangeDialog open={!!toolChange} onOpenChange={(o) => { if (!o) setToolChange(null) }} taskId={id} type={toolChange ?? 'CORNER'} />
        <FluidOilDialog open={fluidOilOpen} onClose={() => setFluidOilOpen(false)} />
      </>
    )
  }

  function FluidOilDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [bottles, setBottles] = useState(1)
    const [notes, setNotes] = useState('')

    const mutation = useMutation({
      mutationFn: async () => {
        const notesText = `Coolant/oil: ${bottles} bottle${bottles > 1 ? 's' : ''}${notes ? '. ' + notes : ''}`
        await shopfloorApi.startTaskActivity(id, { activity: 'OTHER', notes: notesText })
        await shopfloorApi.stopTaskActivity(id, {})
      },
      onSuccess: () => {
        toast({ title: t('fluid.logged'), description: t.p('fluid.bottles', bottles) })
        onClose(); setBottles(1); setNotes('')
        refresh()
      },
      onError: (e) => toast({ title: t('fluid.cannotLog'), description: errMsg(e), variant: 'destructive' }),
    })

    return (
      <Modal open={open} onOpenChange={(o) => { if (!o) { onClose(); setBottles(1); setNotes('') } }} title={t('task.fluidOil')} size="sm">
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">{t('fluid.howMany')}</p>
            <div className="flex items-center gap-4">
              <button type="button" aria-label={t('fluid.less')} onClick={() => setBottles(Math.max(1, bottles - 1))}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-border text-lg font-bold text-foreground hover:bg-accent/50">−</button>
              <span className="text-2xl font-bold text-foreground tabular-nums w-8 text-center">{bottles}</span>
              <button type="button" aria-label={t('fluid.more')} onClick={() => setBottles(bottles + 1)}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-border text-lg font-bold text-foreground hover:bg-accent/50">+</button>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-foreground">{t('common.notesOptional')}</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder={t('fluid.notesPlaceholder')}
              className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-muted-foreground" />
          </div>
          <button type="button" disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-base font-bold text-background hover:bg-foreground/90 disabled:opacity-50 transition-colors">
            <Droplets className="h-5 w-5" />
            {mutation.isPending ? t('common.saving') : t('fluid.log')}
          </button>
        </div>
      </Modal>
    )
  }
}

/** One entry of the "More" list */
interface MoreAction {
  key: string
  label: string
  hint: string
  icon: React.ElementType
  tone?: 'red' | 'sky'
  disabled?: boolean
  onClick: () => void
}
