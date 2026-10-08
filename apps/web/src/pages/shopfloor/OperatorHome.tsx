import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  QrCode, Play, CheckCircle2, AlertTriangle, Clock, Package,
  ChevronRight, Layers, Wrench, History, RefreshCw, AlertCircle,
  Calendar, ArrowRight,
} from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { QRScanner } from '@/components/shared/QRScanner'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/hooks/useAuth'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useLiveEvents } from '@/lib/live'

const ACTIVITY_LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'

function getShiftLabel(date: Date): string {
  const h = date.getHours()
  if (h >= 6 && h < 14) return 'Morning Shift (06:00–14:00)'
  if (h >= 14 && h < 22) return 'Afternoon Shift (14:00–22:00)'
  return 'Night Shift (22:00–06:00)'
}

const PRIORITY_COLOR: Record<string, string> = {
  URGENT: 'bg-red-100 text-red-700 border-red-300',
  HIGH: 'bg-orange-100 text-orange-700 border-orange-300',
  NORMAL: 'bg-slate-100 text-slate-600 border-slate-200',
  LOW: 'bg-slate-50 text-slate-500 border-slate-200',
}

export default function OperatorHome() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [time, setTime] = useState(new Date())
  const [scanOpen, setScanOpen] = useState(false)

  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  const { data: myJobsRaw, isLoading: loadingMy, refetch: refetchMy } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: shopfloorApi.getMyJobs,
    refetchInterval: 30000,
  })

  const { data: availableRaw, isLoading: loadingAvail, refetch: refetchAvail } = useQuery({
    queryKey: ['available-jobs'],
    queryFn: shopfloorApi.getAvailableJobs,
    refetchInterval: 30000,
  })

  const { data: summary } = useQuery({
    queryKey: ['my-summary'],
    queryFn: shopfloorApi.getMySummary,
    refetchInterval: 30000,
  })

  const { data: historyRaw } = useQuery({
    queryKey: ['my-history'],
    queryFn: shopfloorApi.getMyHistory,
    refetchInterval: 60000,
  })

  // Live: jobs started / finished and pieces recorded anywhere on the floor
  useLiveEvents(['job-activity', 'piece-completed', 'job-started', 'job-completed', 'machine-status-changed'], () => {
    void refetchMy()
    void refetchAvail()
  })

  const handleScan = async (qrCode: string) => {
    try {
      const result = await shopfloorApi.scan(qrCode)
      setScanOpen(false)
      navigate(`/shopfloor/job/${result.id ?? result.jobCardId ?? qrCode}`)
    } catch {
      setScanOpen(false)
      navigate(`/shopfloor/job/${qrCode}`)
    }
  }

  const jobs: any[] = Array.isArray(myJobsRaw) ? myJobsRaw : []
  const available: any[] = Array.isArray(availableRaw) ? availableRaw : []
  const history: any[] = Array.isArray(historyRaw) ? historyRaw : []

  const activeJobs = jobs.filter((j) => j.status === 'IN_PROGRESS' || j.status === 'PAUSED')
  const myAssignedJobs = jobs.filter((j) => j.status === 'ASSIGNED' || j.status === 'PENDING')

  // Show available jobs not already in my list
  const myJobIds = new Set(jobs.map((j) => j.id))
  const openJobs = available.filter((j) => !myJobIds.has(j.id))

  // Today's stats come pre-computed from the API (operator's own piece logs today)
  const totalGood = summary?.goodQty ?? 0
  const totalReject = summary?.rejectQty ?? 0
  const efficiency = summary?.yieldPct ?? 0

  const displayName = user?.name ?? user?.email?.split('@')[0] ?? 'Operator'

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Shift header */}
      <div className="bg-white border-b px-4 py-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{getShiftLabel(time)}</p>
            <h1 className="text-xl font-bold text-foreground mt-0.5">{displayName}</h1>
            <p className="text-sm text-muted-foreground">{user?.email}</p>
          </div>
          <div className="text-right">
            <p className="text-4xl font-mono font-bold text-primary">{format(time, 'HH:mm:ss')}</p>
            <p className="text-xs text-muted-foreground mt-1">{format(time, 'EEE, dd MMM yyyy')}</p>
          </div>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Today's Stats */}
        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
            <Package className="h-5 w-5 text-emerald-500 mx-auto mb-1" />
            <p className="text-3xl font-bold text-emerald-600">{totalGood}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Good Pcs</p>
          </div>
          <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
            <AlertTriangle className="h-5 w-5 text-red-500 mx-auto mb-1" />
            <p className="text-3xl font-bold text-red-600">{totalReject}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Rejected</p>
          </div>
          <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
            <Clock className="h-5 w-5 text-primary mx-auto mb-1" />
            <p className="text-3xl font-bold text-primary">{efficiency}%</p>
            <p className="text-xs text-muted-foreground mt-0.5">Efficiency</p>
          </div>
          <div className="rounded-xl bg-white border shadow-sm p-3 text-center">
            <CheckCircle2 className="h-5 w-5 text-violet-500 mx-auto mb-1" />
            <p className="text-3xl font-bold text-violet-600">{summary?.completedToday ?? history.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Done Today</p>
          </div>
        </div>

        {/* Scan QR */}
        <Button
          size="lg"
          className="w-full text-xl font-bold"
          style={{ height: '72px' }}
          onClick={() => setScanOpen(true)}
        >
          <QrCode className="mr-3 h-7 w-7" />
          SCAN JOB CARD QR CODE
        </Button>

        {/* No QR at hand: pick the job card by number */}
        <Select value="" onValueChange={(jobId) => navigate(`/shopfloor/job/${jobId}`)}>
          <SelectTrigger className="h-14 bg-white text-base" aria-label="Choose a job card">
            <SelectValue placeholder="…or choose the job card number" />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            {[...activeJobs, ...myAssignedJobs].length > 0 && (
              <SelectGroup>
                <SelectLabel>My jobs</SelectLabel>
                {[...activeJobs, ...myAssignedJobs].map((j) => (
                  <SelectItem key={j.id} value={j.id} className="py-2.5">
                    <span className="font-mono font-semibold">{j.jcNo}</span> · {j.itemName ?? ''} · {j.operationName ?? ''}
                    {j.status === 'IN_PROGRESS' ? ' · running' : j.status === 'PAUSED' ? ' · paused' : ''}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {openJobs.length > 0 && (
              <SelectGroup>
                <SelectLabel>Available work</SelectLabel>
                {openJobs.map((j) => (
                  <SelectItem key={j.id} value={j.id} className="py-2.5">
                    <span className="font-mono font-semibold">{j.jcNo}</span> · {j.itemName ?? ''} · {j.operationName ?? ''}
                    {j.woNo ? ` · ${j.woNo}` : ''}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {[...activeJobs, ...myAssignedJobs, ...openJobs].length === 0 && (
              <div className="px-3 py-4 text-sm text-muted-foreground">No open job cards right now.</div>
            )}
          </SelectContent>
        </Select>

        {/* No employee linked warning */}
        {!user?.employeeId && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-800 text-sm">Account not linked to employee</p>
              <p className="text-amber-700 text-xs mt-0.5">
                Your user has no employee record linked. Ask admin to link your account — otherwise job logs won't track your name.
              </p>
            </div>
          </div>
        )}

        {/* Active / Running Jobs */}
        {activeJobs.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse inline-block" />
                <h2 className="text-base font-bold text-foreground">Currently Running</h2>
                <Badge variant="secondary">{activeJobs.length}</Badge>
              </div>
              <Button variant="ghost" size="sm" onClick={() => refetchMy()}>
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="space-y-3">
              {activeJobs.map((job: any) => {
                const good = Number(job.goodQty || 0)
                const planned = Number(job.plannedQty || 0)
                const pct = Number(job.progressPct ?? 0)
                const isIP = job.status === 'IN_PROGRESS'
                return (
                  <button
                    key={job.id}
                    className={cn(
                      'w-full rounded-xl bg-white border-2 p-4 text-left shadow-sm transition-all active:scale-[0.98]',
                      isIP ? 'border-emerald-400' : 'border-amber-400'
                    )}
                    onClick={() => navigate(`/shopfloor/job/${job.id}`)}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className="font-mono font-bold text-lg text-foreground">{job.jcNo}</span>
                          <StatusBadge status={job.status} />
                        </div>
                        <p className="font-semibold text-foreground truncate">{job.itemName}</p>
                        <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-sm text-muted-foreground">
                          {job.operationName && <span><Wrench className="inline h-3.5 w-3.5 mr-1" />{job.operationName}</span>}
                          {job.machineName && <span><Layers className="inline h-3.5 w-3.5 mr-1" />{job.machineName}</span>}
                          {job.woNo && <span className="font-mono">WO: {job.woNo}</span>}
                        </div>
                        {/* What is on the machine right now */}
                        {job.current && (
                          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-800">
                            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                            {ACTIVITY_LABEL[job.current.activity] ?? job.current.activity}{job.current.pieceNo ? ` · piece ${job.current.pieceNo}` : ''}
                            <span className="font-normal text-emerald-700">since {format(new Date(job.current.startedAt), 'HH:mm')}</span>
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className={cn('text-3xl font-bold tabular-nums', isIP ? 'text-emerald-600' : 'text-amber-600')}>
                          {good}<span className="text-base text-muted-foreground">/{planned}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">pcs</p>
                        <p className={cn('text-sm font-semibold mt-0.5', isIP ? 'text-emerald-600' : 'text-amber-600')}>{pct}%</p>
                      </div>
                    </div>
                    <Progress
                      value={pct}
                      className={cn('h-2.5 mt-3', isIP ? '[&>div]:bg-emerald-500' : '[&>div]:bg-amber-500')}
                    />
                    <p className={cn('text-xs font-semibold mt-2 flex items-center justify-end gap-1', isIP ? 'text-emerald-700' : 'text-amber-700')}>
                      {isIP ? 'Tap to continue' : 'Tap to resume'} <ArrowRight className="h-3 w-3" />
                    </p>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* Assigned to Me (PENDING/ASSIGNED) */}
        {myAssignedJobs.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <h2 className="text-base font-bold text-foreground">Assigned to Me</h2>
              <Badge variant="outline">{myAssignedJobs.length}</Badge>
            </div>
            <div className="space-y-3">
              {myAssignedJobs.map((job: any, idx: number) => (
                <button
                  key={job.id}
                  className="w-full rounded-xl bg-white border-2 border-primary/30 p-4 text-left shadow-sm transition-all active:scale-[0.98]"
                  onClick={() => navigate(`/shopfloor/job/${job.id}`)}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-mono font-bold text-foreground">{job.jcNo}</span>
                        {idx === 0 && <Badge className="bg-primary text-primary-foreground text-xs">NEXT</Badge>}
                      </div>
                      <p className="font-semibold text-foreground truncate">{job.itemName}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-sm text-muted-foreground">
                        {job.operationName && <span><Wrench className="inline h-3.5 w-3.5 mr-1" />{job.operationName}</span>}
                        {job.machineName && <span><Layers className="inline h-3.5 w-3.5 mr-1" />{job.machineName}</span>}
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">
                        Target: <span className="font-semibold text-foreground">{job.plannedQty} pcs</span>
                      </p>
                    </div>
                    <Button
                      size="lg"
                      className="bg-emerald-600 hover:bg-emerald-700 font-bold shrink-0 text-white"
                      style={{ minHeight: '56px', minWidth: '80px' }}
                      onClick={(e) => { e.stopPropagation(); navigate(`/shopfloor/job/${job.id}`) }}
                    >
                      <Play className="mr-1 h-5 w-5" /> Start
                    </Button>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Available Work — all PENDING jobs in system */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-foreground">Available Work</h2>
              {loadingAvail
                ? <span className="text-xs text-muted-foreground">Loading...</span>
                : <Badge variant="outline">{openJobs.length}</Badge>
              }
            </div>
            <Button variant="ghost" size="sm" onClick={() => refetchAvail()}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>

          {openJobs.length === 0 && !loadingAvail && (
            <div className="rounded-xl bg-white border p-8 text-center">
              <CheckCircle2 className="h-10 w-10 mx-auto mb-3 text-slate-300" />
              <p className="font-medium text-muted-foreground">No pending jobs right now</p>
              <p className="text-sm text-muted-foreground mt-1">Scan a QR code if you have a job card.</p>
            </div>
          )}

          <div className="space-y-2">
            {openJobs.map((job: any) => (
              <button
                key={job.id}
                className="w-full rounded-xl bg-white border p-4 text-left shadow-sm hover:border-primary/50 transition-all active:scale-[0.98]"
                onClick={() => navigate(`/shopfloor/job/${job.id}`)}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-mono font-semibold text-foreground">{job.jcNo}</span>
                      {job.priority && job.priority !== 'NORMAL' && (
                        <span className={cn('text-xs font-bold px-2 py-0.5 rounded border', PRIORITY_COLOR[job.priority] ?? '')}>
                          {job.priority}
                        </span>
                      )}
                    </div>
                    <p className="font-semibold text-foreground truncate">{job.itemName}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-sm text-muted-foreground">
                      {job.operationName && <span><Wrench className="inline h-3.5 w-3.5 mr-1" />{job.operationName}</span>}
                      {job.machineName && <span><Layers className="inline h-3.5 w-3.5 mr-1" />{job.machineName}</span>}
                      {job.woNo && <span className="font-mono text-xs">WO: {job.woNo}</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xl font-bold text-foreground tabular-nums">{Number(job.plannedQty || 0)}</p>
                    <p className="text-xs text-muted-foreground">pcs needed</p>
                    {job.dueDate && (
                      <p className="text-xs text-muted-foreground mt-1 flex items-center justify-end gap-1">
                        <Calendar className="h-3 w-3" />
                        {format(new Date(job.dueDate), 'dd MMM')}
                      </p>
                    )}
                    <ArrowRight className="h-4 w-4 text-muted-foreground ml-auto mt-1" />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Loading */}
        {loadingMy && activeJobs.length === 0 && myAssignedJobs.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">Loading your jobs...</div>
        )}

        {/* Completed Today */}
        {history.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-3">
              <History className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-bold text-foreground">Completed Today</h2>
              <Badge variant="outline">{history.length}</Badge>
            </div>
            <div className="rounded-xl bg-white border shadow-sm divide-y">
              {history.map((job: any) => {
                const good = Number(job.goodQty || 0)
                const planned = Number(job.plannedQty || 0)
                const reject = Number(job.rejectQty || 0)
                return (
                  <button
                    key={job.id}
                    className="w-full flex items-center justify-between p-4 text-left hover:bg-slate-50 transition-colors"
                    onClick={() => navigate(`/shopfloor/job/${job.id}`)}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                        <span className="font-mono font-semibold text-foreground">{job.jcNo ?? job.woNo}</span>
                        <span className="text-sm text-muted-foreground truncate">{job.itemName}</span>
                      </div>
                      <p className="text-sm text-muted-foreground mt-0.5 pl-6">
                        {job.operationName}{job.machineName && ` · ${job.machineName}`}
                        {job.completedAt && ` · ${format(new Date(job.completedAt), 'HH:mm')}`}
                      </p>
                    </div>
                    <div className="text-right shrink-0 ml-3">
                      <p className="font-semibold tabular-nums">
                        <span className="text-emerald-600">{good}</span>
                        {reject > 0 && <span className="text-red-500 text-sm"> / {reject} rej</span>}
                        <span className="text-muted-foreground text-sm"> / {planned}</span>
                      </p>
                      <ChevronRight className="h-4 w-4 text-muted-foreground ml-auto" />
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}
      </div>

      <Modal open={scanOpen} onOpenChange={setScanOpen} title="Scan Job Card QR Code" size="md">
        <QRScanner onScan={handleScan} />
      </Modal>
    </div>
  )
}
