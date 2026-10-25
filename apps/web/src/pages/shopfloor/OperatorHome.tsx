import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { AlertCircle, ArrowRight, Calendar, CheckCircle2, ChevronRight, Layers, ScanLine, Search, Wrench, X } from 'lucide-react'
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
import { QRScanner } from '@/components/shared/QRScanner'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { TASK_LIVE_EVENTS, errMsg, type TaskLivePayload } from '@/components/shopfloor/task/taskUi'

const ACTIVITY_LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}

/** The plant runs two 12-hour shifts: Day 08:30–20:30 and Night 20:30–08:30 */
function getShiftLabel(date: Date): string {
  const min = date.getHours() * 60 + date.getMinutes()
  return min >= 8 * 60 + 30 && min < 20 * 60 + 30 ? 'Day shift (08:30–20:30)' : 'Night shift (20:30–08:30)'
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
 * Operator home, made for gloves and a tablet: machine buttons, one search / scan box and three tabs —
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
  const [showLegacy, setShowLegacy] = useState(false)

  // Today's numbers failed to load: show dashes, not a false 0
  const noSummary = summaryFailed && !summary
  const totalGood = noSummary ? '—' : summary?.goodQty ?? 0
  const totalReject = noSummary ? '—' : summary?.rejectQty ?? 0
  const displayName = user?.name ?? user?.email?.split('@')[0] ?? 'Operator'

  // ── Simple view: machine buttons + search / scan + three tabs ──
  const [tab, setTab] = useState<'work' | 'take' | 'done'>('work')
  const [machineFilter, setMachineFilter] = useState<string | null>(null)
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
  const selectedMachine = myMachines.find((m) => m.id === machineFilter) ?? null
  const onMachine = (t: TaskSummary) => !selectedMachine || t.machine?.id === selectedMachine.id
  const fitsMachine = (t: TaskSummary) => !selectedMachine || !t.machineType || t.machineType === selectedMachine.machineType

  const runningShown = myRunning.filter((t) => onMachine(t) && matchTask(t))
  const groupsShown = groups
    .filter((g) => !selectedMachine || g.machine?.id === selectedMachine.id)
    .map((g) => {
      const waiting = g.tasks.filter((t) => !myRunning.some((r) => r.id === t.id) && matchTask(t))
      // NEXT = first in the machine's queue order that is not running; the rest follow as one-line rows
      const next = waiting.find((t) => t.status !== 'IN_PROGRESS') ?? null
      return { ...g, next, rest: waiting.filter((t) => t !== next) }
    })
    .filter((g) => g.next || g.rest.length)
  const takeShown = canTake.filter((t) => fitsMachine(t) && matchTask(t))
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
      {/* Who · shift · today's numbers — one compact strip */}
      <ShiftHeader name={displayName} good={totalGood} rejected={totalReject} done={summary?.completedToday ?? history.length} />

      <div className="space-y-2.5 p-3 sm:space-y-4 sm:p-4">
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

        {showGuide && <FirstTimeGuide onClose={hideGuide} hasMachines={myMachines.length > 0} />}

        {/* Step 1 — my machine: tap one to see only its work */}
        {myMachines.length > 0 && <StepTitle n={1} text="Choose your machine" />}
        {myMachines.length > 0 && (
          <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
            <MachineButton active={!selectedMachine} onClick={() => setMachineFilter(null)} label="All machines" />
            {myMachines.map((m) => (
              <MachineButton key={m.id} active={selectedMachine?.id === m.id} onClick={() => setMachineFilter(m.id)}
                label={m.code ?? m.name ?? 'Machine'} status={m.status} />
            ))}
          </div>
        )}

        {/* Step 2 — find the job: type or scan WO / item / lot / task no, or pick a tab */}
        <StepTitle n={myMachines.length > 0 ? 2 : 1} text="Find your job" />
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground sm:h-5 sm:w-5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') openSingleMatch(search) }}
              placeholder="Find job — WO, item, lot no…"
              className="h-10 w-full rounded-xl border-2 bg-white pl-9 pr-10 text-sm outline-none focus:border-primary sm:h-14 sm:text-base sm:pl-11 sm:pr-11 sm:text-lg"
            />
            {search && (
              <button type="button" aria-label="Clear" onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
          <Button className="h-10 px-3 text-sm sm:h-14 sm:px-5 sm:text-lg" onClick={() => setScanOpen(true)}><ScanLine className="mr-1.5 h-4 w-4 sm:mr-2 sm:h-6 sm:w-6" />Scan</Button>
        </div>

        {/* Three tabs instead of one long page */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          <TabButton active={tab === 'work'} onClick={() => setTab('work')} label="My work" count={workCount} />
          <TabButton active={tab === 'take'} onClick={() => setTab('take')} label="Take a job" short="Take" count={canTake.length} />
          <TabButton active={tab === 'done'} onClick={() => setTab('done')} label="Done today" short="Done" count={history.length} />
        </div>

        {queueFailed && (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1"><p className="font-semibold">Could not load your work</p><p>{errMsg(queueError)}</p></div>
            <Button variant="outline" className="h-11" onClick={() => refetchQueue()}>Try again</Button>
          </div>
        )}
        {(loadingQueue || loadingMy) && <p className="py-8 text-center text-muted-foreground">Loading your work…</p>}

        {/* ── MY WORK ── */}
        {tab === 'work' && !loadingQueue && (
          <div className="space-y-5">
            {(runningShown.length > 0 || activeJobsShown.length > 0) && (
              <Section title="Running now" dot>
                {runningShown.map((t) => (
                  <JobCard key={t.id} task={t} tone="running" onOpen={() => openTask(t)}
                    action={<BigAction tone="running" onClick={() => openTask(t)}>Continue</BigAction>} />
                ))}
                {activeJobsShown.map((job) => <LegacyRunningCard key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
              </Section>
            )}

            {groupsShown.map((g) => (
              <Section key={g.machine?.id ?? 'none'}
                title={g.machine ? `Next on ${g.machine.code ?? g.machine.name}` : 'Next — no machine yet'}
                note={g.machine?.status && g.machine.status !== 'RUNNING' && g.machine.status !== 'IDLE' ? g.machine.status : undefined}>
                {g.next && (
                  <JobCard task={g.next} tone="next" onOpen={() => openTask(g.next!)}
                    action={<BigAction tone="start" onClick={() => openTask(g.next!)}>{g.next.status === 'PAUSED' ? 'Resume' : 'Start'}</BigAction>} />
                )}
                {g.rest.length > 0 && (
                  <div className="divide-y rounded-xl border bg-white">
                    <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Then</p>
                    {g.rest.map((t) => <QueueRow key={t.id} task={t} onOpen={() => openTask(t)} />)}
                  </div>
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
                {legacyMine.map((job) => <LegacyRow key={job.id} job={job} mine onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
                {(showLegacy ? legacyOpen : []).map((job) => <LegacyRow key={job.id} job={job} onOpen={() => navigate(`/shopfloor/job/${job.id}`)} />)}
                {!showLegacy && legacyOpen.length > 0 && (
                  <Button variant="outline" className="h-12 w-full" onClick={() => setShowLegacy(true)}>Show {legacyOpen.length} open job card{legacyOpen.length === 1 ? '' : 's'}</Button>
                )}
              </Section>
            )}
          </div>
        )}

        {/* ── TAKE A JOB ── */}
        {tab === 'take' && !loadingQueue && (
          <div className="space-y-3">
            {takeWaiting && <p className="text-sm font-medium text-amber-800">Waiting for connection — the take is sent when it is back</p>}
            {selectedMachine && <p className="text-sm text-muted-foreground">Jobs that fit <b>{selectedMachine.code}</b> ({selectedMachine.machineType?.replace(/_/g, ' ')})</p>}
            {takeShown.map((t) => (
              <JobCard key={t.id} task={t} onOpen={() => openTask(t)} showMachineType
                action={<BigAction tone="take" disabled={takeMutation.isPending} onClick={() => take(t)}>Take</BigAction>} />
            ))}
            {takeShown.length === 0 && (
              <EmptyState title={q ? `No open job matches "${search.trim()}"` : 'No open jobs to take'}
                hint={selectedMachine ? `Nothing open for ${selectedMachine.code}. Choose "All machines" to see more.` : 'New jobs appear here when the planner releases them.'} />
            )}
          </div>
        )}

        {/* ── DONE TODAY ── */}
        {tab === 'done' && (
          historyShown.length === 0
            ? <EmptyState title="Nothing finished yet today" hint="Finished jobs appear here." />
            : (
              <div className="divide-y rounded-xl border bg-white shadow-sm">
                {historyShown.map((job: any) => {
                  const good = Number(job.goodQty || 0)
                  const reject = Number(job.rejectQty || 0)
                  return (
                    <button key={job.id} className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-slate-50"
                      onClick={() => navigate(`/shopfloor/job/${job.id}`)}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold sm:text-lg">{job.itemName ?? job.jcNo}</p>
                        <p className="text-sm text-muted-foreground">
                          {job.operationName}{job.machineName && ` · ${job.machineName}`}{job.completedAt && ` · ${format(new Date(job.completedAt), 'HH:mm')}`}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xl font-bold tabular-nums text-emerald-600 sm:text-2xl">{good}<span className="text-base font-normal text-muted-foreground"> / {Number(job.plannedQty || 0)}</span></p>
                        {reject > 0 && <p className="text-sm font-semibold text-red-600">{reject} rejected</p>}
                      </div>
                    </button>
                  )
                })}
              </div>
            )
        )}
      </div>

      {/* Scan a WO / item / lot QR or barcode */}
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

/** Name, shift, clock and today's numbers — one compact strip (its own component: the clock ticks every second) */
function ShiftHeader({ name, good, rejected, done }: { name: string; good: React.ReactNode; rejected: React.ReactNode; done: React.ReactNode }) {
  const [time, setTime] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-3 py-2.5 shadow-sm sm:gap-3 sm:px-4 sm:py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-bold sm:text-xl">Hello, {name}</p>
        <p className="text-xs text-muted-foreground sm:text-sm">{getShiftLabel(time)} · <span className="font-mono">{format(time, 'HH:mm')}</span></p>
      </div>
      <div className="flex gap-1.5 sm:gap-2">
        <MiniStat value={good} label="Good" tone="text-emerald-600" />
        <MiniStat value={rejected} label="Rejected" tone="text-red-600" />
        <MiniStat value={done} label="Jobs done" tone="text-violet-600" />
      </div>
    </div>
  )
}

function MiniStat({ value, label, tone }: { value: React.ReactNode; label: string; tone: string }) {
  return (
    <div className="min-w-[3.75rem] rounded-lg border bg-slate-50 px-2 py-1 text-center sm:min-w-[4.5rem] sm:px-3 sm:py-1.5">
      <p className={cn('text-base font-bold tabular-nums leading-tight sm:text-xl', tone)}>{value}</p>
      <p className="text-[10px] text-muted-foreground sm:text-[11px]">{label}</p>
    </div>
  )
}

function MachineButton({ active, onClick, label, status }: { active: boolean; onClick: () => void; label: string; status?: string }) {
  const dot = status === 'RUNNING' ? 'bg-emerald-500' : status === 'BREAKDOWN' ? 'bg-red-500' : status === 'MAINTENANCE' ? 'bg-amber-500' : status ? 'bg-slate-400' : ''
  return (
    <button type="button" onClick={onClick}
      className={cn('flex h-9 shrink-0 items-center gap-1.5 rounded-full border-2 px-3 text-xs font-semibold transition-colors sm:h-12 sm:gap-2 sm:px-4 sm:text-base',
        active ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-200 bg-white text-foreground hover:border-primary/50')}>
      {status && <span className={cn('h-2.5 w-2.5 rounded-full sm:h-3 sm:w-3', dot, status === 'RUNNING' && 'animate-pulse')} />}
      <span className="font-mono">{label}</span>
    </button>
  )
}

function TabButton({ active, onClick, label, short, count }: { active: boolean; onClick: () => void; label: string; short?: string; count: number }) {
  return (
    <button type="button" onClick={onClick}
      className={cn('flex h-10 items-center justify-center gap-1.5 rounded-xl border-2 text-sm font-bold transition-colors sm:h-14 sm:gap-2 sm:text-lg',
        active ? 'border-primary bg-primary/10 text-primary' : 'border-slate-200 bg-white text-muted-foreground')}>
      <span className="hidden sm:inline">{label}</span><span className="sm:hidden">{short ?? label}</span>
      <span className={cn('rounded-full px-1.5 text-xs sm:px-2 sm:text-sm', active ? 'bg-primary text-primary-foreground' : 'bg-slate-100')}>{count}</span>
    </button>
  )
}

function Section({ title, note, dot, muted, children }: { title: string; note?: string; dot?: boolean; muted?: boolean; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        {dot && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />}
        <h2 className={cn('text-sm font-bold sm:text-lg', muted && 'text-muted-foreground')}>{title}</h2>
        {note && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">{note}</span>}
      </div>
      {children}
    </section>
  )
}

const ACTION_TONE = {
  running: 'bg-emerald-600 hover:bg-emerald-700',
  start: 'bg-primary hover:bg-primary/90',
  take: 'bg-emerald-600 hover:bg-emerald-700',
}

function BigAction({ tone, onClick, disabled, children }: { tone: keyof typeof ACTION_TONE; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Button disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick() }}
      className={cn('h-11 w-full text-sm font-bold uppercase tracking-wide text-white sm:h-16 sm:w-40 sm:text-xl', ACTION_TONE[tone])}>
      {children}<ArrowRight className="ml-2 h-5 w-5 sm:h-6 sm:w-6" />
    </Button>
  )
}

/** The job, big: which part, which operation, how many — and one button */
function JobCard({ task: t, tone, action, onOpen, showMachineType }: {
  task: TaskSummary; tone?: 'running' | 'next'; action: React.ReactNode; onOpen: () => void; showMachineType?: boolean
}) {
  const done = t.qtyOk
  const pct = t.plannedQty > 0 ? Math.min(100, Math.round((done / t.plannedQty) * 100)) : 0
  const overdue = !!t.dueDate && new Date(t.dueDate) < new Date()
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }}
      className={cn('cursor-pointer rounded-xl border-2 bg-white p-2.5 shadow-sm transition-colors active:scale-[0.99] sm:rounded-2xl sm:p-4',
        tone === 'running' ? 'border-emerald-400' : tone === 'next' ? 'border-primary/40' : 'border-slate-200 hover:border-primary/40')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {(t.priority === 'URGENT' || t.priority === 'HIGH') && (
              <span className={cn('rounded px-2 py-0.5 text-xs font-bold', t.priority === 'URGENT' ? 'bg-red-600 text-white' : 'bg-orange-100 text-orange-800')}>{t.priority}</span>
            )}
            {t.status === 'PAUSED' && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">PAUSED</span>}
            {(t.firstOffStatus === 'PENDING' || t.firstOffStatus === 'REQUESTED' || t.firstOffStatus === 'REJECTED') && (
              <span className="rounded bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800">
                {t.firstOffStatus === 'REQUESTED' ? 'First piece: waiting for QC' : t.firstOffStatus === 'REJECTED' ? 'First piece rejected' : 'First piece check needed'}
              </span>
            )}
          </div>
          {/* Part name, what to do on it, how many — the three things an operator looks for */}
          <p className="text-base font-bold leading-tight sm:text-2xl">{t.itemName ?? t.itemCode ?? t.woNo}</p>
          <p className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-0.5 text-sm font-semibold text-primary sm:gap-2 sm:px-3 sm:py-1 sm:text-lg">
            <Wrench className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" /><span className="truncate">Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''}</span>
          </p>
          <p className="truncate text-sm text-muted-foreground">
            <span className="font-mono">{t.woNo}</span>
            {t.machine?.code && <> · {t.machine.code}</>}
            {showMachineType && !t.machine && t.machineType && <> · {t.machineType.replace(/_/g, ' ')}</>}
            {t.dueDate && <> · <span className={overdue ? 'font-semibold text-red-600' : ''}>due {format(new Date(t.dueDate), 'dd MMM')}</span></>}
            <span className="hidden sm:inline">{t.itemName && t.itemCode && <> · <span className="font-mono">{t.itemCode}</span></>}{t.lotNo && <> · lot {t.lotNo}</>}</span>
          </p>
          <div className="flex items-baseline gap-3 pt-0.5">
            <p className="text-lg font-bold tabular-nums sm:text-2xl">{done}<span className="text-sm font-normal text-muted-foreground sm:text-base"> / {t.plannedQty} pieces done</span></p>
            {t.qtyRejected > 0 && <span className="text-sm font-semibold text-red-600">{t.qtyRejected} rejected</span>}
          </div>
          <Progress value={pct} className={cn('h-2 sm:h-3', tone === 'running' ? '[&>div]:bg-emerald-500' : '')} />
        </div>
        <div className="shrink-0">{action}</div>
      </div>
    </div>
  )
}

/** A queued job after NEXT: one line */
function QueueRow({ task: t, onOpen }: { task: TaskSummary; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex min-h-[3.75rem] w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{t.itemName ?? t.itemCode ?? t.woNo}</p>
        <p className="truncate text-sm text-muted-foreground">Op {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''} · <span className="font-mono">{t.woNo}</span></p>
      </div>
      <p className="shrink-0 font-bold tabular-nums">{t.plannedQty} <span className="text-sm font-normal text-muted-foreground">pcs</span></p>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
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
  const pct = Number(job.progressPct ?? 0)
  const isIP = job.status === 'IN_PROGRESS'
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }}
      className={cn('cursor-pointer rounded-xl border-2 bg-white p-3 shadow-sm active:scale-[0.99] sm:rounded-2xl sm:p-4', isIP ? 'border-emerald-400' : 'border-amber-400')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {!isIP && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">PAUSED</span>}
            {job.current && (
              <span className="inline-flex items-center gap-1.5 rounded bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                {ACTIVITY_LABEL[job.current.activity] ?? job.current.activity}{job.current.pieceNo ? ` · piece ${job.current.pieceNo}` : ''}
                <span className="font-normal">since {format(new Date(job.current.startedAt), 'HH:mm')}</span>
              </span>
            )}
          </div>
          <p className="text-base font-bold leading-tight sm:text-2xl">{job.itemName ?? job.jcNo}</p>
          {job.operationName && (
            <p className="inline-flex items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-0.5 text-sm font-semibold text-primary sm:gap-2 sm:px-3 sm:py-1 sm:text-lg">
              <Wrench className="h-4 w-4 sm:h-5 sm:w-5" />{job.operationName}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            <span className="font-mono">{job.jcNo}</span>{job.woNo && <> · <span className="font-mono">{job.woNo}</span></>}{job.machineName && <> · {job.machineName}</>}
          </p>
          <p className="pt-1 text-xl font-bold tabular-nums sm:text-2xl">{good}<span className="text-sm font-normal text-muted-foreground sm:text-base"> / {planned} pcs</span></p>
          <Progress value={pct} className={cn('h-2 sm:h-3', isIP ? '[&>div]:bg-emerald-500' : '[&>div]:bg-amber-500')} />
        </div>
        <div className="shrink-0">
          <Button onClick={(e) => { e.stopPropagation(); onOpen() }}
            className={cn('h-11 w-full text-sm font-bold uppercase tracking-wide text-white sm:h-16 sm:w-40 sm:text-xl', isIP ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-500 hover:bg-amber-600')}>
            {isIP ? 'Continue' : 'Resume'}<ArrowRight className="ml-2 h-5 w-5 sm:h-6 sm:w-6" />
          </Button>
        </div>
      </div>
    </div>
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

/** "① Choose your machine" — the screen reads top to bottom in the order the operator works */
function StepTitle({ n, text }: { n: number; text: string }) {
  return (
    <p className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">{n}</span>
      {text}
    </p>
  )
}

/** Shown once per device: how the screen works, in three steps */
function FirstTimeGuide({ onClose, hasMachines }: { onClose: () => void; hasMachines: boolean }) {
  const steps = [
    ...(hasMachines ? ['Tap your machine at the top (or keep "All machines").'] : []),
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
