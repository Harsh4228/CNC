import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { AlertCircle, ArrowRight, Calendar, CheckCircle2, ChevronRight, Layers, ScanLine, Search, Wrench, X } from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useLiveEvents } from '@/lib/live'
import type { DowntimeReason, MyQueue, QueueMachine, TaskSummary } from '@/types/production'
import { QRScanner } from '@/components/shared/QRScanner'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { TASK_LIVE_EVENTS, errMsg, timerScope, type TaskLivePayload } from '@/components/shopfloor/task/taskUi'
import { JobControls } from '@/components/shopfloor/task/JobControls'
import { PauseTaskDialog } from '@/components/shopfloor/task/PauseTaskDialog'

const ACTIVITY_LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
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
 * Operator home, made for gloves and a tablet: one search / scan box and three tabs —
 * My work (running now, NEXT per machine, then the queue), Take a job, Done today. Every job card shows the part,
 * the operation and the quantity big, with one big button. Older work orders still show their job cards.
 */
export default function OperatorHome() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: queue, isLoading: loadingQueue, isError: queueFailed, error: queueError, refetch: refetchQueue } = useQuery<MyQueue>({
    queryKey: ['my-queue'],
    queryFn: () => shopfloorApi.getMyQueue(),
    // Not while a card button is saving — it would flash the card's old status
    refetchInterval: () => (qc.isMutating({ mutationKey: ['home-job-buttons'] }) ? false : 10000),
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
  // ── Job buttons on the cards: start / pause / resume without opening the job ──
  const [pauseTarget, setPauseTarget] = useState<TaskSummary | null>(null)
  const afterMachine = () => { void refetchQueue() }
  /** Show a card's new status at once; the server's answer (refetch) confirms it, an error puts it back */
  const patchCard = async (taskId: string, status: TaskSummary['status']) => {
    await qc.cancelQueries({ queryKey: ['my-queue'] })
    const prev = qc.getQueryData<MyQueue>(['my-queue'])
    if (prev) {
      const fix = (t: TaskSummary) => (t.id === taskId ? { ...t, status } : t)
      qc.setQueryData<MyQueue>(['my-queue'], { ...prev, machines: prev.machines.map((g) => ({ ...g, tasks: g.tasks.map(fix) })), canTake: prev.canTake.map(fix) })
    }
    return { prev }
  }
  const unpatch = (ctx?: { prev?: MyQueue }) => { if (ctx?.prev) qc.setQueryData(['my-queue'], ctx.prev) }
  // One queue for the card buttons: a resume tapped right after a pause is sent after it
  const cardScope = { id: 'home-job-buttons' }
  const startMachine = useMutation({
    scope: cardScope,
    mutationKey: ['home-job-buttons'],
    // Open the job at once to pick the pieces; it shows as started while the server confirms
    onMutate: (v: { task: TaskSummary; machineId?: string | null }) => { const ctx = patchCard(v.task.id, 'IN_PROGRESS'); navigate(`/shopfloor/task/${v.task.id}`); return ctx },
    mutationFn: (v: { task: TaskSummary; machineId?: string | null }) => shopfloorApi.startTask(v.task.id, v.machineId ? { machineId: v.machineId } : {}),
    onSuccess: (_r, v) => { toast({ title: 'Job started' }); afterMachine(); void qc.invalidateQueries({ queryKey: ['task', v.task.id] }) },
    onError: (e, v, ctx) => { unpatch(ctx); toast({ title: 'Cannot start the job', description: errMsg(e), variant: 'destructive' }); afterMachine(); void qc.invalidateQueries({ queryKey: ['task', v.task.id] }) },
  })
  const pauseMachine = useMutation({
    scope: cardScope,
    mutationKey: ['home-job-buttons'],
    onMutate: (v: { task: TaskSummary; reason: DowntimeReason; notes: string }) => { setPauseTarget(null); return patchCard(v.task.id, 'PAUSED') },
    mutationFn: (v: { task: TaskSummary; reason: DowntimeReason; notes: string }) => shopfloorApi.pauseTask(v.task.id, { reason: v.reason, notes: v.notes || undefined }),
    onSuccess: (r: { maintenanceTicketId?: string | null }, v) => {
      setPauseTarget(null)
      toast({ title: 'Job paused', description: v.reason === 'BREAKDOWN' || r?.maintenanceTicketId ? 'Maintenance ticket raised — the maintenance team is notified.' : undefined })
      afterMachine()
    },
    onError: (e, _v, ctx) => { unpatch(ctx); toast({ title: 'Cannot pause the job', description: errMsg(e), variant: 'destructive' }); afterMachine() },
  })
  const resumeMachine = useMutation({
    scope: cardScope,
    mutationKey: ['home-job-buttons'],
    onMutate: (t: TaskSummary) => patchCard(t.id, 'IN_PROGRESS'),
    mutationFn: (t: TaskSummary) => shopfloorApi.resumeTask(t.id),
    onSuccess: () => { toast({ title: 'Job running again' }); afterMachine() },
    onError: (e, _v, ctx) => { unpatch(ctx); toast({ title: 'Cannot resume the job', description: errMsg(e), variant: 'destructive' }); afterMachine() },
  })
  /** The job buttons for one card — the machine's own buttons are inside the job screen */
  const jobButtons = (t: TaskSummary, machineId?: string | null) => {
    return (
      <JobControls
        state={t.status === 'IN_PROGRESS' ? 'RUNNING' : t.status === 'PAUSED' ? 'PAUSED' : 'NOT_STARTED'}
        pending={null}
        onStart={() => { const m = t.machine?.id ?? machineId; if (m) startMachine.mutate({ task: t, machineId: m }); else openTask(t) }}
        onPause={() => setPauseTarget(t)}
        onResume={() => resumeMachine.mutate(t)}
        onOpen={() => openTask(t)} />
    )
  }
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

  /** Take: the operation decides the machine — the planned one, else my only machine of that type; ask only when several fit */
  const take = (t: TaskSummary) => {
    if (t.machine?.id) { takeMutation.mutate({ task: t, machineId: t.machine.id }); return }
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
  const [showLegacy, setShowLegacy] = useState(false)

  // Today's numbers failed to load: show dashes, not a false 0
  const noSummary = summaryFailed && !summary
  const totalGood = noSummary ? '—' : summary?.goodQty ?? 0
  const totalReject = noSummary ? '—' : summary?.rejectQty ?? 0

  // ── Simple view: search / scan + three tabs ──
  const [tab, setTab] = useState<'work' | 'take' | 'done'>('work')
  const [search, setSearch] = useState('')
  const [scanOpen, setScanOpen] = useState(false)
  // First visit on this device: a short "how to use" card until the operator taps "Got it"
  const guideKey = `operator-guide-seen:${user?.id ?? 'anon'}`
  const [showGuide, setShowGuide] = useState(() => { try { return localStorage.getItem(guideKey) !== '1' } catch { return true } })
  const hideGuide = () => { setShowGuide(false); try { localStorage.setItem(guideKey, '1') } catch { /* private mode */ } }
  const q = search.trim().toLowerCase()
  const matchTask = (t: TaskSummary) => !q || [t.woNo, t.taskNo, t.itemCode, t.itemName, t.operationName, t.lotNo, t.machine?.code]
    .some((v) => v?.toLowerCase().includes(q))
  const matchJob = (j: any) => !q || [j.jcNo, j.woNo, j.itemName, j.itemCode, j.operationName, j.machineName]
    .some((v: string | null | undefined) => v?.toLowerCase().includes(q))
  const runningShown = myRunning.filter(matchTask)
  const groupsShown = groups
    .map((g) => {
      const waiting = g.tasks.filter((t) => !myRunning.some((r) => r.id === t.id) && matchTask(t))
      // NEXT = first in the machine's queue order that is not running; the rest follow as one-line rows
      const next = waiting.find((t) => t.status !== 'IN_PROGRESS') ?? null
      return { ...g, next, rest: waiting.filter((t) => t !== next) }
    })
    .filter((g) => g.next || g.rest.length)
  const takeShown = canTake.filter(matchTask)
  const activeJobsShown = activeJobs.filter(matchJob)
  const legacyMine = myAssignedJobs.filter(matchJob)
  const legacyOpen = openJobs.filter(matchJob)
  const historyShown = history.filter(matchJob)
  const workCount = myRunning.length + activeJobs.length + allTasks.filter((t) => !myRunning.some((r) => r.id === t.id)).length

  /** Scan / Enter: exactly one job matches → open it */
  const openSingleMatch = (text: string) => {
    const s = text.trim().toLowerCase()
    if (!s) return
    const hits = [...allTasks, ...canTake].filter((t) => [t.woNo, t.taskNo, t.itemCode, t.lotNo].some((v) => v?.toLowerCase() === s))
    const unique = [...new Map(hits.map((t) => [t.id, t])).values()]
    if (unique.length === 1) { openTask(unique[0]); return }
    setSearch(text.trim())
    if (!unique.length && ![...allTasks, ...canTake].some((t) => matchTask(t))) toast({ title: `Nothing found for "${text.trim()}"` })
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <div className="space-y-3 p-3 sm:space-y-4 sm:p-4">
        {noSummary && (
          <div className="flex items-center justify-between gap-2 text-sm text-red-700">
            <span>Could not load today's numbers.</span>
            <Button variant="outline" className="h-10" onClick={() => refetchSummary()}>Try again</Button>
          </div>
        )}
        {!user?.employeeId && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold text-amber-800">Your login is not linked to an employee</p>
              <p className="mt-0.5 text-sm text-amber-700">Ask the admin to link it — until then your jobs and times cannot be shown or recorded.</p>
            </div>
          </div>
        )}

        {showGuide && <FirstTimeGuide onClose={hideGuide} />}

        {/* One control panel: today's numbers + find / scan on top, the three tabs below — the job's operation decides the machine */}
        <div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
          <div className="flex flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
            <div className="flex items-center justify-between gap-4 lg:justify-start">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Today</p>
              <div className="flex divide-x rounded-xl border bg-slate-50">
                <TodayStat value={totalGood} label="Good" tone="text-emerald-600" />
                <TodayStat value={totalReject} label="Rejected" tone="text-red-600" />
                <TodayStat value={summary?.completedToday ?? history.length} label="Done" tone="text-violet-600" />
              </div>
            </div>
            <div className="flex gap-2 lg:w-[28rem]">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') openSingleMatch(search) }}
                  placeholder="WO, item or lot no…"
                  className="h-11 w-full rounded-xl border bg-slate-50 pl-10 pr-10 text-base outline-none transition-colors focus:border-primary focus:bg-white sm:h-12"
                />
                {search && (
                  <button type="button" aria-label="Clear" onClick={() => setSearch('')}
                    className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-slate-100">
                    <X className="h-5 w-5" />
                  </button>
                )}
              </div>
              <Button className="h-11 shrink-0 rounded-xl px-4 text-base sm:h-12" onClick={() => setScanOpen(true)}><ScanLine className="mr-1.5 h-5 w-5" />Scan</Button>
            </div>
          </div>

          {/* Three tabs instead of one long page */}
          <div className="grid grid-cols-3 border-t">
            <TabButton active={tab === 'work'} onClick={() => setTab('work')} label="My work" count={workCount} />
            <TabButton active={tab === 'take'} onClick={() => setTab('take')} label="Take a job" short="Take" count={canTake.length} />
            <TabButton active={tab === 'done'} onClick={() => setTab('done')} label="Done today" short="Done" count={history.length} />
          </div>
        </div>

        {queueFailed && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1"><p className="font-semibold">Could not load your work</p><p>{errMsg(queueError)}</p></div>
            <Button variant="outline" className="h-11" onClick={() => refetchQueue()}>Try again</Button>
          </div>
        )}
        {(loadingQueue || loadingMy) && <MachineLoader label="Loading your work..." />}

        {/* ── MY WORK ── */}
        {tab === 'work' && !loadingQueue && (
          <div className="app-panel-enter space-y-5">
            {(runningShown.length > 0 || activeJobsShown.length > 0) && (
              <Section title="Running now" dot>
                <CardGrid>
                  {runningShown.map((t) => (
                    <JobCard key={t.id} task={t} tone="running" onOpen={() => openTask(t)} action={jobButtons(t)} />
                  ))}
                  {activeJobsShown.map((job) => <LegacyRunningCard key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
                </CardGrid>
              </Section>
            )}

            {groupsShown.map((g) => (
              <Section key={g.machine?.id ?? 'none'}
                title={g.machine ? `Next on ${g.machine.code ?? g.machine.name}` : 'Next — no machine yet'}
                note={g.machine?.status && g.machine.status !== 'RUNNING' && g.machine.status !== 'IDLE' ? g.machine.status : undefined}>
                {g.next && (
                  <CardGrid>
                    <JobCard task={g.next} tone="next" onOpen={() => openTask(g.next!)} action={jobButtons(g.next, g.machine?.id)} />
                  </CardGrid>
                )}
                {g.rest.length > 0 && (
                  <>
                    <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Then</p>
                    <CardGrid>
                      {g.rest.map((t) => <QueueCard key={t.id} task={t} onOpen={() => openTask(t)} />)}
                    </CardGrid>
                  </>
                )}
              </Section>
            ))}

            {!queueFailed && runningShown.length === 0 && activeJobsShown.length === 0 && groupsShown.length === 0 && (
              <EmptyState
                title={q ? `No job matches "${search.trim()}"` : 'No work on your machines'}
                hint={q ? 'Clear the search, or look in "Take a job".' : 'Open "Take a job" to pick one, or ask the supervisor.'}
                action={!q && canTake.length > 0 ? <Button className="h-12 px-6 text-base" onClick={() => setTab('take')}>Take a job ({canTake.length})</Button> : undefined} />
            )}

            {/* Older work orders (job cards) */}
            {(legacyMine.length > 0 || legacyOpen.length > 0) && (
              <Section title="Older job cards" muted>
                <CardGrid>
                  {legacyMine.map((job) => <LegacyCard key={job.id} job={job} mine onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
                  {(showLegacy ? legacyOpen : []).map((job) => <LegacyCard key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
                </CardGrid>
                {!showLegacy && legacyOpen.length > 0 && (
                  <Button variant="outline" className="h-12 w-full" onClick={() => setShowLegacy(true)}>Show {legacyOpen.length} open job card{legacyOpen.length === 1 ? '' : 's'}</Button>
                )}
              </Section>
            )}
          </div>
        )}

        {/* ── TAKE A JOB ── */}
        {tab === 'take' && !loadingQueue && (
          <div className="app-panel-enter space-y-3">
            {takeWaiting && <p className="text-sm font-medium text-amber-800">Waiting for connection — the take is sent when it is back</p>}
            {takeShown.length > 0 && (
              <CardGrid>
                {takeShown.map((t) => (
                  <JobCard key={t.id} task={t} onOpen={() => openTask(t)} showMachineType
                    action={<BigAction tone="take" disabled={takeMutation.isPending} onClick={() => take(t)}>Take</BigAction>} />
                ))}
              </CardGrid>
            )}
            {takeShown.length === 0 && (
              <EmptyState title={q ? `No open job matches "${search.trim()}"` : 'No open jobs to take'}
                hint="New jobs appear here when the planner releases them." />
            )}
          </div>
        )}

        {/* ── DONE TODAY ── */}
        {tab === 'done' && <div className="app-panel-enter">{
          historyShown.length === 0
            ? <EmptyState title="Nothing finished yet today" hint="Finished jobs appear here." />
            : (
              <CardGrid>
                {historyShown.map((job: any) => {
                  const good = Number(job.goodQty || 0)
                  const reject = Number(job.rejectQty || 0)
                  return (
                    <button key={job.id} className="flex h-full w-full flex-col gap-2 rounded-xl border bg-white p-4 text-left shadow-sm hover:border-primary/40 active:scale-[0.99] sm:rounded-2xl"
                      onClick={() => navigate(`/shopfloor/job/${job.id}`)}>
                      <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-4 w-4" />DONE{job.completedAt && ` · ${format(new Date(job.completedAt), 'HH:mm')}`}</span>
                      <p className="line-clamp-2 font-semibold leading-tight sm:text-lg">{job.itemName ?? job.jcNo}</p>
                      <p className="text-sm text-muted-foreground">{job.operationName}{job.machineName && ` · ${job.machineName}`}</p>
                      <div className="mt-auto flex items-baseline justify-between gap-2 border-t pt-2">
                        <p className="text-xl font-bold tabular-nums text-emerald-600 sm:text-2xl">{good}<span className="text-base font-normal text-muted-foreground"> / {Number(job.plannedQty || 0)}</span></p>
                        {reject > 0 && <p className="text-sm font-semibold text-red-600">{reject} rejected</p>}
                      </div>
                    </button>
                  )
                })}
              </CardGrid>
            )
        }</div>}
      </div>

      {/* Scan a WO / item / lot QR or barcode */}
      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Scan job, item or lot</DialogTitle></DialogHeader>
          {scanOpen && <QRScanner onScan={(text) => { setScanOpen(false); openSingleMatch(text) }} />}
        </DialogContent>
      </Dialog>

      <PauseTaskDialog subject="job" open={!!pauseTarget} onOpenChange={(o) => { if (!o) setPauseTarget(null) }} pending={pauseMachine.isPending}
        onConfirm={(reason, notes) => pauseTarget && pauseMachine.mutate({ task: pauseTarget, reason, notes })} />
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

function TodayStat({ value, label, tone }: { value: React.ReactNode; label: string; tone: string }) {
  return (
    <div className="min-w-[4rem] px-3 py-1.5 text-center sm:min-w-[4.5rem]">
      <p className={cn('text-lg font-bold tabular-nums leading-tight', tone)}>{value}</p>
      <p className="text-[11px] font-medium leading-tight text-muted-foreground">{label}</p>
    </div>
  )
}

function TabButton({ active, onClick, label, short, count }: { active: boolean; onClick: () => void; label: string; short?: string; count: number }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn('flex h-12 items-center justify-center gap-2 border-b-[3px] text-sm font-semibold transition-colors duration-200 ease-out motion-reduce:transition-none sm:h-14 sm:text-base',
        active ? 'border-primary bg-primary/5 text-primary' : 'border-transparent text-muted-foreground hover:bg-slate-50 hover:text-foreground')}>
      <span className="hidden sm:inline">{label}</span><span className="sm:hidden">{short ?? label}</span>
      <span className={cn('min-w-[1.5rem] rounded-full px-1.5 text-xs font-bold leading-5 sm:text-sm', active ? 'bg-primary text-primary-foreground' : 'bg-slate-100 text-slate-600')}>{count}</span>
    </button>
  )
}

function Section({ title, note, dot, muted, children }: { title: string; note?: string; dot?: boolean; muted?: boolean; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        {dot && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />}
        <h2 className={cn('text-base font-bold sm:text-lg', muted && 'text-muted-foreground')}>{title}</h2>
        {note && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">{note}</span>}
      </div>
      {children}
    </section>
  )
}

/** Small job cards side by side: one column on a phone, two on a tablet, three or four on a wide screen */
function CardGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{children}</div>
}

const ACTION_TONE = {
  running: 'bg-emerald-600 hover:bg-emerald-700',
  resume: 'bg-amber-600 hover:bg-amber-700',
  start: 'bg-blue-600 hover:bg-blue-700',
  take: 'bg-slate-800 hover:bg-slate-900',
}

function BigAction({ tone, onClick, disabled, children }: { tone: keyof typeof ACTION_TONE; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Button disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick() }}
      className={cn('h-11 w-full rounded-xl text-base font-bold tracking-wide shadow-sm', 'text-white', ACTION_TONE[tone])}>
      {children}<ArrowRight className="ml-1.5 h-4 w-4" />
    </Button>
  )
}

/** Neutral white cards; the job state shows only as a left accent line, a dot and the label colour */
const CARD_TONE = {
  running: { text: 'text-emerald-700', dot: 'bg-emerald-500', accent: 'border-l-emerald-500', label: 'Running' },
  paused: { text: 'text-amber-700', dot: 'bg-amber-500', accent: 'border-l-amber-500', label: 'Paused' },
  next: { text: 'text-blue-700', dot: 'bg-blue-500', accent: 'border-l-blue-500', label: 'Next' },
  open: { text: 'text-slate-500', dot: 'bg-slate-300', accent: 'border-l-slate-300', label: 'Open to take' },
}
type CardToneKey = keyof typeof CARD_TONE

/** Card frame: coloured status bar on top (state left, machine right), body, button at the bottom */
function CardShell({ tone, machine, onOpen, children, action }: {
  tone: CardToneKey; machine?: string | null; onOpen: () => void; children: React.ReactNode; action: React.ReactNode
}) {
  const c = CARD_TONE[tone]
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }}
      className={cn('flex h-full cursor-pointer flex-col overflow-hidden rounded-lg border border-l-4 border-slate-200 bg-white shadow-sm transition-all hover:border-slate-300 hover:shadow-md active:scale-[0.99]', c.accent)}>
      <div className={cn('flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider', c.text)}>
        <span className="flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', c.dot, tone === 'running' && 'animate-pulse')} />
          {c.label}
        </span>
        {machine && <span className="truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-xs normal-case tracking-normal text-slate-700">{machine}</span>}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">{children}</div>
      {/* The buttons act on their own — they do not open the job */}
      <div className="px-3 pb-3" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{action}</div>
    </div>
  )
}

/** Donut colour: blue while in progress, green when complete */
function ringTone(pct: number) {
  if (pct >= 100) return { ring: 'stroke-emerald-600', track: 'stroke-slate-100', text: 'text-emerald-700' }
  return { ring: 'stroke-blue-600', track: 'stroke-slate-100', text: 'text-slate-700' }
}

/** "done / planned" count beside a small donut with the % in the middle */
function PieceCount({ done, planned, rejected }: { done: number; planned: number; rejected?: number }) {
  const pct = planned > 0 ? Math.min(100, Math.round((done / planned) * 100)) : 0
  const tone = ringTone(pct)
  const r = 18
  const len = 2 * Math.PI * r
  return (
    <div className="mt-auto flex items-center gap-3 pt-1">
      <div className="relative h-12 w-12 shrink-0">
        <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
          <circle cx="22" cy="22" r={r} fill="none" strokeWidth="5" className={tone.track} />
          {pct > 0 && <circle cx="22" cy="22" r={r} fill="none" strokeWidth="5" strokeLinecap="round" className={cn('transition-all', tone.ring)}
            strokeDasharray={len} strokeDashoffset={len * (1 - pct / 100)} />}
        </svg>
        <span className={cn('absolute inset-0 flex items-center justify-center text-[11px] font-bold tabular-nums', tone.text)}>{pct}%</span>
      </div>
      <div className="leading-tight">
        <p className="tabular-nums">
          <span className="text-2xl font-extrabold">{done}</span>
          <span className="text-base font-semibold text-slate-400"> / {planned}</span>
          <span className="ml-1 text-xs text-slate-500">pcs</span>
        </p>
        {!!rejected && <p className="text-xs font-semibold text-red-600">{rejected} rejected</p>}
      </div>
    </div>
  )
}

/** The job, small: which part, which operation, how many — and one button. The rest is on the job screen */
function JobCard({ task: t, tone, action, onOpen, showMachineType }: {
  task: TaskSummary; tone?: 'running' | 'next'; action: React.ReactNode; onOpen: () => void; showMachineType?: boolean
}) {
  const overdue = !!t.dueDate && new Date(t.dueDate) < new Date()
  const key: CardToneKey = t.status === 'PAUSED' ? 'paused' : tone ?? 'open'
  const machine = t.machine?.code ?? (showMachineType && t.machineType ? t.machineType.replace(/_/g, ' ') : null)
  const firstOff = t.firstOffStatus === 'PENDING' || t.firstOffStatus === 'REQUESTED' || t.firstOffStatus === 'REJECTED'
  return (
    <CardShell tone={key} machine={machine} onOpen={onOpen} action={action}>
      {((t.priority === 'URGENT' || t.priority === 'HIGH') || firstOff || overdue) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(t.priority === 'URGENT' || t.priority === 'HIGH') && (
            <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-bold', t.priority === 'URGENT' ? 'bg-red-100 text-red-700' : 'bg-orange-50 text-orange-700')}>{t.priority}</span>
          )}
          {overdue && <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-[11px] font-bold text-red-600">LATE</span>}
          {firstOff && (
            <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-bold', t.firstOffStatus === 'REJECTED' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700')}>
              {t.firstOffStatus === 'REQUESTED' ? 'QC check waiting' : t.firstOffStatus === 'REJECTED' ? 'First piece rejected' : 'First piece check'}
            </span>
          )}
        </div>
      )}
      {/* Part name, what to do on it, how many — the three things an operator looks for */}
      <div className="space-y-1">
        <p className="line-clamp-2 font-bold leading-snug text-slate-900">{t.itemName ?? t.itemCode ?? t.woNo}</p>
        <p className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">OP {t.sequence}</span>
          {t.operationName && <span className="truncate text-sm font-medium text-slate-600">{t.operationName}</span>}
        </p>
      </div>
      <PieceCount done={t.qtyOk} planned={t.plannedQty} rejected={t.qtyRejected} />
    </CardShell>
  )
}

/** A queued job after NEXT: a small card */
function QueueCard({ task: t, onOpen }: { task: TaskSummary; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen}
      className="flex h-full w-full flex-col gap-1 rounded-xl border bg-white p-3 text-left shadow-sm hover:border-primary/40 active:scale-[0.99] sm:rounded-2xl sm:p-4">
      <p className="line-clamp-2 font-semibold leading-tight">{t.itemName ?? t.itemCode ?? t.woNo}</p>
      <p className="text-sm text-muted-foreground">Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''} · <span className="font-mono">{t.woNo}</span></p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <p className="font-bold tabular-nums">{t.plannedQty} <span className="text-sm font-normal text-muted-foreground">pcs</span></p>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
      </div>
    </button>
  )
}

function EmptyState({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-white p-5 text-center sm:rounded-2xl sm:p-8">
      <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-slate-300 sm:h-10 sm:w-10" />
      <p className="font-semibold sm:text-lg">{title}</p>
      <p className="mt-1 text-muted-foreground">{hint}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/** A running / paused job card of an older work order — same big layout as the task cards */
function LegacyRunningCard({ job, onOpen }: { job: any; onOpen: () => void }) {
  const good = Number(job.goodQty || 0)
  const planned = Number(job.plannedQty || 0)
  const isIP = job.status === 'IN_PROGRESS'
  return (
    <CardShell tone={isIP ? 'running' : 'paused'} machine={job.machineName} onOpen={onOpen}
      action={<BigAction tone={isIP ? 'running' : 'resume'} onClick={onOpen}>{isIP ? 'Continue' : 'Resume'}</BigAction>}>
      {job.current && (
        <span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700">
          {ACTIVITY_LABEL[job.current.activity] ?? job.current.activity}{job.current.pieceNo ? ` · piece ${job.current.pieceNo}` : ''}
        </span>
      )}
      <div className="space-y-1">
        <p className="line-clamp-2 font-bold leading-snug text-slate-900">{job.itemName ?? job.jcNo}</p>
        {job.operationName && <p className="truncate text-sm font-medium text-slate-600"><Wrench className="mr-1 inline h-3.5 w-3.5 text-slate-400" />{job.operationName}</p>}
      </div>
      <PieceCount done={good} planned={planned} />
    </CardShell>
  )
}

/** A pending job card of an older work order */
function LegacyCard({ job, mine, onOpen }: { job: any; mine?: boolean; onOpen: () => void }) {
  return (
    <button
      className={cn('flex h-full w-full flex-col gap-1.5 rounded-xl border bg-white p-4 text-left shadow-sm transition-all hover:border-primary/50 active:scale-[0.98] sm:rounded-2xl', mine && 'border-2 border-primary/30')}
      onClick={onOpen}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-foreground">{job.jcNo}</span>
        {mine && <Badge variant="secondary" className="text-xs">Assigned to me</Badge>}
        {job.priority && job.priority !== 'NORMAL' && (
          <span className={cn('rounded border px-2 py-0.5 text-xs font-bold', PRIORITY_COLOR[job.priority] ?? '')}>{job.priority}</span>
        )}
      </div>
      <p className="line-clamp-2 font-semibold leading-tight text-foreground">{job.itemName}</p>
      <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
        {job.operationName && <span><Wrench className="mr-1 inline h-3.5 w-3.5" />{job.operationName}</span>}
        {job.machineName && <span><Layers className="mr-1 inline h-3.5 w-3.5" />{job.machineName}</span>}
        {job.woNo && <span className="font-mono text-xs">WO: {job.woNo}</span>}
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 border-t pt-2">
        <div>
          <p className="text-xl font-bold tabular-nums text-foreground">{Number(job.plannedQty || 0)} <span className="text-xs font-normal text-muted-foreground">pcs needed</span></p>
          {job.dueDate && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Calendar className="h-3 w-3" />{format(new Date(job.dueDate), 'dd MMM')}
            </p>
          )}
        </div>
        <ArrowRight className="h-5 w-5 text-muted-foreground" />
      </div>
    </button>
  )
}

/** Shown once per device: how the screen works, in two steps */
function FirstTimeGuide({ onClose }: { onClose: () => void }) {
  const steps = [
    'Your jobs are in "My work". New jobs are in "Take". You can also type or scan the job number.',
    'Press the big green button to start. Pick a piece, press OK when it is done, press Finish at the end.',
  ]
  return (
    <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 sm:p-4">
      <p className="font-semibold">How to use this screen</p>
      <ol className="mt-1.5 space-y-1 text-sm">
        {steps.map((t, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">{i + 1}</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      <Button size="sm" className="mt-3 h-10 px-5" onClick={onClose}>Got it</Button>
    </div>
  )
}
