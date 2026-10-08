import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, AlertOctagon, ArrowLeft, Calendar, Check, CheckCircle2, Cpu, Layers, Lock, Pause, Play, RotateCcw,
  Square, Truck, UserCheck, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { DowntimeReason, MyQueue, PieceResult, PieceResultResponse, TaskDetail, TaskPiece } from '@/types/production'
import { PiecePicker } from '@/components/shopfloor/task/PiecePicker'
import { TaskTimers } from '@/components/shopfloor/task/TaskTimers'
import { FirstOffBanner } from '@/components/shopfloor/task/FirstOffBanner'
import { RejectReasonDialog } from '@/components/shopfloor/task/RejectReasonDialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { PauseTaskDialog } from '@/components/shopfloor/task/PauseTaskDialog'
import { FinishTaskDialog } from '@/components/shopfloor/task/FinishTaskDialog'
import { JobInfoPanel } from '@/components/shopfloor/task/JobInfoPanel'
import { FirstOffBadge, PriorityBadge, TaskStatusBadge } from '@/components/shopfloor/task/TaskBadges'
import {
  SELECTABLE, STARTABLE, TASK_LIVE_EVENTS, compactNos, errMsg, type TaskLivePayload,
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
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const { can } = usePermissions()

  const { data, isLoading, isError, error } = useQuery<TaskDetail>({
    queryKey: ['task', id],
    queryFn: () => shopfloorApi.getTask(id!),
    enabled: !!id,
    // Waiting for QC: look often so the operator sees the approval at once
    refetchInterval: (q) => (q.state.data?.firstOff.status === 'REQUESTED' ? 3000 : 8000),
  })

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['task', id] })
    void qc.invalidateQueries({ queryKey: ['my-queue'] })
    void qc.invalidateQueries({ queryKey: ['my-summary'] })
  }

  // Live: this task changed (another tablet, the planner, QC) or its work order moved (pieces became ready here)
  useLiveEvents(TASK_LIVE_EVENTS, (_e, d) => {
    const p = d as TaskLivePayload
    if (p.taskId === id || (data && p.woId === data.task.woId)) void qc.invalidateQueries({ queryKey: ['task', id] })
  })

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
  const selPieces = selected.map((pid) => pieceById.get(pid)).filter((p): p is TaskPiece => !!p && SELECTABLE.includes(p.state))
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

  // ── Task actions ──
  const startMutation = useMutation({
    mutationFn: (machineId?: string) => shopfloorApi.startTask(id!, machineId ? { machineId } : {}),
    onSuccess: (r: { firstOffStatus?: string }) => {
      setMachineOpen(false)
      toast({ title: 'Task started', description: r?.firstOffStatus === 'REUSED' ? 'Same setup as the last task on this machine — no new first-off needed.' : undefined })
      refresh()
    },
    onError: (e) => toast({ title: 'Cannot start the task', description: errMsg(e), variant: 'destructive' }),
  })
  const takeOverMutation = useMutation({
    mutationFn: () => shopfloorApi.takeTask(id!, { machineId: data?.task.machine?.id ?? null }),
    onSuccess: () => { toast({ title: 'Task taken over', description: 'It is yours now — resume it to carry on.' }); refresh() },
    onError: (e) => toast({ title: 'Cannot take over the task', description: errMsg(e), variant: 'destructive' }),
  })
  const pauseMutation = useMutation({
    mutationFn: (v: { reason: DowntimeReason; notes: string }) => shopfloorApi.pauseTask(id!, { reason: v.reason, notes: v.notes || undefined }),
    onSuccess: (r: { maintenanceTicketId?: string | null }, v) => {
      setPauseOpen(false)
      toast({ title: 'Task paused', description: v.reason === 'BREAKDOWN' || r?.maintenanceTicketId ? 'Maintenance ticket raised — the maintenance team is notified.' : undefined })
      refresh()
    },
    onError: (e) => toast({ title: 'Cannot pause the task', description: errMsg(e), variant: 'destructive' }),
  })
  const resumeMutation = useMutation({
    mutationFn: () => shopfloorApi.resumeTask(id!),
    onSuccess: () => { toast({ title: 'Task resumed' }); refresh() },
    onError: (e) => toast({ title: 'Cannot resume the task', description: errMsg(e), variant: 'destructive' }),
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
  const firstOffMutation = useMutation({
    mutationFn: (pieceId: string) => shopfloorApi.requestFirstOff(id!, pieceId),
    onSuccess: () => { toast({ title: 'First-off requested', description: 'QC is notified. OK unlocks when they approve.' }); setSelected([]); refresh() },
    onError: (e) => toast({ title: 'Cannot request the first-off', description: errMsg(e), variant: 'destructive' }),
  })

  if (isLoading) return <div className="flex h-[60vh] items-center justify-center text-xl text-muted-foreground">Loading task…</div>
  if (isError || !data) {
    return (
      <div className="space-y-4 p-6 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-red-500" />
        <p className="text-lg font-semibold">{(error as { response?: { status?: number } })?.response?.status === 404 ? 'Task not found' : 'Could not load the task'}</p>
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

  // ── Header ──
  const header = (
    <div className="border-b bg-white px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" className="h-12 px-3" onClick={() => navigate('/shopfloor')} aria-label="Back to my work">
          <ArrowLeft className="h-6 w-6" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-bold">{task.woNo}</span>
            <TaskStatusBadge status={task.status} />
            <FirstOffBadge status={firstOff.status} />
            <PriorityBadge priority={task.priority} />
          </div>
          <p className="mt-0.5 truncate text-xl font-bold">{task.itemName ?? data.item.name}
            <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{task.itemCode ?? data.item.code}</span>
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Op {task.sequence} {task.operationName ?? ''}</span>
            <span className="flex items-center gap-1"><Cpu className="h-4 w-4" />{task.machine ? `${task.machine.code ?? ''} ${task.machine.name ?? ''}`.trim() : task.isExternal ? 'Outsourced' : 'No machine yet'}</span>
            {task.lotNo && <span className="flex items-center gap-1"><Layers className="h-4 w-4" />Lot <span className="font-mono">{task.lotNo}</span></span>}
            <span className="font-mono">{task.taskNo}</span>
            {task.operator?.name && <span className="flex items-center gap-1"><UserCheck className="h-4 w-4" />{task.operator.name}</span>}
            {task.dueDate && <span className="flex items-center gap-1"><Calendar className="h-4 w-4" />Due {format(new Date(task.dueDate), 'dd MMM')}</span>}
          </div>
        </div>
        {!task.isExternal && <div className="flex flex-wrap gap-2">{controls()}</div>}
      </div>
    </div>
  )

  // ── Outsourced: not worked on the tablet ──
  if (task.isExternal) {
    return (
      <div className="min-h-screen bg-slate-50">
        {header}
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

  return (
    <div className="min-h-screen bg-slate-50">
      {header}

      <div className="space-y-4 p-4">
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

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          {/* Left: first-off + pieces */}
          <div className="space-y-4">
            <FirstOffBanner
              firstOff={firstOff}
              taskStatus={task.status}
              selected={selPieces}
              canAct={canAct}
              pending={firstOffMutation.isPending}
              onRequest={(pieceId) => firstOffMutation.mutate(pieceId)}
            />

            <div className="lg:hidden">{countsStrip()}</div>

            <div className="rounded-xl border bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-lg font-bold">Pieces</p>
                <p className="text-sm text-muted-foreground">Tap to select · long-press for the serial number</p>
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
          <div className="space-y-4">
            <div className="hidden lg:block">{countsStrip()}</div>
            <TaskTimers
              taskId={task.id}
              timeline={data.timeline}
              started={started}
              piece={singlePiece}
              canAct={canAct}
              onChanged={refresh}
            />
            <JobInfoPanel operation={operation} drawingNo={data.item.drawingNo} />
          </div>
        </div>
      </div>

      {/* Bulk actions on the selection — always in reach */}
      {!closed && (
        <div className="sticky bottom-16 z-10 border-t bg-white/95 px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.08)] backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-[9rem]">
              <p className="text-lg font-bold tabular-nums">{selPieces.length} selected</p>
              <p className="max-w-[22rem] truncate text-xs text-muted-foreground">
                {selPieces.length ? `Pieces ${compactNos(selNos, 8)}` : lastResult ?? 'Select pieces above'}
              </p>
            </div>
            <Button className="h-14 min-w-[7rem] bg-sky-600 text-lg text-white hover:bg-sky-700"
              disabled={!canAct || !running || !startable.length || anyBusy}
              title={!running ? 'Start the task first' : !startable.length ? 'Select ready pieces' : undefined}
              onClick={() => startPiecesMutation.mutate(startable.map((p) => p.id))}>
              <Play className="mr-2 h-5 w-5" />Start{startable.length > 0 && startable.length !== selPieces.length ? ` ${startable.length}` : ''}
            </Button>
            <Button className="h-14 min-w-[7rem] bg-emerald-600 text-lg text-white hover:bg-emerald-700"
              disabled={!canAct || !started || okLocked || !selPieces.length || anyBusy}
              title={okLocked ? 'Locked until the first-off is approved' : undefined}
              onClick={recordOk}>
              {okLocked ? <Lock className="mr-2 h-5 w-5" /> : <Check className="mr-2 h-6 w-6" />}OK
            </Button>
            <Button variant="destructive" className="h-14 min-w-[7rem] text-lg"
              disabled={!canAct || !started || !selPieces.length || anyBusy}
              onClick={() => setRejectOpen(true)}>
              <X className="mr-2 h-6 w-6" />Reject
            </Button>
            <Button variant="outline" className="h-14 min-w-[7rem] border-2 border-amber-500 text-lg text-amber-900 hover:bg-amber-50"
              disabled={!canAct || !started || !selPieces.length || anyBusy}
              onClick={() => resultMutation.mutate({ ids: selPieces.map((p) => p.id), result: 'REWORK' })}>
              <RotateCcw className="mr-2 h-5 w-5" />Rework
            </Button>
          </div>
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

  /** Start / pause / resume / finish / take over */
  function controls() {
    const items: React.ReactElement[] = []
    if (closed) return items
    if (assignedToOther && !supervisor) {
      if (task.status === 'PAUSED' && myEmployeeId && !woBlock) {
        items.push(
          <Button key="take" className="h-14 px-6 text-lg" disabled={takeOverMutation.isPending} onClick={() => takeOverMutation.mutate()}>
            <UserCheck className="mr-2 h-5 w-5" />{takeOverMutation.isPending ? 'Taking over…' : 'Take over'}
          </Button>,
        )
      }
      return items
    }
    if (!myEmployeeId) return items
    if (task.status === 'OPEN' || task.status === 'ASSIGNED') {
      items.push(
        <Button key="start" className="h-14 min-w-[10rem] bg-emerald-600 px-6 text-xl font-bold text-white hover:bg-emerald-700"
          disabled={!!woBlock || startMutation.isPending}
          onClick={() => (task.machine ? startMutation.mutate(undefined) : setMachineOpen(true))}>
          <Play className="mr-2 h-6 w-6" />{startMutation.isPending ? 'Starting…' : 'Start'}
        </Button>,
      )
      if (task.machine) {
        items.push(
          <Button key="machine" variant="outline" className="h-14 px-4" disabled={!!woBlock || startMutation.isPending} onClick={() => setMachineOpen(true)}>
            <Cpu className="mr-2 h-5 w-5" />Other machine
          </Button>,
        )
      }
    }
    if (task.status === 'IN_PROGRESS') {
      items.push(
        <Button key="pause" className="h-14 bg-amber-500 px-5 text-lg font-bold text-white hover:bg-amber-600" disabled={pauseMutation.isPending}
          onClick={() => { setPauseReason(''); setPauseOpen(true) }}>
          <Pause className="mr-2 h-5 w-5" />Pause
        </Button>,
        <Button key="breakdown" variant="outline" className="h-14 border-2 border-red-300 px-4 text-red-700 hover:bg-red-50" disabled={pauseMutation.isPending}
          onClick={() => { setPauseReason('BREAKDOWN'); setPauseOpen(true) }}>
          <AlertOctagon className="mr-2 h-5 w-5" />Breakdown
        </Button>,
      )
    }
    if (task.status === 'PAUSED') {
      items.push(
        <Button key="resume" className="h-14 min-w-[10rem] bg-emerald-600 px-6 text-xl font-bold text-white hover:bg-emerald-700"
          disabled={!!woBlock || resumeMutation.isPending} onClick={() => resumeMutation.mutate()}>
          <Play className="mr-2 h-6 w-6" />{resumeMutation.isPending ? 'Resuming…' : 'Resume'}
        </Button>,
      )
    }
    if (started) {
      items.push(
        <Button key="finish" variant="outline" className="h-14 border-2 px-5 text-lg" disabled={!!woBlock} onClick={() => setFinishOpen(true)}>
          <Square className="mr-2 h-5 w-5" />Finish task
        </Button>,
      )
    }
    return items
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
        <div className="grid grid-cols-5 gap-2 text-center">
          {tiles.map(([label, value, tone]) => (
            <div key={label} className={cn('rounded-lg border p-2', tone)}>
              <p className="text-3xl font-bold tabular-nums">{value}</p>
              <p className="text-[11px] font-medium uppercase tracking-wide">{label}</p>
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

