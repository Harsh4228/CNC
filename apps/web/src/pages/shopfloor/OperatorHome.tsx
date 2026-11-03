import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, ChevronRight, RefreshCw, ScanLine, Search,
  Wrench, X, PlayCircle, Clock, CheckCircle2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useLiveEvents } from '@/lib/live'
import type { MyQueue, QueueMachine, TaskSummary } from '@/types/production'
import { QRScanner } from '@/components/shared/QRScanner'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { TASK_LIVE_EVENTS, errMsg, type TaskLivePayload } from '@/components/shopfloor/task/taskUi'

const QUEUE_RELOAD_MS = 1500

export default function OperatorHome() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: queue, isLoading: loadingQueue, isError: queueFailed, error: queueError, refetch: refetchQueue } = useQuery<MyQueue>({
    queryKey: ['my-queue'],
    queryFn: () => shopfloorApi.getMyQueue(),
    refetchInterval: 10000,
    enabled: !!user?.employeeId,
  })

  const { data: myJobsRaw, isLoading: loadingMy, refetch: refetchMy } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: shopfloorApi.getMyJobs,
    refetchInterval: 30000,
  })
  const { data: availableRaw, refetch: refetchAvail } = useQuery({
    queryKey: ['available-jobs'],
    queryFn: shopfloorApi.getAvailableJobs,
    refetchInterval: 30000,
  })
  const { data: summary, isError: summaryFailed, refetch: refetchSummary } = useQuery({
    queryKey: ['my-summary'],
    queryFn: shopfloorApi.getMySummary,
    refetchInterval: 30000,
  })
  const { data: historyRaw } = useQuery({
    queryKey: ['my-history'],
    queryFn: shopfloorApi.getMyHistory,
    refetchInterval: 60000,
  })

  // Throttled queue reload
  const lastQueueReload = useRef(0)
  const queueReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadQueue = () => {
    if (queueReloadTimer.current) return
    const wait = Math.max(0, lastQueueReload.current + QUEUE_RELOAD_MS - Date.now())
    queueReloadTimer.current = setTimeout(() => {
      queueReloadTimer.current = null
      lastQueueReload.current = Date.now()
      void qc.invalidateQueries({ queryKey: ['my-queue'] }, { cancelRefetch: false })
    }, wait)
  }
  useEffect(() => () => { if (queueReloadTimer.current) clearTimeout(queueReloadTimer.current) }, [])

  useLiveEvents(TASK_LIVE_EVENTS, (_e, d) => {
    const p = d as TaskLivePayload
    if (!p.taskId && !p.machineId) { reloadQueue(); return }
    const q = qc.getQueryData<MyQueue>(['my-queue'])
    const mine = !q ||
      (!!p.machineId && q.machines.some((g) => g.machine?.id === p.machineId)) ||
      (!!p.taskId && (q.machines.some((g) => g.tasks.some((t) => t.id === p.taskId)) || q.canTake.some((t) => t.id === p.taskId))) ||
      (!!p.operatorId && p.operatorId === user?.employeeId)
    if (mine) reloadQueue()
  })
  useLiveEvents(['job-activity', 'piece-completed', 'job-started', 'job-completed', 'machine-status-changed'], () => {
    void refetchMy(); void refetchAvail(); reloadQueue()
  })

  // Take a task
  const [takeTarget, setTakeTarget] = useState<TaskSummary | null>(null)
  const takeMutation = useMutation({
    mutationFn: (v: { task: TaskSummary; machineId: string }) => shopfloorApi.takeTask(v.task.id, { machineId: v.machineId }),
    onSuccess: (r: { machineId?: string | null }, v) => {
      const m = myMachines.find((x) => x.id === (r?.machineId ?? v.machineId))
      toast({ title: `Task ${v.task.taskNo} is yours`, description: m ? `Queued on ${m.code}.` : undefined })
      setTakeTarget(null)
      void qc.invalidateQueries({ queryKey: ['my-queue'] })
      navigate(`/shopfloor/task/${v.task.id}`)
    },
    onError: (e) => { toast({ title: 'Cannot take the task', description: errMsg(e), variant: 'destructive' }); void refetchQueue() },
  })
  const takeWaiting = takeMutation.isPaused
  useEffect(() => {
    if (takeWaiting) toast({ title: 'Waiting for connection', description: 'The take will be sent when the connection is back.' })
  }, [takeWaiting])

  const myEmployeeId = user?.employeeId ?? null
  const groups = queue?.machines ?? []
  const canTake = queue?.canTake ?? []
  const myMachines: QueueMachine[] = groups.map((g) => g.machine).filter((m): m is QueueMachine => !!m)
  const allTasks = groups.flatMap((g) => g.tasks)
  const myRunning = allTasks.filter((t) => t.operator?.id === myEmployeeId && (t.status === 'IN_PROGRESS' || t.status === 'PAUSED'))

  const take = (t: TaskSummary) => {
    const fit = myMachines.filter((m) => !t.machineType || m.machineType === t.machineType)
    if (fit.length === 1) takeMutation.mutate({ task: t, machineId: fit[0].id })
    else setTakeTarget(t)
  }
  const openTask = (t: TaskSummary) => navigate(`/shopfloor/task/${t.id}`)

  const jobs: any[] = Array.isArray(myJobsRaw) ? myJobsRaw : []
  const available: any[] = Array.isArray(availableRaw) ? availableRaw : []
  const history: any[] = Array.isArray(historyRaw) ? historyRaw : []
  const myJobIds = new Set(jobs.map((j) => j.id))
  const openJobs = available.filter((j) => !myJobIds.has(j.id))

  const noSummary = summaryFailed && !summary

  const tabletMachineId = (() => { try { return sessionStorage.getItem('tablet-machine-id') } catch { return null } })()
  const [machineFilter, setMachineFilter] = useState<string | null>(tabletMachineId)
  const [search, setSearch] = useState('')
  const [scanOpen, setScanOpen] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const [showTake, setShowTake] = useState(false)

  const q = search.trim().toLowerCase()
  const matchTask = (t: TaskSummary) => !q || [t.woNo, t.taskNo, t.itemCode, t.itemName, t.operationName, t.lotNo, t.machine?.code]
    .some((v) => v?.toLowerCase().includes(q))

  const selectedMachine = myMachines.find((m) => m.id === machineFilter) ?? null
  const onMachine = (t: TaskSummary) => !selectedMachine || t.machine?.id === selectedMachine.id
  const fitsMachine = (t: TaskSummary) => !selectedMachine || !t.machineType || t.machineType === selectedMachine.machineType

  const runningShown = myRunning.filter((t) => onMachine(t) && matchTask(t))
  const groupsShown = groups
    .filter((g) => !selectedMachine || g.machine?.id === selectedMachine.id)
    .map((g) => {
      const waiting = g.tasks.filter((t) => !myRunning.some((r) => r.id === t.id) && matchTask(t))
      const next = waiting.find((t) => t.status !== 'IN_PROGRESS') ?? null
      return { ...g, next, rest: waiting.filter((t) => t !== next) }
    })
    .filter((g) => g.next || g.rest.length)
  const takeShown = canTake.filter((t) => fitsMachine(t) && matchTask(t))
  const historyShown = history.filter((j: any) => !q || [j.jcNo, j.woNo, j.itemName, j.itemCode, j.operationName, j.machineName]
    .some((v: string | null | undefined) => v?.toLowerCase().includes(q)))

  const openSingleMatch = (text: string) => {
    const s = text.trim().toLowerCase()
    if (!s) return
    const hits = [...allTasks, ...canTake].filter((t) => [t.woNo, t.taskNo, t.itemCode, t.lotNo].some((v) => v?.toLowerCase() === s))
    const unique = [...new Map(hits.map((t) => [t.id, t])).values()]
    if (unique.length === 1) { openTask(unique[0]); return }
    setSearch(text.trim())
    if (!unique.length && ![...allTasks, ...canTake].some((t) => matchTask(t))) toast({ title: `Nothing found for "${text.trim()}"` })
  }

  const isLoading = loadingQueue || loadingMy
  const firstRunning = myRunning[0] ?? null

  // ── Loading state ──
  if (isLoading && !queue) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-border border-t-primary" />
          <p className="text-muted-foreground">Loading your work…</p>
        </div>
      </div>
    )
  }

  // ── Done Today overlay ──
  if (showDone) {
    return (
      <div className="min-h-screen bg-background">
        <div className="flex items-center gap-3 border-b border-border bg-background px-4 py-3">
          <button onClick={() => setShowDone(false)} className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground">
            <ChevronRight className="h-4 w-4 rotate-180" /> Back
          </button>
          <h1 className="text-base font-bold text-foreground">Done today</h1>
        </div>
        <div className="p-4 space-y-3">
          {historyShown.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <CheckCircle2 className="h-12 w-12 text-muted-foreground/20" />
              <p className="font-semibold text-muted-foreground">Nothing finished yet today</p>
            </div>
          ) : (
            historyShown.map((job: any) => {
              const good = Number(job.goodQty || 0)
              const reject = Number(job.rejectQty || 0)
              return (
                <button key={job.id}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 text-left shadow-sm hover:border-border/80"
                  onClick={() => navigate(`/shopfloor/job/${job.id}`)}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">{job.itemName ?? job.jcNo}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {job.operationName}{job.machineName && ` · ${job.machineName}`}
                      {job.completedAt && ` · ${format(new Date(job.completedAt), 'HH:mm')}`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xl font-bold tabular-nums text-emerald-600">{good}<span className="text-sm font-normal text-muted-foreground"> / {Number(job.plannedQty || 0)}</span></p>
                    {reject > 0 && <p className="text-xs font-semibold text-red-600">{reject} rejected</p>}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50" />
                </button>
              )
            })
          )}
        </div>
      </div>
    )
  }

  // ── Take a Job overlay ──
  if (showTake) {
    return (
      <div className="min-h-screen bg-background">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <button onClick={() => setShowTake(false)} className="flex items-center gap-2 text-sm font-semibold text-foreground hover:text-foreground">
            <ChevronRight className="h-4 w-4 rotate-180" /> Back
          </button>
          <h1 className="text-base font-bold text-foreground">Take a job</h1>
          <span className="ml-auto rounded-full bg-muted px-2.5 py-0.5 text-xs font-bold text-foreground">{takeShown.length}</span>
        </div>

        {/* Search */}
        <div className="px-4 pt-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') openSingleMatch(search) }}
              placeholder="WO, item, lot or task no…"
              className="h-11 w-full rounded-xl border border-border bg-card pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
            {search && (
              <button type="button" aria-label="Clear" onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="space-y-3 p-4">
          {takeWaiting && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 border border-amber-200">
              Waiting for connection — take will be sent when network is back
            </p>
          )}
          {takeShown.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <div className="h-16 w-16 rounded-2xl bg-card flex items-center justify-center">
                <Wrench className="h-8 w-8 text-muted-foreground" />
              </div>
              <p className="font-semibold text-foreground">No open jobs right now</p>
              <p className="text-sm text-muted-foreground">New jobs appear here when the planner releases them.</p>
            </div>
          ) : (
            takeShown.map((t) => {
              const pct = t.plannedQty > 0 ? Math.min(100, Math.round((t.qtyOk / t.plannedQty) * 100)) : 0
              return (
                <div key={t.id}
                  className="rounded-2xl border border-border bg-card p-4 backdrop-blur-sm">
                  <div className="mb-3">
                    <p className="text-xl font-bold text-foreground">{t.itemName ?? t.itemCode ?? t.woNo}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''}
                      {t.machineType && ` · ${t.machineType.replace(/_/g, ' ')}`}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">{t.woNo}</p>
                  </div>
                  <div className="mb-4 flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-blue-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">{t.qtyOk} / {t.plannedQty} pcs</span>
                  </div>
                  <button
                    type="button"
                    disabled={takeMutation.isPending}
                    onClick={() => take(t)}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors">
                    Take this job
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  // ── Main screen ──
  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Top bar */}
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <p className="flex-1 text-sm text-muted-foreground">
          Hi, <span className="font-semibold text-foreground">{user?.name ?? user?.email ?? 'Operator'}</span>
          {myRunning.length > 0 ? ' — continue where you left off.' : ' — what are you working on?'}
        </p>
        <button
          onClick={() => { void refetchQueue(); void refetchMy() }}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-card text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          aria-label="Refresh">
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {/* Error state */}
      {queueFailed && (
        <div className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
          <div className="flex-1">
            <p className="font-semibold text-red-700">Could not load your work</p>
            <p className="text-red-700">{errMsg(queueError)}</p>
          </div>
          <Button variant="outline" className="h-9 shrink-0 border-red-200 text-xs text-red-700 hover:bg-red-50" onClick={() => refetchQueue()}>Retry</Button>
        </div>
      )}

      {/* Search bar */}
      <div className="px-4 pt-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') openSingleMatch(search) }}
              placeholder="Search WO, item, lot…"
              className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
            {search && (
              <button type="button" aria-label="Clear" onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-card text-muted-foreground hover:bg-muted hover:text-foreground transition-colors border border-border"
            onClick={() => setScanOpen(true)}
            aria-label="Scan QR">
            <ScanLine className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* No employee linked warning */}
      {!user?.employeeId && (
        <div className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
          <div>
            <p className="font-semibold text-amber-800">Account not linked</p>
            <p className="mt-0.5 text-sm text-amber-800">Ask the admin to link your account to an employee — jobs cannot be tracked until then.</p>
          </div>
        </div>
      )}

      {/* ── RUNNING JOBS (Continue Job) ── */}
      {runningShown.length > 0 && (
        <div className="flex flex-1 flex-col px-4 pt-6 pb-4 space-y-4">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-card">
              <PlayCircle className="h-9 w-9 text-emerald-700" />
            </div>
            <p className="text-3xl font-bold text-foreground">Continue Job</p>
            <p className="mt-1 text-muted-foreground">Resume what's already running on this machine.</p>
          </div>

          <div className="space-y-3">
            {runningShown.map((t) => {
              const pct = t.plannedQty > 0 ? Math.min(100, Math.round((t.qtyOk / t.plannedQty) * 100)) : 0
              const isRunning = t.status === 'IN_PROGRESS'
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => openTask(t)}
                  className="w-full rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-left transition-all hover:border-emerald-300 hover:bg-emerald-500/15 active:scale-[0.99]">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xl font-bold text-foreground">{t.itemName ?? t.itemCode ?? t.woNo}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground">Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''}</p>
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{t.woNo}{t.machine?.code && ` · ${t.machine.code}`}</p>
                    </div>
                    <span className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-xs font-bold uppercase',
                      isRunning ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800',
                    )}>
                      {isRunning ? '● Running' : '⏸ Paused'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className={cn('h-full transition-all', isRunning ? 'bg-emerald-500' : 'bg-amber-500')} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">{t.qtyOk} / {t.plannedQty}</span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* ── QUEUED NEXT JOBS ── */}
      {runningShown.length === 0 && groupsShown.length > 0 && (
        <div className="flex flex-1 flex-col px-4 pt-6 pb-4 space-y-4">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-card">
              <Wrench className="h-9 w-9 text-blue-700" />
            </div>
            <p className="text-3xl font-bold text-foreground">Start a Job</p>
            <p className="mt-1 text-muted-foreground">Your next job is ready to begin.</p>
          </div>

          <div className="space-y-3">
            {groupsShown.map((g) => (
              <div key={g.machine?.id ?? 'none'} className="space-y-2">
                {g.machine && (
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {g.machine.code ?? g.machine.name ?? 'Machine'}
                  </p>
                )}
                {g.next && (
                  <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4">
                    <div className="mb-3">
                      <p className="text-xl font-bold text-foreground">{g.next.itemName ?? g.next.itemCode ?? g.next.woNo}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground">Op {g.next.sequence}{g.next.operationName ? ` · ${g.next.operationName}` : ''}</p>
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{g.next.woNo}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openTask(g.next!)}
                      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white hover:bg-blue-700 transition-colors">
                      {g.next.status === 'PAUSED' ? 'Resume' : 'Start'} →
                    </button>
                  </div>
                )}
                {g.rest.length > 0 && (
                  <div className="overflow-hidden rounded-2xl border border-border bg-card">
                    {g.rest.map((t, i) => (
                      <button key={t.id} type="button" onClick={() => openTask(t)}
                        className={cn('flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-card active:bg-muted', i > 0 && 'border-t border-border')}>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-foreground">{t.itemName ?? t.itemCode ?? t.woNo}</p>
                          <p className="truncate text-xs text-muted-foreground">Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''}</p>
                        </div>
                        <p className="shrink-0 text-sm font-bold tabular-nums text-muted-foreground">{t.plannedQty} <span className="text-xs font-normal text-slate-600">pcs</span></p>
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-600" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── EMPTY: only canTake available ── */}
      {runningShown.length === 0 && groupsShown.length === 0 && canTake.length > 0 && (
        <div className="flex flex-1 flex-col items-center justify-center px-4 pb-4 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-card">
            <Wrench className="h-9 w-9 text-blue-700" />
          </div>
          <p className="text-3xl font-bold text-foreground">Take a Job</p>
          <p className="mt-2 text-muted-foreground">You have {canTake.length} job{canTake.length === 1 ? '' : 's'} available to take.</p>
          <button
            type="button"
            onClick={() => setShowTake(true)}
            className="mt-6 flex h-14 items-center gap-2 rounded-2xl bg-blue-600 px-8 text-base font-bold text-white hover:bg-blue-700 transition-colors">
            See available jobs →
          </button>
        </div>
      )}

      {/* ── EMPTY: nothing ── */}
      {runningShown.length === 0 && groupsShown.length === 0 && canTake.length === 0 && !queueFailed && (
        <div className="flex flex-1 flex-col items-center justify-center px-4 pb-4 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-card">
            <CheckCircle2 className="h-9 w-9 text-muted-foreground" />
          </div>
          <p className="text-2xl font-bold text-foreground">No work assigned</p>
          <p className="mt-2 text-muted-foreground">Ask the planner to assign a job, or scan a job card.</p>
        </div>
      )}

      {/* Spacer before bottom actions */}
      <div className="flex-1" />

      {/* Bottom action buttons */}
      <div className="border-t border-border px-4 py-3 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {canTake.length > 0 && runningShown.length === 0 && groupsShown.length === 0 ? null : (
            <button
              type="button"
              onClick={() => setShowTake(true)}
              className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-muted transition-colors">
              Take a job
              {canTake.length > 0 && <span className="rounded-full bg-blue-600 px-2 py-0.5 text-xs font-bold text-white">{canTake.length}</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowDone(true)}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-muted transition-colors col-span-full">
            <Clock className="h-4 w-4" />
            Done today
            {history.length > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-foreground">{history.length}</span>}
          </button>
        </div>
      </div>

      {/* Bottom status bar */}
      {firstRunning && (
        <div className="border-t border-border bg-card px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="font-medium text-emerald-700">Active</span>
            <span className="text-muted-foreground">·</span>
            <span className="truncate text-foreground">{firstRunning.itemName ?? firstRunning.itemCode}</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono text-xs text-muted-foreground">{firstRunning.woNo}</span>
          </div>
        </div>
      )}

      {/* QR Scanner dialog */}
      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Scan job, item or lot</DialogTitle></DialogHeader>
          {scanOpen && <QRScanner onScan={(text) => { setScanOpen(false); openSingleMatch(text) }} />}
        </DialogContent>
      </Dialog>

      <MachinePickerDialog
        open={!!takeTarget}
        onOpenChange={(o) => { if (!o) setTakeTarget(null) }}
        machineType={takeTarget?.machineType ?? null}
        preferredIds={myMachines.map((m) => m.id)}
        title={takeTarget ? `Take ${takeTarget.itemName ?? takeTarget.woNo} · Op ${takeTarget.sequence} — on which machine?` : 'Which machine?'}
        confirmLabel="Take job"
        pending={takeMutation.isPending}
        onPick={(machineId) => takeTarget && takeMutation.mutate({ task: takeTarget, machineId })}
      />
    </div>
  )
}
