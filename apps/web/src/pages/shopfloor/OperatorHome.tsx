import { useEffect, useRef, useState } from 'react'
import { useHotkeys } from '@/hooks/useHotkeys'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  AlertCircle, ArrowLeft, ChevronRight, RefreshCw, ScanLine, Search,
  Wrench, X, PlayCircle, Plus, Clock, CheckCircle2,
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
import { workTypeOf } from '@/lib/workType'
import { useT } from '@/lib/i18n'
import { MachinePickerDialog } from '@/components/shopfloor/task/MachinePickerDialog'
import { TASK_LIVE_EVENTS, errMsg, type TaskLivePayload } from '@/components/shopfloor/task/taskUi'

const QUEUE_RELOAD_MS = 150

export default function OperatorHome() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const t = useT()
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
    mutationFn: (v: { task: TaskSummary; machineId: string }) => shopfloorApi.takeTask(v.task.id, v.machineId ? { machineId: v.machineId } : {}),
    onSuccess: (r: { machineId?: string | null }, v) => {
      const m = myMachines.find((x) => x.id === (r?.machineId ?? v.machineId))
      toast({ title: t('home.taskYours', { task: v.task.taskNo }), description: m ? t('home.queuedOn', { machine: m.code }) : undefined })
      setTakeTarget(null)
      void qc.invalidateQueries({ queryKey: ['my-queue'] })
      navigate(`/shopfloor/task/${v.task.id}`)
    },
    onError: (e) => { toast({ title: t('home.cannotTake'), description: errMsg(e), variant: 'destructive' }); void refetchQueue() },
  })
  const takeWaiting = takeMutation.isPaused
  useEffect(() => {
    if (takeWaiting) toast({ title: t('common.waitingConnection'), description: t('home.takeWhenBack') })
    // t only changes the words of the toast
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeWaiting])

  const myEmployeeId = user?.employeeId ?? null
  const groups = queue?.machines ?? []
  const canTake = queue?.canTake ?? []
  const myMachines: QueueMachine[] = groups.map((g) => g.machine).filter((m): m is QueueMachine => !!m)
  const allTasks = groups.flatMap((g) => g.tasks)
  const myRunning = allTasks.filter((t) => t.operator?.id === myEmployeeId && (t.status === 'IN_PROGRESS' || t.status === 'PAUSED'))

  const take = (t: TaskSummary) => {
    if (workTypeOf(t) === 'MANUAL') { takeMutation.mutate({ task: t, machineId: '' }); return }
    const here = (() => { try { return sessionStorage.getItem('tablet-machine-id') } catch { return null } })()
    if (here) { takeMutation.mutate({ task: t, machineId: here }); return }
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
  const tabletMachineCode = (() => { try { return sessionStorage.getItem('tablet-machine-code') } catch { return null } })()
  const [search, setSearch] = useState('')
  const [scanOpen, setScanOpen] = useState(false)
  const [showDone, setShowDone] = useState(false)
  // null = decide from the data: a job running here → the two-way choice, otherwise straight to new work
  const [mode, setMode] = useState<'choose' | 'continue' | 'new' | null>(null)

  const q = search.trim().toLowerCase()
  const matchTask = (t: TaskSummary) => !q || [t.woNo, t.taskNo, t.itemCode, t.itemName, t.operationName, t.lotNo, t.machine?.code]
    .some((v) => v?.toLowerCase().includes(q))

  // On a tablet, everything is about the machine it is signed in at
  const tabletMachine = myMachines.find((m) => m.id === tabletMachineId) ?? null
  // In-house work (deburring, inspection…) has no machine: it belongs to every tablet
  const isManual = (t: TaskSummary) => workTypeOf(t) === 'MANUAL'
  const onMachine = (t: TaskSummary) => !tabletMachineId || isManual(t) || t.machine?.id === tabletMachineId
  const fitsMachine = (t: TaskSummary) => isManual(t) || !tabletMachine?.machineType || !t.machineType || t.machineType === tabletMachine.machineType
  const placedHere = (t: TaskSummary) => !!t.machine || isManual(t) || !tabletMachineId
  /** This tablet's machine queue plus my in-house work (it has no machine group) */
  const hereGroups = groups.filter((g) => !tabletMachineId || g.machine?.id === tabletMachineId || !g.machine)
  const machineLabel = tabletMachine?.code ?? tabletMachineCode ?? null

  const runningHere = myRunning.filter(onMachine)
  const runningShown = runningHere.filter(matchTask)
  const queuedShown = hereGroups
    .flatMap((g) => g.tasks)
    .filter((t) => placedHere(t) && !myRunning.some((r) => r.id === t.id) && t.status !== 'IN_PROGRESS' && matchTask(t))
  const takeShown = canTake.filter((t) => fitsMachine(t) && matchTask(t))
  const newWorkCount = hereGroups
    .flatMap((g) => g.tasks)
    .filter((t) => placedHere(t) && !myRunning.some((r) => r.id === t.id) && t.status !== 'IN_PROGRESS').length
    + canTake.filter(fitsMachine).length
  const historyShown = history.filter((j: any) => !q || [j.jcNo, j.woNo, j.itemName, j.itemCode, j.operationName, j.machineName]
    .some((v: string | null | undefined) => v?.toLowerCase().includes(q)))

  const view = mode === 'continue' && runningHere.length === 0 ? 'new'
    : mode === 'choose' && runningHere.length === 0 ? 'new'
    : mode ?? (runningHere.length > 0 ? 'choose' : 'new')

  const continueJob = () => {
    if (runningHere.length === 1) openTask(runningHere[0])
    else { setSearch(''); setMode('continue') }
  }
  const backToChoice = () => { setSearch(''); setMode('choose') }
  // Keyboard on the first screen: C = Continue Job, N = New Work, Backspace = back to the choice
  useHotkeys({
    c: () => { if (view === 'choose') continueJob() },
    n: () => { if (view === 'choose') { setSearch(''); setMode('new') } },
    backspace: () => { if (view !== 'choose' && runningHere.length > 0) backToChoice() },
  }, true, { skipWhenDialog: true })

  const openSingleMatch = (text: string) => {
    const s = text.trim().toLowerCase()
    if (!s) return
    const hits = [...allTasks, ...canTake].filter((t) => [t.woNo, t.taskNo, t.itemCode, t.lotNo].some((v) => v?.toLowerCase() === s))
    const unique = [...new Map(hits.map((t) => [t.id, t])).values()]
    if (unique.length === 1) { openTask(unique[0]); return }
    setSearch(text.trim())
    if (!unique.length && ![...allTasks, ...canTake].some((t) => matchTask(t))) toast({ title: t('home.nothingFound', { text: text.trim() }) })
  }

  const isLoading = loadingQueue || loadingMy
  const firstRunning = runningHere[0] ?? null

  // ── Loading state ──
  if (isLoading && !queue) {
    return (
      <div className="flex min-h-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-border border-t-primary" />
          <p className="text-muted-foreground">{t('home.loading')}</p>
        </div>
      </div>
    )
  }

  // ── Done Today overlay ──
  if (showDone) {
    return (
      <div className="min-h-full bg-background">
        <div className="flex items-center gap-3 border-b border-border bg-background px-4 py-3">
          <button onClick={() => setShowDone(false)} className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground">
            <ChevronRight className="h-4 w-4 rotate-180" /> {t('common.back')}
          </button>
          <h1 className="text-base font-bold text-foreground">{t('home.doneToday')}</h1>
        </div>
        <div className="p-4 space-y-3">
          {historyShown.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <CheckCircle2 className="h-12 w-12 text-muted-foreground/20" />
              <p className="font-semibold text-muted-foreground">{t('home.nothingDoneToday')}</p>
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
                    {reject > 0 && <p className="text-xs font-semibold text-red-600">{t('home.rejectedCount', { n: reject })}</p>}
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

  const greeting = (
    <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
      {t('home.hi')} <span className="font-semibold text-primary">{user?.name ?? user?.email ?? t('home.operator')}</span>
      {' — '}{view === 'choose' ? t('home.askChoose') : view === 'continue' ? t('home.askContinue') : t('home.askNew')}
    </p>
  )
  const backButton = (
    <button type="button" onClick={backToChoice}
      className="flex h-10 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted active:scale-95">
      <ArrowLeft className="h-4 w-4" /> {t('common.back')}
    </button>
  )
  const tr = t
  const progress = (t: TaskSummary, bar: string) => {
    const pct = t.plannedQty > 0 ? Math.min(100, Math.round((t.qtyOk / t.plannedQty) * 100)) : 0
    return (
      <div className="flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full transition-all', bar)} style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xs tabular-nums text-muted-foreground">{t.qtyOk} / {t.plannedQty} {tr('common.pcs')}</span>
      </div>
    )
  }
  const jobTitle = (t: TaskSummary) => (
    <div className="min-w-0 flex-1">
      <p className="text-xl font-bold text-foreground">{t.itemName ?? t.itemCode ?? t.woNo}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {tr('common.op')} {t.sequence}{t.operationName ? ` · ${t.operationName}` : ''}
        {t.machineType && !t.machine && ` · ${t.machineType.replace(/_/g, ' ')}`}
      </p>
      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{t.woNo}{t.machine?.code && ` · ${t.machine.code}`}</p>
      {t.heldAt && (
        <p className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-yellow-300 bg-yellow-50 px-2 py-0.5 text-xs font-semibold text-yellow-800">
          {tr('home.onHold')}{t.holdReason ? ` — ${t.holdReason}` : ''} · {tr('home.cannotStartNow')}
        </p>
      )}
    </div>
  )

  // ── Main screen ──
  return (
    <div className="flex min-h-full flex-col bg-background">
      {/* Top bar */}
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        {view !== 'choose' && runningHere.length > 0 && backButton}
        {greeting}
        <button
          onClick={() => { void refetchQueue(); void refetchMy() }}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={t('common.refresh')}>
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {/* Error state */}
      {queueFailed && (
        <div className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
          <div className="flex-1">
            <p className="font-semibold text-red-700">{t('home.loadFailed')}</p>
            <p className="text-red-700">{errMsg(queueError)}</p>
          </div>
          <Button variant="outline" className="h-9 shrink-0 border-red-200 text-xs text-red-700 hover:bg-red-50" onClick={() => refetchQueue()}>{t('common.retry')}</Button>
        </div>
      )}

      {/* No employee linked warning */}
      {!user?.employeeId && (
        <div className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
          <div>
            <p className="font-semibold text-amber-800">{t('home.notLinked')}</p>
            <p className="mt-0.5 text-sm text-amber-800">{t('home.notLinkedHint')}</p>
          </div>
        </div>
      )}

      {/* ── CHOICE: continue the running job, or new work ── */}
      {view === 'choose' && firstRunning && (
        <div className="grid flex-1 grid-cols-1 gap-4 p-4 md:grid-cols-2 md:p-5">
          <button
            type="button"
            onClick={continueJob}
            className="group flex min-h-[18rem] flex-col rounded-3xl bg-primary p-8 text-left text-primary-foreground shadow-lg transition-all hover:brightness-110 active:scale-[0.99] md:min-h-[26rem] md:p-10">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-white/10 md:h-24 md:w-24">
              <RefreshCw className="h-10 w-10 md:h-12 md:w-12" />
            </div>
            <p className="mt-auto pt-8 text-4xl font-bold tracking-tight md:text-5xl">{t('home.continueJob')} <kbd className="ml-1 hidden rounded border border-white/30 px-1.5 align-middle text-sm font-semibold opacity-70 md:inline">C</kbd></p>
            <p className="mt-2 text-lg text-primary-foreground/70">{t('home.continueJobHint')}</p>
            <div className="mt-8 flex items-center gap-3 border-t border-white/15 pt-5">
              <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', firstRunning.status === 'IN_PROGRESS' ? 'animate-pulse bg-emerald-400' : 'bg-amber-400')} />
              <span className="min-w-0 flex-1 truncate text-sm text-primary-foreground/80">
                {runningHere.length > 1
                  ? t('home.jobsInProgress', { n: runningHere.length })
                  : `${firstRunning.itemName ?? firstRunning.itemCode ?? firstRunning.woNo} · ${t('common.op')} ${firstRunning.sequence} · ${firstRunning.qtyOk}/${firstRunning.plannedQty} ${t('common.pcs')}`}
              </span>
              <span className="shrink-0 text-xs font-bold uppercase tracking-wide text-primary-foreground/80">
                {runningHere.length > 1 ? '' : firstRunning.status === 'IN_PROGRESS' ? t('status.running') : t('status.paused')}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setSearch(''); setMode('new') }}
            className="group flex min-h-[18rem] flex-col rounded-3xl border-2 border-border bg-card p-8 text-left text-foreground shadow-sm transition-all hover:border-primary/40 hover:bg-secondary active:scale-[0.99] md:min-h-[26rem] md:p-10">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10 md:h-24 md:w-24">
              <Plus className="h-10 w-10 text-primary md:h-12 md:w-12" />
            </div>
            <p className="mt-auto pt-8 text-4xl font-bold tracking-tight md:text-5xl">{t('home.newWork')} <kbd className="ml-1 hidden rounded border px-1.5 align-middle text-sm font-semibold text-muted-foreground md:inline">N</kbd></p>
            <p className="mt-2 text-lg text-muted-foreground">
              {machineLabel ? t('home.newWorkHintFor', { machine: machineLabel }) : t('home.newWorkHint')}
            </p>
            <div className="mt-8 flex items-center gap-3 border-t border-border pt-5">
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {newWorkCount > 0 ? t.p('home.cardsReady', newWorkCount) : t('home.noCardsWaiting')}
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1" />
            </div>
          </button>
        </div>
      )}

      {/* ── CONTINUE: more than one job in progress here ── */}
      {view === 'continue' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 flex-1 content-start p-4">
          {runningShown.map((t) => {
            const isRunning = t.status === 'IN_PROGRESS'
            return (
              <button key={t.id} type="button" onClick={() => openTask(t)}
                className="w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm transition-all hover:border-primary/40 active:scale-[0.99]">
                <div className="mb-3 flex items-start justify-between gap-3">
                  {jobTitle(t)}
                  <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-bold uppercase',
                    isRunning ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800')}>
                    {isRunning ? `● ${tr('status.running')}` : `⏸ ${tr('status.paused')}`}
                  </span>
                </div>
                {progress(t, isRunning ? 'bg-emerald-500' : 'bg-amber-500')}
              </button>
            )
          })}
        </div>
      )}

      {/* ── NEW WORK: this machine's job cards ── */}
      {view === 'new' && (
        <div className="flex-1 space-y-3 p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h1 className="text-2xl font-bold text-foreground">
              {t('home.newWorkTitle')}{machineLabel && <span className="font-mono text-primary"> · {machineLabel}</span>}
            </h1>
            <span className="shrink-0 text-sm text-muted-foreground">{t.p('home.cards', queuedShown.length + takeShown.length)}</span>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') openSingleMatch(search) }}
                placeholder={t('home.searchPlaceholder')}
                enterKeyHint="search"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className="h-11 w-full rounded-xl border border-border bg-card pl-9 pr-9 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary"
              />
              {search && (
                <button type="button" aria-label={t('common.clear')} onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => setScanOpen(true)}
              aria-label={t('home.scanQr')}>
              <ScanLine className="h-4 w-4" />
            </button>
          </div>

          {takeWaiting && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              {t('home.takeWaiting')}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {queuedShown.map((t) => (
            <div key={t.id} className="flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm">
              <div className="mb-3 flex items-start justify-between gap-3">
                {jobTitle(t)}
                <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-bold uppercase', isManual(t) ? 'bg-emerald-100 text-emerald-800' : 'bg-primary/10 text-primary')}>
                  {t.status === 'PAUSED' ? tr('status.paused') : isManual(t) ? tr('home.inHouse') : tr('home.queued')}
                </span>
              </div>
              <div className="mb-4 mt-auto">{progress(t, 'bg-primary')}</div>
              <button type="button" onClick={() => openTask(t)}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90">
                <PlayCircle className="h-5 w-5" /> {t.status === 'PAUSED' ? tr('common.resume') : tr('common.start')}
              </button>
            </div>
          ))}

          {takeShown.map((t) => (
            <div key={t.id} className="flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm">
              <div className="mb-3 flex items-start justify-between gap-3">
                {jobTitle(t)}
                <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-bold uppercase', isManual(t) ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground')}>{isManual(t) ? tr('home.inHouseNoMachine') : tr('home.open')}</span>
              </div>
              <div className="mb-4 mt-auto">{progress(t, 'bg-primary')}</div>
              <button type="button" disabled={takeMutation.isPending} onClick={() => take(t)}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50">
                <PlayCircle className="h-5 w-5" /> {tr('home.takeJob')}
              </button>
            </div>
          ))}
          </div>

          {queuedShown.length === 0 && takeShown.length === 0 && !queueFailed && (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted">
                {q ? <Search className="h-8 w-8 text-muted-foreground" /> : <Wrench className="h-8 w-8 text-muted-foreground" />}
              </div>
              <p className="text-lg font-semibold text-foreground">
                {q ? t('home.nothingMatches', { text: search.trim() }) : machineLabel ? t('home.noCardsFor', { machine: machineLabel }) : t('home.noCards')}
              </p>
              <p className="text-sm text-muted-foreground">
                {q ? t('home.tryAnother') : t('home.cardsAppear')}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Bottom actions */}
      <div className="border-t border-border px-4 py-3">
        <button
          type="button"
          onClick={() => setShowDone(true)}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm font-semibold text-foreground transition-colors hover:bg-muted">
          <Clock className="h-4 w-4" />
          {t('home.doneToday')}
          {history.length > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-foreground">{history.length}</span>}
        </button>
      </div>

      {/* QR Scanner dialog */}
      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{t('home.scanTitle')}</DialogTitle></DialogHeader>
          {scanOpen && <QRScanner onScan={(text) => { setScanOpen(false); openSingleMatch(text) }} />}
        </DialogContent>
      </Dialog>

      <MachinePickerDialog
        open={!!takeTarget}
        onOpenChange={(o) => { if (!o) setTakeTarget(null) }}
        machineType={takeTarget?.machineType ?? null}
        preferredIds={myMachines.map((m) => m.id)}
        title={takeTarget ? t('home.takeOnWhich', { item: takeTarget.itemName ?? takeTarget.woNo, op: takeTarget.sequence }) : t('machinePicker.title')}
        confirmLabel={t('home.takeJobShort')}
        pending={takeMutation.isPending}
        onPick={(machineId) => takeTarget && takeMutation.mutate({ task: takeTarget, machineId })}
      />
    </div>
  )
}
