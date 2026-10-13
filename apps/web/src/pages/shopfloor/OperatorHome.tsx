import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, AlertTriangle, ArrowRight, Calendar, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, Clock, Cpu,
  Hand, History, Layers, Package, RefreshCw, Wrench,
} from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useLiveEvents } from '@/lib/live'
import type { MyQueue, QueueMachine, TaskSummary } from '@/types/production'
import { TaskCard } from '@/components/shopfloor/task/TaskCard'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { TASK_LIVE_EVENTS, errMsg, type TaskLivePayload } from '@/components/shopfloor/task/taskUi'

const ACTIVITY_LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}

const MACHINE_TONE: Record<string, string> = {
  RUNNING: 'bg-emerald-100 text-emerald-800', IDLE: 'bg-slate-100 text-slate-700', BREAKDOWN: 'bg-red-100 text-red-800',
  MAINTENANCE: 'bg-amber-100 text-amber-800', OFFLINE: 'bg-slate-200 text-slate-600',
}

function getShiftLabel(date: Date): string {
  const h = date.getHours()
  if (h >= 6 && h < 14) return 'Morning Shift (06:00–14:00)'
  if (h >= 14 && h < 22) return 'Afternoon Shift (14:00–22:00)'
  return 'Night Shift (22:00–06:00)'
}

/** Live events reload the queue at most this often */
const QUEUE_RELOAD_MS = 1500

const PRIORITY_COLOR: Record<string, string> = {
  URGENT: 'bg-red-100 text-red-700 border-red-300',
  HIGH: 'bg-orange-100 text-orange-700 border-orange-300',
  NORMAL: 'bg-slate-100 text-slate-600 border-slate-200',
  LOW: 'bg-slate-50 text-slate-500 border-slate-200',
}

/**
 * Operator home = "My work": running task, my machines' queues in order (first = NEXT), tasks I can take.
 * Older work orders (released before tasks) still show their job cards, which open the old job screen.
 */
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

  // ── Older (job-card) work orders ──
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

  // Reload the queue at most once per 1.5 s however busy the floor is, without cancelling a load already on the way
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

  // Live: tasks / pieces / timers changed — only the ones that touch my work (every tablet hears the whole floor).
  // Work-order level events (no task / machine: tasks split, released, held) may bring new tasks to take, so they pass.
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
  // Old job-card events
  useLiveEvents(['job-activity', 'piece-completed', 'job-started', 'job-completed', 'machine-status-changed'], () => {
    void refetchMy()
    void refetchAvail()
    reloadQueue()
  })

  // ── Take a task ──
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
    onError: (e) => {
      toast({ title: 'Cannot take the task', description: errMsg(e), variant: 'destructive' })
      void refetchQueue()
    },
  })
  // Browser offline: the take waits (paused) and is sent when the connection is back — say so once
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

  /** Take: on my only machine of that type straight away, else ask which machine */
  const take = (t: TaskSummary) => {
    const fit = myMachines.filter((m) => !t.machineType || m.machineType === t.machineType)
    if (fit.length === 1) takeMutation.mutate({ task: t, machineId: fit[0].id })
    else setTakeTarget(t)
  }
  const openTask = (t: TaskSummary) => navigate(`/shopfloor/task/${t.id}`)

  const jobs: any[] = Array.isArray(myJobsRaw) ? myJobsRaw : []
  const available: any[] = Array.isArray(availableRaw) ? availableRaw : []
  const history: any[] = Array.isArray(historyRaw) ? historyRaw : []
  const activeJobs = jobs.filter((j) => j.status === 'IN_PROGRESS' || j.status === 'PAUSED')
  const myAssignedJobs = jobs.filter((j) => j.status === 'ASSIGNED' || j.status === 'PENDING')
  const myJobIds = new Set(jobs.map((j) => j.id))
  const openJobs = available.filter((j) => !myJobIds.has(j.id))
  const legacyCount = myAssignedJobs.length + openJobs.length
  const [showLegacy, setShowLegacy] = useState(false)

  // Today's numbers failed to load: show dashes, not a false 0
  const noSummary = summaryFailed && !summary
  const totalGood = noSummary ? '—' : summary?.goodQty ?? 0
  const totalReject = noSummary ? '—' : summary?.rejectQty ?? 0
  const efficiency = noSummary ? '—' : `${summary?.yieldPct ?? 0}%`
  const displayName = user?.name ?? user?.email?.split('@')[0] ?? 'Operator'
  const nothingQueued = !loadingQueue && groups.every((g) => g.tasks.length === 0)

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Shift header */}
      <ShiftHeader name={displayName} email={user?.email} />

      <div className="space-y-5 p-4">
        {/* Today's stats */}
        <div className="grid grid-cols-4 gap-2">
          <Stat icon={<Package className="mx-auto mb-1 h-5 w-5 text-emerald-500" />} value={totalGood} label="Good Pcs" tone="text-emerald-600" />
          <Stat icon={<AlertTriangle className="mx-auto mb-1 h-5 w-5 text-red-500" />} value={totalReject} label="Rejected" tone="text-red-600" />
          <Stat icon={<Clock className="mx-auto mb-1 h-5 w-5 text-primary" />} value={efficiency} label="Efficiency" tone="text-primary" />
          <Stat icon={<CheckCircle2 className="mx-auto mb-1 h-5 w-5 text-violet-500" />} value={summary?.completedToday ?? history.length} label="Done Today" tone="text-violet-600" />
        </div>
        {noSummary && (
          <div className="-mt-3 flex items-center justify-between gap-2 text-sm text-red-700">
            <span>Could not load today's numbers.</span>
            <Button variant="outline" className="h-10" onClick={() => refetchSummary()}>Try again</Button>
          </div>
        )}

        {/* No employee linked warning */}
        {!user?.employeeId && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="text-sm font-semibold text-amber-800">Account not linked to employee</p>
              <p className="mt-0.5 text-xs text-amber-700">
                Your user has no employee record linked. Ask admin to link your account — your tasks and times cannot be shown or recorded until then.
              </p>
            </div>
          </div>
        )}

        {queueFailed && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1">
              <p className="font-semibold">Could not load your work</p>
              <p>{errMsg(queueError)}</p>
            </div>
            <Button variant="outline" className="h-11" onClick={() => refetchQueue()}>Try again</Button>
          </div>
        )}

        {/* Running now */}
        {(myRunning.length > 0 || activeJobs.length > 0) && (
          <section>
            <div className="mb-3 flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />
              <h2 className="text-base font-bold text-foreground">Running now</h2>
              <Badge variant="secondary">{myRunning.length + activeJobs.length}</Badge>
            </div>
            <div className="space-y-3">
              {myRunning.map((t) => <TaskCard key={t.id} task={t} variant="running" showMachine onOpen={() => openTask(t)} />)}
              {activeJobs.map((job) => <LegacyRunningCard key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
            </div>
          </section>
        )}

        {/* On my machines */}
        {!!user?.employeeId && (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-base font-bold text-foreground">On my machines</h2>
                {loadingQueue && <span className="text-xs text-muted-foreground">Loading…</span>}
              </div>
              <Button variant="ghost" className="h-11" onClick={() => refetchQueue()} aria-label="Refresh">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>

            {nothingQueued && !queueFailed && (
              <div className="rounded-xl border bg-white p-6 text-center">
                <CheckCircle2 className="mx-auto mb-2 h-9 w-9 text-slate-300" />
                <p className="font-medium text-muted-foreground">Nothing queued for you right now</p>
                <p className="mt-1 text-sm text-muted-foreground">Take a task below, or ask the planner.</p>
              </div>
            )}

            <div className="space-y-5">
              {groups.filter((g) => g.tasks.length > 0).map((g) => {
                const waitingTasks = g.tasks.filter((t) => !myRunning.some((r) => r.id === t.id))
                const runningHere = g.tasks.filter((t) => myRunning.some((r) => r.id === t.id))
                const next = waitingTasks.find((t) => t.status !== 'IN_PROGRESS') ?? null
                const rest = waitingTasks.filter((t) => t !== next)
                return (
                  <div key={g.machine?.id ?? 'none'} className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-lg font-bold">{g.machine ? g.machine.code : 'No machine yet'}</span>
                      {g.machine && <span className="text-sm text-muted-foreground">{g.machine.name}</span>}
                      {g.machine && (
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', MACHINE_TONE[g.machine.status] ?? 'bg-slate-100')}>{g.machine.status}</span>
                      )}
                      <Badge variant="outline">{g.tasks.length} task{g.tasks.length === 1 ? '' : 's'}</Badge>
                      {runningHere.length > 0 && <span className="text-xs font-semibold text-emerald-700">running: {runningHere.map((t) => t.woNo).join(', ')}</span>}
                    </div>
                    {next && <TaskCard task={next} variant="next" onOpen={() => openTask(next)} />}
                    {rest.map((t) => <TaskCard key={t.id} task={t} onOpen={() => openTask(t)} />)}
                    {!next && !rest.length && <p className="text-sm text-muted-foreground">Nothing else queued on this machine.</p>}
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Can take */}
        {!!user?.employeeId && canTake.length > 0 && (
          <section>
            <div className="mb-3 flex items-center gap-2">
              <Hand className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-bold text-foreground">Can take</h2>
              <Badge variant="outline">{canTake.length}</Badge>
              <span className="text-xs text-muted-foreground">open tasks for machines like yours</span>
            </div>
            {takeWaiting && <p className="mb-2 text-sm font-medium text-amber-800">Waiting for connection — will send when back</p>}
            <div className="space-y-2">
              {canTake.map((t) => (
                <TaskCard
                  key={t.id}
                  task={t}
                  showMachine
                  onOpen={() => openTask(t)}
                  action={
                    <Button className="h-14 min-w-[6rem] bg-emerald-600 text-lg font-bold text-white hover:bg-emerald-700"
                      disabled={takeMutation.isPending} onClick={() => take(t)}>
                      Take
                    </Button>
                  }
                />
              ))}
            </div>
          </section>
        )}

        {/* Older work orders: job cards */}
        {legacyCount > 0 && (
          <section>
            <button type="button" className="mb-3 flex min-h-[2.75rem] w-full items-center gap-2 text-left" onClick={() => setShowLegacy((v) => !v)}>
              <History className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-bold text-foreground">Older job cards</h2>
              <Badge variant="outline">{legacyCount}</Badge>
              <span className="text-xs text-muted-foreground">work orders released before tasks</span>
              <span className="ml-auto text-muted-foreground">{showLegacy || myAssignedJobs.length > 0 ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}</span>
            </button>
            {(showLegacy || myAssignedJobs.length > 0) && (
              <div className="space-y-2">
                {myAssignedJobs.map((job) => (
                  <LegacyRow key={job.id} job={job} mine onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />
                ))}
                {showLegacy && openJobs.map((job) => (
                  <LegacyRow key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />
                ))}
                {!showLegacy && openJobs.length > 0 && (
                  <Button variant="ghost" className="h-11 w-full" onClick={() => setShowLegacy(true)}>Show {openJobs.length} more</Button>
                )}
              </div>
            )}
          </section>
        )}

        {loadingMy && loadingQueue && <div className="py-12 text-center text-muted-foreground">Loading your work…</div>}

        {/* Completed today */}
        {history.length > 0 && (
          <section>
            <div className="mb-3 flex items-center gap-2">
              <History className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-bold text-foreground">Completed Today</h2>
              <Badge variant="outline">{history.length}</Badge>
            </div>
            <div className="divide-y rounded-xl border bg-white shadow-sm">
              {history.map((job: any) => {
                const good = Number(job.goodQty || 0)
                const planned = Number(job.plannedQty || 0)
                const reject = Number(job.rejectQty || 0)
                return (
                  <button
                    key={job.id}
                    className="flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-slate-50"
                    onClick={() => navigate(`/shopfloor/job/${job.id}`)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        <span className="font-mono font-semibold text-foreground">{job.jcNo ?? job.woNo}</span>
                        <span className="truncate text-sm text-muted-foreground">{job.itemName}</span>
                      </div>
                      <p className="mt-0.5 pl-6 text-sm text-muted-foreground">
                        {job.operationName}{job.machineName && ` · ${job.machineName}`}
                        {job.completedAt && ` · ${format(new Date(job.completedAt), 'HH:mm')}`}
                      </p>
                    </div>
                    <div className="ml-3 shrink-0 text-right">
                      <p className="font-semibold tabular-nums">
                        <span className="text-emerald-600">{good}</span>
                        {reject > 0 && <span className="text-sm text-red-500"> / {reject} rej</span>}
                        <span className="text-sm text-muted-foreground"> / {planned}</span>
                      </p>
                      <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}
      </div>

      <MachinePickerDialog
        open={!!takeTarget}
        onOpenChange={(o) => { if (!o) setTakeTarget(null) }}
        machineType={takeTarget?.machineType ?? null}
        preferredIds={myMachines.map((m) => m.id)}
        title={takeTarget ? `Take ${takeTarget.woNo} · Op ${takeTarget.sequence} — on which machine?` : 'Which machine?'}
        confirmLabel="Take task"
        pending={takeMutation.isPending}
        onPick={(machineId) => takeTarget && takeMutation.mutate({ task: takeTarget, machineId })}
      />
    </div>
  )
}

/** Name and live clock — its own component so the clock's tick does not re-render the whole page every second */
function ShiftHeader({ name, email }: { name: string; email?: string | null }) {
  const [time, setTime] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="border-b bg-white px-4 py-4 shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{getShiftLabel(time)}</p>
          <h1 className="mt-0.5 text-xl font-bold text-foreground">{name}</h1>
          <p className="text-sm text-muted-foreground">{email}</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-4xl font-bold text-primary">{format(time, 'HH:mm:ss')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{format(time, 'EEE, dd MMM yyyy')}</p>
        </div>
      </div>
    </div>
  )
}

function Stat({ icon, value, label, tone }: { icon: React.ReactNode; value: React.ReactNode; label: string; tone: string }) {
  return (
    <div className="rounded-xl border bg-white p-3 text-center shadow-sm">
      {icon}
      <p className={cn('text-3xl font-bold', tone)}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{label}</p>
    </div>
  )
}

/** A running / paused job card of an older work order */
function LegacyRunningCard({ job, onOpen }: { job: any; onOpen: () => void }) {
  const good = Number(job.goodQty || 0)
  const planned = Number(job.plannedQty || 0)
  const pct = Number(job.progressPct ?? 0)
  const isIP = job.status === 'IN_PROGRESS'
  return (
    <button
      className={cn('w-full rounded-xl border-2 bg-white p-4 text-left shadow-sm transition-all active:scale-[0.98]', isIP ? 'border-emerald-400' : 'border-amber-400')}
      onClick={onOpen}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-bold text-foreground">{job.jcNo}</span>
            <StatusBadge status={job.status} />
            <span className="text-xs text-muted-foreground">job card</span>
          </div>
          <p className="truncate font-semibold text-foreground">{job.itemName}</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
            {job.operationName && <span><Wrench className="mr-1 inline h-3.5 w-3.5" />{job.operationName}</span>}
            {job.machineName && <span><Layers className="mr-1 inline h-3.5 w-3.5" />{job.machineName}</span>}
            {job.woNo && <span className="font-mono">WO: {job.woNo}</span>}
          </div>
          {job.current && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-800">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              {ACTIVITY_LABEL[job.current.activity] ?? job.current.activity}{job.current.pieceNo ? ` · piece ${job.current.pieceNo}` : ''}
              <span className="font-normal text-emerald-700">since {format(new Date(job.current.startedAt), 'HH:mm')}</span>
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className={cn('text-3xl font-bold tabular-nums', isIP ? 'text-emerald-600' : 'text-amber-600')}>
            {good}<span className="text-base text-muted-foreground">/{planned}</span>
          </p>
          <p className="text-xs text-muted-foreground">pcs</p>
        </div>
      </div>
      <Progress value={pct} className={cn('mt-3 h-2.5', isIP ? '[&>div]:bg-emerald-500' : '[&>div]:bg-amber-500')} />
      <p className={cn('mt-2 flex items-center justify-end gap-1 text-xs font-semibold', isIP ? 'text-emerald-700' : 'text-amber-700')}>
        {isIP ? 'Tap to continue' : 'Tap to resume'} <ArrowRight className="h-3 w-3" />
      </p>
    </button>
  )
}

/** A pending job card of an older work order */
function LegacyRow({ job, mine, onOpen }: { job: any; mine?: boolean; onOpen: () => void }) {
  return (
    <button
      className={cn('w-full rounded-xl border bg-white p-4 text-left shadow-sm transition-all hover:border-primary/50 active:scale-[0.98]', mine && 'border-2 border-primary/30')}
      onClick={onOpen}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-foreground">{job.jcNo}</span>
            {mine && <Badge variant="secondary" className="text-xs">Assigned to me</Badge>}
            {job.priority && job.priority !== 'NORMAL' && (
              <span className={cn('rounded border px-2 py-0.5 text-xs font-bold', PRIORITY_COLOR[job.priority] ?? '')}>{job.priority}</span>
            )}
          </div>
          <p className="truncate font-semibold text-foreground">{job.itemName}</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
            {job.operationName && <span><Wrench className="mr-1 inline h-3.5 w-3.5" />{job.operationName}</span>}
            {job.machineName && <span><Layers className="mr-1 inline h-3.5 w-3.5" />{job.machineName}</span>}
            {job.woNo && <span className="font-mono text-xs">WO: {job.woNo}</span>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xl font-bold tabular-nums text-foreground">{Number(job.plannedQty || 0)}</p>
          <p className="text-xs text-muted-foreground">pcs needed</p>
          {job.dueDate && (
            <p className="mt-1 flex items-center justify-end gap-1 text-xs text-muted-foreground">
              <Calendar className="h-3 w-3" />{format(new Date(job.dueDate), 'dd MMM')}
            </p>
          )}
          <ArrowRight className="ml-auto mt-1 h-4 w-4 text-muted-foreground" />
        </div>
      </div>
    </button>
  )
}
