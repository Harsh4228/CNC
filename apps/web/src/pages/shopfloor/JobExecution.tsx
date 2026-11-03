import { useEffect, useState, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Play, Pause, Square, Plus, AlertOctagon, Wrench,
  FileText, ChevronDown, ChevronUp, CheckCircle2, Clock, Package,
  AlertCircle, Cpu, Hash,
} from 'lucide-react'
import { format } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Progress } from '@/components/ui/progress'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi, productionApi, engineeringApi, masterApi, storesApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import { PieceWorkPanel } from '@/components/shopfloor/PieceWorkPanel'
import { useLiveEvents } from '@/lib/live'
import type { JobPieces } from '@/types'

const REJECT_REASONS = ['DIMENSION', 'TOOL_WEAR', 'MATERIAL', 'OPERATOR_ERROR', 'SETUP', 'MACHINE', 'OTHER']
const PAUSE_REASONS = ['BREAKDOWN', 'NO_MATERIAL', 'POWER_CUT', 'CHANGEOVER', 'WAITING_INSPECTION', 'NO_OPERATOR', 'OTHER']

export default function JobExecution() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()

  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [logPiecesOpen, setLogPiecesOpen] = useState(false)
  const [pauseOpen, setPauseOpen] = useState(false)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [machineSelectOpen, setMachineSelectOpen] = useState(false)
  const [selectedMachineId, setSelectedMachineId] = useState<string>('')
  // Mid-job piece logging
  const [goodQty, setGoodQty] = useState(0)
  const [rejectQty, setRejectQty] = useState(0)
  const [selectedReasons, setSelectedReasons] = useState<string[]>([])
  // Final piece logging (on complete)
  const [finalGoodQty, setFinalGoodQty] = useState(0)
  const [finalRejectQty, setFinalRejectQty] = useState(0)
  const [finalRejectReasons, setFinalRejectReasons] = useState<string[]>([])
  const [pauseReason, setPauseReason] = useState('')
  const [pauseDescription, setPauseDescription] = useState('')
  const [showPieceLogs, setShowPieceLogs] = useState(false)
  const [showActivity, setShowActivity] = useState(false)
  const [showPieceTrack, setShowPieceTrack] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const { data: jc, isLoading, isError: jcFailed, error: jcError, refetch: refetchJc, isFetching: jcFetching } = useQuery({
    queryKey: ['shopfloor-jc', id],
    queryFn: () => productionApi.getJobCard(id!),
    refetchInterval: 30000,
  })

  const { data: jcStatus } = useQuery({
    queryKey: ['shopfloor-jc-status', id],
    queryFn: () => shopfloorApi.getJobCardStatus(id!),
    refetchInterval: 60000,
    enabled: !!id,
  })

  const itemId = jc?.workOrder?.item?.id
  const { data: ncProgramsData } = useQuery({
    queryKey: ['nc-programs', itemId],
    queryFn: () => engineeringApi.getNCPrograms({ itemId }),
    enabled: !!itemId,
  })
  const ncPrograms: any[] = ncProgramsData?.items ?? ncProgramsData ?? []

  const { data: machinesData } = useQuery({
    queryKey: ['machines-active'],
    queryFn: () => masterApi.getMachines({ isActive: true, pageSize: 100 }),
    enabled: machineSelectOpen,
  })
  const machinesList: any[] = machinesData?.items ?? machinesData ?? []

  const { data: piecesData, refetch: refetchPieces } = useQuery({
    queryKey: ['jc-pieces', id],
    queryFn: () => storesApi.getJobCardPieces(id!),
    enabled: !!id && jc?.status !== 'PENDING',
    refetchInterval: jc?.status === 'IN_PROGRESS' ? 60000 : false,
  })
  const jcPieces: any[] = piecesData?.pieces ?? []
  const pieceSummary: Record<string, number> = piecesData?.summary ?? {}

  // Resolved IDs sent with every shopfloor action
  const operatorId = user?.employeeId ?? ''
  const effectiveMachineId = jc?.machineId ?? selectedMachineId

  useEffect(() => {
    if (jc?.status === 'IN_PROGRESS' && jc?.startedAt) {
      const startMs = new Date(jc.startedAt).getTime()
      setElapsedSeconds(Math.floor((Date.now() - startMs) / 1000))
      timerRef.current = setInterval(() => setElapsedSeconds((s) => s + 1), 1000)
    } else {
      if (timerRef.current) clearInterval(timerRef.current)
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [jc?.status, jc?.startedAt])

  // Task-based work order (docs/production-tasks.md): this job card is an operation whose work is in tasks —
  // the operator opens a task instead (job-card actions are refused by the API for these)
  const { can } = usePermissions()
  const { data: board, isError: boardFailed, refetch: refetchBoard, isFetching: boardFetching } = useQuery({
    queryKey: ['shopfloor-wo-board', jc?.woId],
    queryFn: () => productionApi.getBoard(jc!.woId),
    enabled: !!jc?.woId && can('production.view'),
    retry: false,
    staleTime: 15000,
  })
  // The board failed: do not guess the mode (a task-based operation would show the job-card controls)
  const boardUnknown = boardFailed && !board
  const taskOperation = board?.mode === 'tasks' ? board.operations.find((o) => o.id === id) ?? null : null
  const taskMode = board?.mode === 'tasks'

  // Piece mode: the work order has lots → counts come from piece results, not the quantity log
  const { data: pieceData } = useQuery<JobPieces>({ queryKey: ['job-pieces', id], queryFn: () => shopfloorApi.getJobPieces(id!), enabled: !!id })
  const pieceMode = (pieceData?.lots.length ?? 0) > 0
  const openPieces = (pieceData?.pieces ?? []).filter((p) => p.state === 'AVAILABLE' || p.state === 'IN_PROCESS' || p.state === 'REWORK').length

  // Live: counts / status change from this tablet, another one or the supervisor
  useLiveEvents(['piece-completed', 'job-activity', 'job-started', 'job-completed', 'machine-status-changed'], (_e, d) => {
    if (d.jobCardId === id) invalidate()
  })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['shopfloor-jc', id] })
    qc.invalidateQueries({ queryKey: ['shopfloor-jc-status', id] })
    qc.invalidateQueries({ queryKey: ['jc-pieces', id] })
    qc.invalidateQueries({ queryKey: ['my-jobs'] })
    qc.invalidateQueries({ queryKey: ['my-history'] })
    qc.invalidateQueries({ queryKey: ['my-summary'] })
  }

  const startMutation = useMutation({
    mutationFn: (machineId?: string) => shopfloorApi.startJob(id!, {
      operatorId,
      machineId: machineId ?? effectiveMachineId,
    }),
    onSuccess: () => {
      invalidate()
      setMachineSelectOpen(false)
      toast({ title: 'Job started!' })
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const pauseMutation = useMutation({
    mutationFn: () => shopfloorApi.pauseJob(id!, {
      operatorId,
      machineId: effectiveMachineId,
      reasonCategory: pauseReason,
      description: pauseDescription,
    }),
    onSuccess: () => {
      invalidate()
      toast({ title: 'Job paused' })
      setPauseOpen(false)
      setPauseReason('')
      setPauseDescription('')
      if (pauseReason === 'BREAKDOWN') {
        toast({ title: 'Maintenance ticket raised', description: 'Maintenance team has been notified.' })
      }
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const resumeMutation = useMutation({
    mutationFn: () => shopfloorApi.resumeJob(id!, { operatorId, machineId: effectiveMachineId }),
    onSuccess: () => { invalidate(); toast({ title: 'Job resumed!' }) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const reopenMutation = useMutation({
    mutationFn: () => shopfloorApi.reopenJob(id!, { operatorId, machineId: effectiveMachineId }),
    onSuccess: () => { invalidate(); toast({ title: 'Job reopened', description: 'Carry on with the remaining pieces.' }) },
    onError: (error: any) => toast({ title: 'Cannot reopen', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const completeMutation = useMutation({
    mutationFn: async () => {
      // Log final batch of pieces if operator entered any
      if (finalGoodQty > 0 || finalRejectQty > 0) {
        await shopfloorApi.logPieces(id!, {
          operatorId,
          goodQty: finalGoodQty,
          rejectQty: finalRejectQty,
          rejectReasons: finalRejectReasons,
        })
      }
      return shopfloorApi.completeJob(id!, { operatorId, machineId: effectiveMachineId })
    },
    onSuccess: () => {
      invalidate()
      toast({ title: 'Job completed!' })
      navigate('/shopfloor')
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const logMutation = useMutation({
    mutationFn: () => shopfloorApi.logPieces(id!, {
      operatorId,
      goodQty,
      rejectQty,
      rejectReasons: selectedReasons,
    }),
    onSuccess: () => {
      invalidate()
      toast({ title: `Logged: ${goodQty} good, ${rejectQty} reject` })
      setLogPiecesOpen(false)
      setGoodQty(0)
      setRejectQty(0)
      setSelectedReasons([])
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const formatTimer = (seconds: number) => {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  const goodQtyNum = Number(jc?.goodQty || 0)
  const rejectQtyNum = Number(jc?.rejectQty || 0)
  const plannedQtyNum = Number(jc?.plannedQty || 0)
  // Progress, remaining qty and cycle time are computed by the API
  const progress = Number(jc?.progressPct ?? 0)
  const remaining = Number(jc?.remainingQty ?? Math.max(0, plannedQtyNum - goodQtyNum))
  const actualCycleTime: string | null =
    jc?.status === 'IN_PROGRESS' && jcStatus?.avgCycleTimeMin != null ? Number(jcStatus.avgCycleTimeMin).toFixed(1) : null

  const statusBg: Record<string, string> = {
    IN_PROGRESS: 'bg-emerald-50',
    PAUSED: 'bg-amber-50',
    ASSIGNED: 'bg-slate-50',
    COMPLETED: 'bg-slate-50',
    PENDING: 'bg-slate-50',
  }

  const pieceLogs: any[] = jcStatus?.pieceLogs ?? []
  const activityLogs: any[] = jcStatus?.logs ?? []

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center bg-slate-50 text-muted-foreground text-xl">Loading job...</div>
  }
  // Nothing loaded (a failed background reload keeps the last data on screen)
  if (!jc && jcFailed) {
    const notFound = (jcError as { response?: { status?: number } })?.response?.status === 404
    return (
      <div className="space-y-4 p-6 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-red-500" />
        <p className="text-lg font-semibold">{notFound ? 'Job card not found' : 'Could not load the job'}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {!notFound && (
            <Button variant="outline" className="h-12 px-6" disabled={jcFetching} onClick={() => refetchJc()}>
              {jcFetching ? 'Loading…' : 'Try again'}
            </Button>
          )}
          <Button className="h-12 px-6" onClick={() => navigate('/shopfloor')}><ArrowLeft className="mr-2 h-5 w-5" />Back to my work</Button>
        </div>
      </div>
    )
  }

  return (
    <div className={cn('min-h-screen', statusBg[jc?.status || 'PENDING'] ?? 'bg-slate-50')}>

      {/* Top bar */}
      <div className="flex items-center justify-between bg-card px-4 py-3 border-b shadow-sm">
        <Button variant="ghost" onClick={() => navigate('/shopfloor')}>
          <ArrowLeft className="mr-2 h-5 w-5" /> Back
        </Button>
        <div className="text-center">
          <p className="font-bold text-lg text-foreground font-mono">{jc?.jcNo}</p>
          <p className="text-sm text-muted-foreground">{jc?.operation?.name} · {jc?.machine?.name}</p>
        </div>
        <div className={cn(
          'rounded-full px-3 py-1 text-xs font-bold',
          jc?.status === 'IN_PROGRESS' ? 'bg-emerald-100 text-emerald-800'
            : jc?.status === 'PAUSED' ? 'bg-amber-100 text-amber-800'
            : jc?.status === 'COMPLETED' ? 'bg-slate-100 text-slate-600'
            : 'bg-primary/10 text-primary'
        )}>
          {jc?.status?.replace('_', ' ')}
        </div>
      </div>

      <div className="p-4 space-y-4">

        {/* === Item & Job Reference === */}
        <div className="rounded-xl bg-card border shadow-sm p-4 space-y-3">
          <div>
            <p className="text-xl font-bold text-foreground">{jc?.workOrder?.item?.name}</p>
            <p className="text-sm text-muted-foreground font-mono">{jc?.workOrder?.item?.code}</p>
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg bg-slate-50 border p-2.5">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Work Order</p>
              <p className="font-semibold text-foreground mt-0.5 font-mono">{jc?.workOrder?.woNo}</p>
            </div>
            <div className="rounded-lg bg-slate-50 border p-2.5">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Operation Seq</p>
              <p className="font-semibold text-foreground mt-0.5">Step {jc?.sequence}</p>
            </div>
            {jc?.workOrder?.item?.drawingNo && (
              <div className="rounded-lg bg-blue-50 border border-blue-200 p-2.5">
                <p className="text-xs text-blue-600 font-medium uppercase tracking-wide">Drawing No.</p>
                <p className="font-bold text-blue-800 mt-0.5 font-mono">{jc.workOrder.item.drawingNo}</p>
              </div>
            )}
            {jc?.machine && (
              <div className="rounded-lg bg-slate-50 border p-2.5">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Machine</p>
                <p className="font-semibold text-foreground mt-0.5">{jc.machine.code} — {jc.machine.name}</p>
              </div>
            )}
          </div>

          {/* NC Programs for this item */}
          {ncPrograms.length > 0 && (
            <div className="rounded-lg bg-primary/5 border border-primary/20 p-3">
              <p className="text-xs font-semibold text-primary uppercase tracking-wide mb-2 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" /> NC Program(s) for this item
              </p>
              <div className="space-y-1">
                {ncPrograms.slice(0, 3).map((prog: any) => (
                  <div key={prog.id} className="flex items-center justify-between">
                    <span className="font-mono text-sm font-semibold text-foreground">{prog.programNo || prog.name}</span>
                    {prog.version && <span className="text-xs text-muted-foreground">v{prog.version}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Setup notice if routing operation exists */}
          {jc?.routingOperationId && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 flex items-start gap-2">
              <Wrench className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-800">
                <span className="font-semibold">Setup required.</span> Check the setup card and verify tooling before starting production.
              </p>
            </div>
          )}
        </div>

        {/* === Could not tell how this work order is worked === */}
        {boardUnknown && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1">
              <p className="font-semibold">Could not load the work order</p>
              <p>Check the connection and try again.</p>
            </div>
            <Button variant="outline" className="h-11" disabled={boardFetching} onClick={() => refetchBoard()}>
              {boardFetching ? 'Loading…' : 'Try again'}
            </Button>
          </div>
        )}

        {/* === Task-based work order: open its tasks instead === */}
        {taskMode && (
          <div className="rounded-xl border-2 border-blue-300 bg-blue-50 p-4 space-y-3">
            <div className="flex items-start gap-2 text-blue-950">
              <AlertCircle className="h-5 w-5 mt-0.5 shrink-0 text-blue-600" />
              <div>
                <p className="font-semibold">This operation is worked in tasks</p>
                <p className="text-sm">Open the task to pick pieces, record them and book time.</p>
              </div>
            </div>
            {(taskOperation?.tasks ?? []).filter((t) => t.status !== 'CANCELLED').map((t) => (
              <Button key={t.id} variant="outline" className="w-full justify-between bg-card text-base" style={{ minHeight: '56px' }}
                onClick={() => navigate(`/shopfloor/task/${t.id}`)}>
                <span className="font-mono font-semibold">{t.taskNo}</span>
                <span className="text-sm text-muted-foreground">
                  {t.machine?.code ?? 'no machine'} · {t.qtyOk}/{t.plannedQty} OK · {t.status.replace('_', ' ').toLowerCase()}
                </span>
              </Button>
            ))}
            <Button className="w-full" style={{ minHeight: '52px' }} onClick={() => navigate('/shopfloor')}>Go to my work</Button>
          </div>
        )}

        {!taskMode && !boardUnknown && (<>
        {/* === Lots, pieces and activity timers === */}
        {id && jc?.woId && (
          <PieceWorkPanel
            jobCardId={id}
            woId={jc.woId}
            jobStatus={jc.status}
            woQty={Number(jc?.workOrder?.qty ?? jc?.plannedQty ?? 0)}
            machineName={jc?.machine ? `${jc.machine.code ?? ''} ${jc.machine.name ?? ''}`.trim() : null}
            onChanged={invalidate}
          />
        )}

        {/* Timer (quantity mode — piece mode has its own timer above) */}
        {jc?.status === 'IN_PROGRESS' && !pieceMode && (
          <div className="text-center">
            <p className="text-7xl font-mono font-bold text-emerald-600">{formatTimer(elapsedSeconds)}</p>
            <p className="text-muted-foreground mt-1 text-sm">Running Time</p>
          </div>
        )}

        {/* Cycle time */}
        {jc?.status === 'IN_PROGRESS' && !pieceMode && (
          <div className="rounded-xl bg-card border shadow-sm px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Actual Cycle Time</p>
              <p className="text-2xl font-bold text-foreground mt-0.5">{actualCycleTime ? `${actualCycleTime} min/pc` : '—'}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Efficiency</p>
              <p className="text-2xl font-bold text-foreground mt-0.5">
                {plannedQtyNum > 0 && goodQtyNum > 0 ? `${progress}%` : '—'}
              </p>
            </div>
          </div>
        )}

        {/* Piece counts */}
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4">
            <p className="text-5xl font-bold text-emerald-700">{goodQtyNum}</p>
            <p className="text-emerald-600 mt-1 text-sm font-medium">Good</p>
          </div>
          <div className="rounded-xl bg-red-50 border border-red-200 p-4">
            <p className="text-5xl font-bold text-red-700">{rejectQtyNum}</p>
            <p className="text-red-600 mt-1 text-sm font-medium">Reject</p>
          </div>
          <div className="rounded-xl bg-slate-100 border border-slate-200 p-4">
            <p className="text-5xl font-bold text-slate-700">{remaining}</p>
            <p className="text-muted-foreground mt-1 text-sm font-medium">Remaining</p>
          </div>
        </div>

        {/* Progress */}
        <div>
          <div className="flex justify-between text-sm mb-2 text-muted-foreground">
            <span>Progress</span>
            <span>{goodQtyNum} / {plannedQtyNum} pcs ({progress}%)</span>
          </div>
          <Progress value={progress} className="h-5" />
        </div>

        {/* Action buttons */}
        <div className="space-y-3 pt-1">
          {(jc?.status === 'ASSIGNED' || jc?.status === 'PENDING') && (
            <>
              {!operatorId && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  Your user account is not linked to an employee record. Contact admin.
                </div>
              )}
              <Button
                size="lg"
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-3xl font-bold"
                style={{ height: '80px' }}
                disabled={startMutation.isPending || !operatorId}
                onClick={() => {
                  if (!effectiveMachineId) {
                    setMachineSelectOpen(true)
                  } else {
                    startMutation.mutate()
                  }
                }}
              >
                {startMutation.isPending ? 'Starting...' : '▶ START JOB'}
              </Button>
              {!effectiveMachineId && (
                <p className="text-center text-sm text-amber-600 flex items-center justify-center gap-1.5">
                  <Cpu className="h-4 w-4" /> No machine assigned — you'll select one when starting.
                </p>
              )}
            </>
          )}

          {jc?.status === 'IN_PROGRESS' && (
            <>
              {!pieceMode && (
              <Button
                size="lg"
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-2xl font-bold"
                style={{ height: '80px' }}
                onClick={() => setLogPiecesOpen(true)}
              >
                <Plus className="mr-3 h-8 w-8" /> LOG PIECES
              </Button>
              )}
              {pieceMode && (
                <div className="border-t pt-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Whole job card</p>
                  <p className="text-xs text-muted-foreground">Pause the job for a break or breakdown. Finish it only when this operation is done for all pieces.</p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Button
                  size="lg"
                  className={cn('text-foreground font-bold', pieceMode ? 'bg-amber-500 hover:bg-amber-600 text-lg' : 'bg-amber-500 hover:bg-amber-600 text-xl')}
                  style={{ height: pieceMode ? '56px' : '64px' }}
                  onClick={() => { setPauseReason(''); setPauseOpen(true) }}
                >
                  <Pause className="mr-2 h-6 w-6" /> {pieceMode ? 'Pause job' : 'PAUSE'}
                </Button>
                <Button
                  size="lg"
                  variant={pieceMode ? 'outline' : 'destructive'}
                  className={cn('font-bold', pieceMode ? 'border-red-300 text-red-700 hover:bg-red-50 text-lg' : 'text-xl')}
                  style={{ height: pieceMode ? '56px' : '64px' }}
                  onClick={() => setCompleteOpen(true)}
                  disabled={completeMutation.isPending}
                >
                  <Square className="mr-2 h-6 w-6" /> {pieceMode ? 'Finish job card' : 'COMPLETE'}
                </Button>
              </div>
              <Button
                variant="outline"
                className="w-full border-red-300 text-red-600 hover:bg-red-50"
                style={{ minHeight: '52px' }}
                onClick={() => { setPauseReason('BREAKDOWN'); setPauseOpen(true) }}
              >
                <AlertOctagon className="mr-2 h-5 w-5" /> Report Machine Issue / Breakdown
              </Button>
            </>
          )}

          {jc?.status === 'PAUSED' && (
            <>
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-center gap-2 text-amber-800 text-sm">
                <AlertCircle className="h-5 w-5 shrink-0" />
                Job is paused. Resume when ready to continue production.
              </div>
              <Button
                size="lg"
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-3xl font-bold"
                style={{ height: '80px' }}
                onClick={() => resumeMutation.mutate()}
                disabled={resumeMutation.isPending}
              >
                {resumeMutation.isPending ? 'Resuming...' : '▶ RESUME JOB'}
              </Button>
              <div className={cn('grid gap-3', pieceMode ? 'grid-cols-1' : 'grid-cols-2')}>
                {!pieceMode && (
                <Button
                  size="lg"
                  className="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold"
                  style={{ height: '60px' }}
                  onClick={() => setLogPiecesOpen(true)}
                >
                  <Plus className="mr-2 h-5 w-5" /> Log Pieces
                </Button>
                )}
                <Button
                  size="lg"
                  variant="destructive"
                  className="w-full font-bold"
                  style={{ height: '60px' }}
                  onClick={() => setCompleteOpen(true)}
                  disabled={completeMutation.isPending}
                >
                  <Square className="mr-2 h-5 w-5" /> {pieceMode ? 'Finish job card' : 'Complete'}
                </Button>
              </div>
            </>
          )}

          {jc?.status === 'COMPLETED' && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-center">
              <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto mb-2" />
              <p className="text-lg font-semibold text-emerald-800">Job Completed</p>
              {jc.completedAt && (
                <p className="text-sm text-emerald-600 mt-0.5">
                  Completed at {format(new Date(jc.completedAt), 'HH:mm, dd MMM')}
                </p>
              )}
              {pieceMode && openPieces > 0 && (
                <p className="mt-2 text-sm font-medium text-amber-700">{openPieces} piece{openPieces === 1 ? '' : 's'} not finished at this operation</p>
              )}
              <Button variant="outline" className="mt-3 h-12 px-6 text-base" disabled={reopenMutation.isPending} onClick={() => reopenMutation.mutate()}>
                Reopen job — continue work
              </Button>
            </div>
          )}
        </div>
        </>)}

        {/* Piece Log History */}
        {pieceLogs.length > 0 && (
          <div className="rounded-xl bg-card border shadow-sm overflow-hidden">
            <button
              className="w-full flex items-center justify-between p-4 hover:bg-slate-50 transition-colors"
              onClick={() => setShowPieceLogs((v) => !v)}
            >
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-foreground text-sm">Piece Log History</span>
                <span className="text-xs text-muted-foreground">({pieceLogs.length} entries)</span>
              </div>
              {showPieceLogs ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
            </button>
            {showPieceLogs && (
              <div className="border-t divide-y">
                {pieceLogs.map((log: any, i: number) => (
                  <div key={log.id || i} className="flex items-center justify-between px-4 py-3 text-sm">
                    <div>
                      <span className="text-muted-foreground">{log.loggedAt ? format(new Date(log.loggedAt), 'HH:mm') : '—'}</span>
                      {log.loggedAt && <span className="text-xs text-muted-foreground ml-2">{format(new Date(log.loggedAt), 'dd MMM')}</span>}
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="text-emerald-600 font-semibold">+{Number(log.goodQty || 0)} good</span>
                      {Number(log.rejectQty || 0) > 0 && (
                        <span className="text-red-500 font-semibold">+{Number(log.rejectQty || 0)} rej</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Piece-level Traceability */}
        {(jcPieces.length > 0 || Object.keys(pieceSummary).length > 0) && (
          <div className="rounded-xl bg-card border shadow-sm overflow-hidden">
            <button
              className="w-full flex items-center justify-between p-4 hover:bg-slate-50 transition-colors"
              onClick={() => setShowPieceTrack((v) => !v)}
            >
              <div className="flex items-center gap-2">
                <Hash className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-foreground text-sm">Piece Traceability</span>
                <span className="text-xs text-muted-foreground">({jcPieces.length} pieces)</span>
              </div>
              <div className="flex items-center gap-3 text-xs">
                {pieceSummary['OK'] > 0 && <span className="text-emerald-600 font-bold">{pieceSummary['OK']} OK</span>}
                {pieceSummary['REJECTED'] > 0 && <span className="text-red-500 font-bold">{pieceSummary['REJECTED']} REJ</span>}
                {pieceSummary['IN_PROCESS'] > 0 && <span className="text-amber-500 font-bold">{pieceSummary['IN_PROCESS']} WIP</span>}
                {showPieceTrack ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
              </div>
            </button>
            {showPieceTrack && (
              <div className="border-t">
                {/* Summary bar */}
                <div className="grid grid-cols-3 gap-px bg-border">
                  <div className="bg-emerald-50 text-center p-2">
                    <p className="text-2xl font-bold text-emerald-700">{pieceSummary['OK'] ?? 0}</p>
                    <p className="text-xs text-emerald-600 font-medium">OK</p>
                  </div>
                  <div className="bg-amber-50 text-center p-2">
                    <p className="text-2xl font-bold text-amber-700">{pieceSummary['IN_PROCESS'] ?? 0}</p>
                    <p className="text-xs text-amber-600 font-medium">In Process</p>
                  </div>
                  <div className="bg-red-50 text-center p-2">
                    <p className="text-2xl font-bold text-red-700">{pieceSummary['REJECTED'] ?? 0}</p>
                    <p className="text-xs text-red-600 font-medium">Rejected</p>
                  </div>
                </div>
                {/* Piece list (up to 50) */}
                <div className="divide-y max-h-80 overflow-y-auto">
                  {jcPieces.slice(0, 50).map((piece: any) => (
                    <div key={piece.id} className="flex items-center justify-between px-4 py-2 text-sm">
                      <div>
                        <span className="font-mono font-semibold text-foreground text-xs">{piece.pieceNo}</span>
                        {piece.lotNo && <span className="text-xs text-muted-foreground ml-2">Lot: {piece.lotNo}</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        {piece.rejectReason && (
                          <span className="text-xs text-muted-foreground">{piece.rejectReason}</span>
                        )}
                        <span className={cn(
                          'text-xs font-bold px-2 py-0.5 rounded-full',
                          piece.status === 'OK' ? 'bg-emerald-100 text-emerald-700'
                            : piece.status === 'REJECTED' ? 'bg-red-100 text-red-700'
                            : piece.status === 'IN_PROCESS' ? 'bg-amber-100 text-amber-700'
                            : 'bg-slate-100 text-slate-600'
                        )}>
                          {piece.status}
                        </span>
                      </div>
                    </div>
                  ))}
                  {jcPieces.length > 50 && (
                    <p className="text-xs text-center text-muted-foreground py-2">
                      Showing 50 of {jcPieces.length} pieces
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Activity / Event Log */}
        {activityLogs.length > 0 && (
          <div className="rounded-xl bg-card border shadow-sm overflow-hidden">
            <button
              className="w-full flex items-center justify-between p-4 hover:bg-slate-50 transition-colors"
              onClick={() => setShowActivity((v) => !v)}
            >
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-foreground text-sm">Job Activity</span>
                <span className="text-xs text-muted-foreground">({activityLogs.length} events)</span>
              </div>
              {showActivity ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
            </button>
            {showActivity && (
              <div className="border-t divide-y">
                {activityLogs.map((log: any, i: number) => {
                  const color = log.action === 'START' || log.action === 'RESUME' ? 'text-emerald-600'
                    : log.action === 'PAUSE' ? 'text-amber-600'
                    : log.action === 'COMPLETE' ? 'text-primary'
                    : 'text-muted-foreground'
                  return (
                    <div key={log.id || i} className="flex items-center justify-between px-4 py-3 text-sm">
                      <div className="flex items-center gap-2">
                        <span className={cn('font-semibold', color)}>{log.action}</span>
                        {log.notes && <span className="text-muted-foreground text-xs">— {log.notes}</span>}
                      </div>
                      <span className="text-muted-foreground text-xs">
                        {log.timestamp ? format(new Date(log.timestamp), 'HH:mm, dd MMM') : '—'}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Log Pieces Modal */}
      <Modal
        open={logPiecesOpen}
        onOpenChange={setLogPiecesOpen}
        title="Log Pieces"
        footer={
          <>
            <Button variant="outline" onClick={() => setLogPiecesOpen(false)}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => logMutation.mutate()} disabled={logMutation.isPending}>
              {logMutation.isPending ? 'Saving...' : 'Log Pieces'}
            </Button>
          </>
        }
      >
        <div className="space-y-6">
          <div className="rounded-lg bg-slate-50 border p-3 text-sm text-muted-foreground">
            Running total: <span className="text-emerald-600 font-bold">{goodQtyNum} good</span>,{' '}
            <span className="text-red-500 font-bold">{rejectQtyNum} rejected</span>,{' '}
            <span className="text-foreground font-semibold">{remaining} remaining</span>
          </div>
          <FormField label="Good Qty">
            <Input type="number" min={0} value={goodQty} onChange={(e) => setGoodQty(Number(e.target.value))} className="text-2xl h-16 text-center font-bold" inputMode="numeric" />
          </FormField>
          <FormField label="Reject Qty">
            <Input type="number" min={0} value={rejectQty} onChange={(e) => setRejectQty(Number(e.target.value))} className="text-2xl h-16 text-center font-bold" inputMode="numeric" />
          </FormField>
          {rejectQty > 0 && (
            <div>
              <p className="text-sm font-medium mb-2">Reject Reasons</p>
              <div className="grid grid-cols-2 gap-2">
                {REJECT_REASONS.map((reason) => (
                  <label key={reason} className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                    <Checkbox
                      checked={selectedReasons.includes(reason)}
                      onCheckedChange={(checked) => {
                        if (checked) setSelectedReasons((r) => [...r, reason])
                        else setSelectedReasons((r) => r.filter((x) => x !== reason))
                      }}
                    />
                    <span className="text-sm">{reason.replace(/_/g, ' ')}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Pause Modal */}
      <Modal
        open={pauseOpen}
        onOpenChange={(open) => { setPauseOpen(open); if (!open) { setPauseReason(''); setPauseDescription('') } }}
        title="Pause Job"
        footer={
          <>
            <Button variant="outline" onClick={() => setPauseOpen(false)}>Cancel</Button>
            <Button className="bg-amber-500 hover:bg-amber-600 text-white" onClick={() => pauseMutation.mutate()} disabled={!pauseReason || pauseMutation.isPending}>
              {pauseMutation.isPending ? 'Pausing...' : 'Pause Job'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Reason" required>
            <Select value={pauseReason} onValueChange={setPauseReason}>
              <SelectTrigger className="h-14 text-base"><SelectValue placeholder="Select reason" /></SelectTrigger>
              <SelectContent>
                {PAUSE_REASONS.map((r) => <SelectItem key={r} value={r}>{r.replace(/_/g, ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          {pauseReason === 'BREAKDOWN' && (
            <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-700 flex items-start gap-2">
              <AlertOctagon className="h-4 w-4 mt-0.5 shrink-0" />
              A Maintenance Ticket will be automatically raised for this machine.
            </div>
          )}
          <FormField label="Description">
            <Textarea value={pauseDescription} onChange={(e) => setPauseDescription(e.target.value)} placeholder="Additional details..." rows={3} className="text-base" />
          </FormField>
        </div>
      </Modal>

      {/* Complete Job Modal — log final pieces + confirm */}
      <Modal
        open={completeOpen}
        onOpenChange={(open) => {
          setCompleteOpen(open)
          if (!open) { setFinalGoodQty(0); setFinalRejectQty(0); setFinalRejectReasons([]) }
        }}
        title="Complete Job"
        footer={
          <>
            <Button variant="outline" onClick={() => setCompleteOpen(false)} disabled={completeMutation.isPending}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => completeMutation.mutate()}
              disabled={completeMutation.isPending}
            >
              {completeMutation.isPending
                ? (finalGoodQty > 0 || finalRejectQty > 0 ? 'Saving & Completing...' : 'Completing...')
                : (finalGoodQty > 0 || finalRejectQty > 0 ? 'Log & Complete Job' : 'Complete Job')}
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Current totals */}
          <div className="rounded-lg bg-slate-50 border p-3 space-y-1.5">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Current Totals</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="text-2xl font-bold text-emerald-600">{goodQtyNum}</p>
                <p className="text-xs text-muted-foreground">Good</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-red-600">{rejectQtyNum}</p>
                <p className="text-xs text-muted-foreground">Reject</p>
              </div>
              <div>
                <p className="text-2xl font-bold text-slate-600">{remaining}</p>
                <p className="text-xs text-muted-foreground">Remaining</p>
              </div>
            </div>
          </div>

          {pieceMode && openPieces > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <b>{openPieces} piece{openPieces === 1 ? '' : 's'}</b> of this work order still to do at this operation. Finish the job card only if
              no more pieces will be made here.
            </div>
          )}

          {/* Final batch entry (quantity mode only — with lots, pieces are recorded one by one) */}
          <div className={pieceMode ? 'hidden' : undefined}>
            <p className="text-sm font-semibold text-foreground mb-3">Log Final Batch (optional)</p>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Good Qty">
                <Input
                  type="number" min={0} value={finalGoodQty}
                  onChange={(e) => setFinalGoodQty(Number(e.target.value))}
                  className="text-2xl h-16 text-center font-bold"
                  inputMode="numeric"
                />
              </FormField>
              <FormField label="Reject Qty">
                <Input
                  type="number" min={0} value={finalRejectQty}
                  onChange={(e) => setFinalRejectQty(Number(e.target.value))}
                  className="text-2xl h-16 text-center font-bold"
                  inputMode="numeric"
                />
              </FormField>
            </div>
            {finalRejectQty > 0 && (
              <div className="mt-3">
                <p className="text-sm font-medium mb-2">Reject Reasons</p>
                <div className="grid grid-cols-2 gap-2">
                  {REJECT_REASONS.map((reason) => (
                    <label key={reason} className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent">
                      <Checkbox
                        checked={finalRejectReasons.includes(reason)}
                        onCheckedChange={(checked) => {
                          if (checked) setFinalRejectReasons((r) => [...r, reason])
                          else setFinalRejectReasons((r) => r.filter((x) => x !== reason))
                        }}
                      />
                      <span className="text-sm">{reason.replace(/_/g, ' ')}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Final summary after this batch */}
          {(finalGoodQty > 0 || finalRejectQty > 0) && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
              <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-1.5">After This Entry</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-xl font-bold text-emerald-700">{goodQtyNum + finalGoodQty}</p>
                  <p className="text-xs text-emerald-600">Good</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-red-600">{rejectQtyNum + finalRejectQty}</p>
                  <p className="text-xs text-red-500">Reject</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-slate-600">{Math.max(0, remaining - finalGoodQty - finalRejectQty)}</p>
                  <p className="text-xs text-muted-foreground">Remaining</p>
                </div>
              </div>
            </div>
          )}

          {remaining > 0 && finalGoodQty === 0 && finalRejectQty === 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 flex items-start gap-2 text-sm text-amber-800">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              {remaining} pieces still remaining. You can complete anyway or log them above first.
            </div>
          )}
        </div>
      </Modal>

      {/* Machine Selection Modal */}
      <Modal
        open={machineSelectOpen}
        onOpenChange={(open) => { setMachineSelectOpen(open); if (!open) setSelectedMachineId('') }}
        title="Select Machine"
        footer={
          <>
            <Button variant="outline" onClick={() => setMachineSelectOpen(false)}>Cancel</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700"
              disabled={!selectedMachineId || startMutation.isPending}
              onClick={() => startMutation.mutate(selectedMachineId)}
            >
              {startMutation.isPending ? 'Starting...' : 'Start Job'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            This job card has no machine pre-assigned. Select the machine you will be working on.
          </p>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {machinesList.length === 0 && (
              <p className="text-sm text-center text-muted-foreground py-4">Loading machines...</p>
            )}
            {machinesList.map((m: any) => (
              <button
                key={m.id}
                className={cn(
                  'w-full text-left rounded-lg border p-3 transition-colors',
                  selectedMachineId === m.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-accent'
                )}
                onClick={() => setSelectedMachineId(m.id)}
              >
                <p className="font-semibold text-foreground font-mono">{m.code}</p>
                <p className="text-sm text-muted-foreground">{m.name}</p>
                <span className={cn(
                  'text-xs font-medium mt-1 inline-block',
                  m.currentStatus === 'IDLE' ? 'text-emerald-600' : 'text-amber-600'
                )}>
                  {m.currentStatus}
                </span>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  )
}
