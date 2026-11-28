// Management dashboard: what a production manager needs at a glance, all real figures.
//   1. Key numbers (each opens its page): work orders, overdue, machines running, pieces today, downtime, dispatched,
//      receivables (costing roles)
//   2. Needs attention (things to act on now)  |  Delivery risk (orders due soon, with progress)
//   3. Machines now (job, operator, what runs on which piece)  |  Shop overhead (costing roles)
// Live: any change on the floor refreshes it (at most once every few seconds), plus a 30 s fallback.
import { useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, CalendarClock, CheckCircle2, ChevronRight, Clock, Cpu, Factory, IndianRupee, PackageCheck, RefreshCw,
  Send, TimerOff, Wallet,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { dashboardApi, financeApi, productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { useLiveEvents } from '@/lib/live'
import { ACTIVITY_LABEL } from '@/components/shopfloor/task/taskUi'
import type { ActivityType, ShopOverhead } from '@/types'
import type { MachineLiveSnapshot } from '@/types/production'
import { formatCurrency, formatDate, cn } from '@/lib/utils'
import { GettingStarted } from '@/components/dashboard/GettingStarted'

interface Management {
  activeWorkOrders: number
  overdueWorkOrders: number
  atRiskWorkOrders: number
  machineStatus: { running: number; idle: number; breakdown: number; maintenance: number; total: number; utilizationPct: number }
  today: {
    okPieces: number; rejectedPieces: number; reworkPieces: number; rejectionPct: number
    downtimeMin: number; openStops: number; breakdowns: number; dispatchedQty: number; dispatchNotes: number
  }
  attention: { key: string; label: string; count: number; to: string; tone: 'red' | 'amber' }[]
  pendingInvoicesAmount?: number
  pendingInvoicesCount?: number
}
interface RiskRow {
  id: string; woNo: string; itemCode: string | null; itemName: string | null; customer: string | null
  qty: string; qtyCompleted: string; dueDate: string | null; priority: string; daysUntilDue: number | null; progressPct: number; isOverdue: boolean
}

const STATUS: Record<string, { dot: string; ring: string; label: string }> = {
  RUNNING: { dot: 'bg-emerald-500', ring: 'border-emerald-200 bg-emerald-50/50', label: 'Running' },
  IDLE: { dot: 'bg-slate-400', ring: 'border-border bg-card', label: 'Idle' },
  BREAKDOWN: { dot: 'bg-red-500', ring: 'border-red-300 bg-red-50/60', label: 'Breakdown' },
  MAINTENANCE: { dot: 'bg-amber-500', ring: 'border-amber-200 bg-amber-50/60', label: 'Maintenance' },
  OFFLINE: { dot: 'bg-slate-300', ring: 'border-border bg-muted/30', label: 'Offline' },
}

const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m` : `${min}m`)

/** A key number that opens its page */
function Stat({ to, label, value, sub, icon: Icon, tone = 'default' }: {
  to: string; label: string; value: string | number; sub?: string; icon: typeof Factory; tone?: 'default' | 'good' | 'warn' | 'bad'
}) {
  const tones = {
    default: 'text-primary bg-primary/10', good: 'text-emerald-700 bg-emerald-50', warn: 'text-amber-700 bg-amber-50', bad: 'text-red-700 bg-red-50',
  }
  return (
    <Link to={to} className="group flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-start justify-between gap-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-md', tones[tone])}><Icon className="h-4 w-4" /></span>
      </div>
      <p className={cn('text-2xl font-bold tabular-nums tracking-tight sm:text-3xl', tone === 'bad' ? 'text-red-700' : tone === 'warn' ? 'text-amber-700' : 'text-foreground')}>{value}</p>
      {sub && <p className="flex items-center justify-between gap-1 text-xs text-muted-foreground">{sub}<ChevronRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" /></p>}
    </Link>
  )
}


export default function ManagementDashboard() {
  const qc = useQueryClient()
  const perms = usePermissions()
  const { data, isLoading, isError, refetch, dataUpdatedAt, isFetching } = useQuery<Management>({
    queryKey: ['dashboard', 'management'], queryFn: dashboardApi.getManagement, refetchInterval: 30_000,
  })
  const { data: risk = [], isLoading: riskLoading } = useQuery<RiskRow[]>({
    queryKey: ['dashboard', 'delivery-risk'], queryFn: dashboardApi.getDeliveryRisk, refetchInterval: 60_000,
  })
  const { data: machines = [], isLoading: machinesLoading } = useQuery<MachineLiveSnapshot[]>({
    queryKey: ['dashboard', 'live-machines'], queryFn: productionApi.getLiveBoard, refetchInterval: 30_000,
  })
  const { data: overhead } = useQuery<ShopOverhead>({
    queryKey: ['shop-overhead'], queryFn: financeApi.getShopOverhead,
    enabled: perms.can('costing.view') || perms.can('finance.view'), staleTime: 60_000,
  })

  // Live: floor events refresh the dashboard (bursts: at most once every 3 s)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  useLiveEvents(['task-started', 'task-updated', 'task-completed', 'task-pieces', 'tasks-changed', 'machine-status-changed', 'work-order-changed'], () => {
    if (pending.current) return
    pending.current = setTimeout(() => {
      pending.current = null
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
    }, 3000)
  })
  const refreshAll = () => { void qc.invalidateQueries({ queryKey: ['dashboard'] }) }

  if (isLoading) {
    return (
      <div className="min-w-0 space-y-6">
        <PageHeader title="Dashboard" description="Today on the shop floor" breadcrumbs={[{ label: 'Dashboard' }]} />
        <MachineLoader label="Loading dashboard..." className="min-h-[calc(100dvh-16rem)]" />
      </div>
    )
  }

  const t = data?.today
  const ms = data?.machineStatus
  const down = (ms?.breakdown ?? 0) + (ms?.maintenance ?? 0)

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="Dashboard"
        description="Today on the shop floor — every number opens its page"
        breadcrumbs={[{ label: 'Dashboard' }]}
        actions={
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {/* Set-up and first-week steps: a small button that opens them (not a card taking the page) */}
            <GettingStarted />
            <span className="hidden items-center gap-1.5 sm:flex">
              <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
              Live · updated {dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}
            </span>
            <Button variant="outline" size="sm" onClick={refreshAll} disabled={isFetching}>
              <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', isFetching && 'animate-spin')} />Refresh
            </Button>
          </div>
        }
      />


      {isError && !data && (
        <div role="alert" className="rounded-lg border border-destructive/30 p-4">
          <p className="mb-3 text-sm text-destructive">Unable to load the dashboard.</p>
          <Button variant="outline" onClick={() => refetch()}>Try again</Button>
        </div>
      )}

      {/* ── 1. Key numbers ── */}
      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat to="/production/work-orders" label="Active work orders" value={data.activeWorkOrders} icon={Factory}
            sub={data.atRiskWorkOrders ? `${data.atRiskWorkOrders} due within 2 days` : 'released / in progress'} />
          <Stat to="/production/work-orders" label="Overdue orders" value={data.overdueWorkOrders} icon={CalendarClock}
            tone={data.overdueWorkOrders ? 'bad' : 'good'} sub={data.overdueWorkOrders ? 'past the due date' : 'none overdue'} />
          <Stat to="/production/live" label="Machines running" value={`${ms?.running ?? 0} / ${ms?.total ?? 0}`} icon={Cpu}
            tone={down ? 'bad' : 'default'} sub={`${ms?.idle ?? 0} idle${down ? ` · ${down} down` : ''}`} />
          <Stat to="/production/work-orders" label="Pieces OK today" value={t?.okPieces ?? 0} icon={PackageCheck} tone="good"
            sub={t && (t.rejectedPieces || t.reworkPieces) ? `${t.rejectedPieces} rejected (${t.rejectionPct}%)${t.reworkPieces ? ` · ${t.reworkPieces} rework` : ''}` : 'no rejects today'} />
          <Stat to="/production/live" label="Downtime today" value={hm(t?.downtimeMin ?? 0)} icon={TimerOff}
            tone={(t?.openStops ?? 0) > 0 ? 'warn' : 'default'}
            sub={`machine-hours · ${t?.openStops ? `${t.openStops} stop${t.openStops === 1 ? '' : 's'} open` : `${t?.breakdowns ?? 0} breakdown${t?.breakdowns === 1 ? '' : 's'}`}`} />
          {data.pendingInvoicesAmount !== undefined ? (
            <Stat to="/finance/ar" label="Receivables" value={formatCurrency(data.pendingInvoicesAmount)} icon={IndianRupee}
              sub={`${data.pendingInvoicesCount ?? 0} invoice${data.pendingInvoicesCount === 1 ? '' : 's'} unpaid`} />
          ) : (
            <Stat to="/dispatch/notes" label="Dispatched today" value={`${t?.dispatchedQty ?? 0} pcs`} icon={Send}
              sub={`${t?.dispatchNotes ?? 0} dispatch note${t?.dispatchNotes === 1 ? '' : 's'}`} />
          )}
        </div>
      )}

      {/* ── 2. Needs attention  |  Delivery risk ── */}
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" />Needs attention</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {!data?.attention.length ? (
              <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-4 text-sm font-medium text-emerald-800"><CheckCircle2 className="h-5 w-5" />All clear — nothing waiting on you.</p>
            ) : data.attention.map((a) => (
              <Link key={a.key} to={a.to}
                className={cn('group flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:shadow-sm',
                  a.tone === 'red' ? 'border-red-200 bg-red-50/60 hover:border-red-300' : 'border-amber-200 bg-amber-50/50 hover:border-amber-300')}>
                <span className={cn('flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm font-black tabular-nums',
                  a.tone === 'red' ? 'bg-red-600 text-white' : 'bg-amber-500 text-white')}>{a.count}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.label}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold"><Clock className="h-4 w-4 text-red-500" />Delivery risk <span className="font-normal text-muted-foreground">· due within 5 days</span></CardTitle>
            <Link to="/production/work-orders" className="flex items-center text-xs text-primary hover:underline">All orders <ChevronRight className="h-3.5 w-3.5" /></Link>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {riskLoading ? <MachineLoader label="Loading..." size="sm" /> : !risk.length ? (
              <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-4 text-sm font-medium text-emerald-800"><CheckCircle2 className="h-5 w-5" />No order is due in the next 5 days.</p>
            ) : risk.slice(0, 7).map((o) => (
              <Link key={o.id} to={`/production/work-orders/${o.id}`} className="group grid grid-cols-[6.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:border-primary/40 hover:bg-muted/40 sm:grid-cols-[7rem_minmax(0,1fr)_8rem_5.5rem]">
                <span className="font-mono text-xs font-semibold">{o.woNo}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{o.itemName ?? o.itemCode ?? '—'}</span>
                  <span className="block truncate text-2xs text-muted-foreground">{o.customer ?? 'For stock'} · {Number(o.qtyCompleted)}/{Number(o.qty)} pcs</span>
                </span>
                <span className="hidden items-center gap-2 sm:flex">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className={cn('block h-full rounded-full', o.isOverdue ? 'bg-red-500' : 'bg-primary')} style={{ width: `${o.progressPct}%` }} /></span>
                  <span className="w-8 text-right text-2xs tabular-nums text-muted-foreground">{o.progressPct}%</span>
                </span>
                <span className={cn('rounded-md px-2 py-1 text-center text-2xs font-bold', o.isOverdue ? 'bg-red-100 text-red-700' : (o.daysUntilDue ?? 9) <= 1 ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground')}
                  title={o.dueDate ? formatDate(o.dueDate) : undefined}>
                  {o.isOverdue ? `${Math.abs(o.daysUntilDue ?? 0)}d late` : o.daysUntilDue === 0 ? 'today' : `in ${o.daysUntilDue}d`}
                </span>
              </Link>
            ))}
            {risk.length > 7 && <p className="pt-1 text-center text-xs text-muted-foreground">+{risk.length - 7} more due soon</p>}
          </CardContent>
        </Card>
      </div>

      {/* ── 3. Machines now  |  Shop overhead ── */}
      <div className={cn('grid gap-4', overhead && 'xl:grid-cols-4')}>
        <Card className={cn(overhead && 'xl:col-span-3')}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold"><Cpu className="h-4 w-4 text-primary" />Machines now</CardTitle>
            <Link to="/production/live" className="flex items-center text-xs text-primary hover:underline">Live board <ChevronRight className="h-3.5 w-3.5" /></Link>
          </CardHeader>
          <CardContent>
            {machinesLoading ? <MachineLoader label="Loading machines..." size="sm" /> : !machines.length ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No machines yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {machines.map((m) => {
                  const st = STATUS[m.currentStatus] ?? STATUS.IDLE
                  const task = m.currentTask
                  const timer = task?.timer
                  return (
                    <Link key={m.machineId} to="/production/live"
                      className={cn('min-w-0 rounded-lg border p-3 transition-all hover:shadow-sm', st.ring)}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-sm font-bold">{m.code}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-2xs font-semibold text-muted-foreground"><span className={cn('h-2 w-2 rounded-full', st.dot)} />{st.label}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{m.name}</p>
                      {m.downtime && <p className="mt-1 truncate text-xs font-medium text-red-700">Stopped {hm(m.downtime.durationMin)} · {m.downtime.reasonCategory.replace(/_/g, ' ').toLowerCase()}</p>}
                      {task ? (
                        <div className="mt-2 space-y-0.5 border-t pt-2 text-xs">
                          <p className="truncate"><span className="font-mono font-semibold text-primary">{task.woNo}</span> · {task.itemName}</p>
                          <p className="truncate text-muted-foreground">{task.operationName}{task.operatorName ? ` · ${task.operatorName}` : ''}</p>
                          {timer && (
                            <p className="truncate font-medium text-emerald-800">● {timer.label ?? ACTIVITY_LABEL[timer.activity as ActivityType] ?? timer.activity}{timer.pieceNo != null ? ` · piece ${timer.pieceNo}` : ''}{timer.operatorName ? ` · ${timer.operatorName}` : ''}</p>
                          )}
                          <div className="flex items-center gap-2 pt-1">
                            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${task.plannedQty ? Math.min(100, Math.round((task.qtyOk / task.plannedQty) * 100)) : 0}%` }} /></span>
                            <span className="text-2xs tabular-nums text-muted-foreground">{task.qtyOk}/{task.plannedQty}</span>
                          </div>
                        </div>
                      ) : <p className="mt-2 border-t pt-2 text-xs italic text-muted-foreground">No job running</p>}
                    </Link>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {overhead && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold"><Wallet className="h-4 w-4" />Shop overhead</CardTitle>
              <Link to="/finance/shop-costs" className="flex items-center text-xs text-primary hover:underline">Manage <ChevronRight className="h-3.5 w-3.5" /></Link>
            </CardHeader>
            <CardContent>
              {overhead.monthly > 0 ? (
                <div className="grid grid-cols-2 gap-2 xl:grid-cols-1">
                  {([['Per month', formatCurrency(overhead.monthly)], ['Per day', formatCurrency(overhead.perDay)], ['Per hour', formatCurrency(overhead.perHour)],
                    ['Per machine hour', overhead.perMachineHour !== null ? formatCurrency(overhead.perMachineHour) : '—']] as [string, string][]).map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-lg bg-muted/40 px-3 py-2">
                      <p className="text-2xs text-muted-foreground">{label}</p>
                      <p className="truncate text-sm font-bold tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-2 text-sm text-muted-foreground">No shop costs entered yet. <Link to="/finance/shop-costs" className="text-primary hover:underline">Add costs →</Link></p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
