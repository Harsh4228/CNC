import { useTableQuery } from '@/hooks/useTableQuery'
// Production → Job Cards board: manager / admin view of the shop floor right now.
// Board view: KPI strip + three live sections (Running, Up Next, Done Today).
// Table view: searchable / filterable data table for deeper analysis.
// Auto-refreshes every 15 s.
import { useMemo, useState } from 'react'
import { PlanMachinesDialog } from '@/components/production/board/PlanMachinesDialog'
import { usePermissions } from '@/hooks/usePermissions'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { format } from 'date-fns'
import { Activity, CheckCircle2, ChevronRight, Clock, Cpu, Eye, LayoutList, Pause, Play, RefreshCw, SlidersHorizontal, Wrench } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'

import { MachineLoader } from '@/components/shared/MachineLoader'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useT, translate } from '@/lib/i18n'
// ── Types ─────────────────────────────────────────────────────────────────────

interface JobCardRow {
  id: string
  jcNo: string
  woId: string
  woNo: string | null
  status: string
  sequence: number
  plannedQty: number | string
  goodQty: number | string
  rejectQty: number | string
  itemName: string | null
  itemCode: string | null
  operationName: string | null
  machineName: string | null
  operatorName: string | null
  startedAt?: string | null
  completedAt?: string | null
  dueDate?: string | null
  priority?: string | null
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const n = (v: number | string | null | undefined) => Number(v ?? 0)

const PRIORITY_STYLE: Record<string, string> = {
  URGENT: 'bg-red-600 text-white',
  HIGH: 'bg-orange-100 text-orange-800',
}

const STATUS_GROUPS = {
  running:  ['IN_PROGRESS', 'PAUSED'],
  upcoming: ['PENDING', 'ASSIGNED'],
  done:     ['COMPLETED'],
}

// ── Sub-components ────────────────────────────────────────────────────────────

/** One job card tile used in the board sections */
function JcTile({ jc, onClick, onPlan }: { jc: JobCardRow; onClick: () => void; onPlan?: () => void }) {
  const t = useT()
  const planned = Math.max(n(jc.plannedQty), 1)
  const good    = n(jc.goodQty)
  const reject  = n(jc.rejectQty)
  const pct     = Math.min(100, Math.round((good / planned) * 100))
  const running = jc.status === 'IN_PROGRESS'
  const paused  = jc.status === 'PAUSED'
  const done    = jc.status === 'COMPLETED'

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}
      className={cn(
        'group relative cursor-pointer rounded-xl border-2 bg-card p-4 shadow-sm transition-all hover:shadow-md active:scale-[0.99]',
        running ? 'border-emerald-400' : paused ? 'border-amber-400' : done ? 'border-border' : 'border-border hover:border-primary/40',
      )}
    >
      {/* Status dot */}
      <span className={cn(
        'absolute right-3 top-3 h-2.5 w-2.5 rounded-full',
        running ? 'animate-pulse bg-emerald-500' : paused ? 'bg-amber-400' : done ? 'bg-slate-300' : 'bg-slate-300',
      )} />

      {/* Priority */}
      {jc.priority && PRIORITY_STYLE[jc.priority] && (
        <span className={cn('mb-2 inline-block rounded px-1.5 py-0.5 text-2xs font-bold uppercase', PRIORITY_STYLE[jc.priority])}>
          {jc.priority}
        </span>
      )}

      {/* Part name */}
      <p className="truncate pr-5 font-bold leading-tight text-foreground">{jc.itemName ?? jc.jcNo}</p>
      <p className="font-mono text-xs text-muted-foreground">{jc.itemCode}</p>

      {/* Operation */}
      <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
        <Wrench className="h-3.5 w-3.5 shrink-0" />
        Op {jc.sequence}{jc.operationName ? ` · ${jc.operationName}` : ''}
      </div>

      {/* Machine · Operator */}
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {jc.machineName && (
          <span className="flex items-center gap-1"><Cpu className="h-3 w-3" />{jc.machineName}</span>
        )}
        {jc.operatorName && (
          <span className="truncate max-w-[120px]">{jc.operatorName}</span>
        )}
        {!jc.machineName && !jc.operatorName && (
          <span className="italic text-muted-foreground/60">{t('No machine assigned')}</span>
        )}
      </div>
      {onPlan && (
        <Button type="button" size="sm" variant="outline" className="mt-2 h-7 px-2 text-xs"
          onClick={(e) => { e.stopPropagation(); onPlan() }} onKeyDown={(e) => e.stopPropagation()}>
          <Cpu className="mr-1 h-3.5 w-3.5" />{jc.machineName ? t('Change machine(s)') : t('Plan machines')}
        </Button>
      )}

      {/* Progress */}
      <div className="mt-3 space-y-1">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-bold tabular-nums">
            {good}<span className="text-xs font-normal text-muted-foreground"> / {planned} pcs</span>
          </span>
          {reject > 0 && <span className="text-xs font-semibold text-red-600">{reject} rej</span>}
          <span className="text-xs font-semibold text-muted-foreground">{pct}%</span>
        </div>
        <Progress
          value={pct}
          className={cn('h-2', running ? '[&>div]:bg-emerald-500' : done ? '[&>div]:bg-slate-400' : '')}
        />
      </div>

      {/* WO + time */}
      <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
        <Link
          to={`/production/work-orders/${jc.woId}`}
          className="font-mono hover:text-primary hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {jc.woNo ?? '—'}
        </Link>
        {jc.completedAt && done && (
          <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{format(new Date(jc.completedAt), 'HH:mm')}</span>
        )}
        {jc.startedAt && running && (
          <span className="flex items-center gap-1 text-emerald-700"><Activity className="h-3 w-3" />{translate('started {time}', { time: format(new Date(jc.startedAt), 'HH:mm') })}</span>
        )}
      </div>

      {/* Hover arrow */}
      <ChevronRight className="absolute bottom-3 right-3 h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  )
}

/** Section: title + count badge + grid of tiles */
function BoardSection({
  title, icon: Icon, count, tone, children, emptyText,
}: {
  title: string
  icon: React.ElementType
  count: number
  tone: 'green' | 'amber' | 'slate'
  children: React.ReactNode
  emptyText: string
}) {
  const toneClass = {
    green: 'border-emerald-200 bg-emerald-50/50 text-emerald-800',
    amber: 'border-amber-200 bg-amber-50/50 text-amber-800',
    slate: 'border-border bg-muted/30 text-muted-foreground',
  }[tone]

  return (
    <section className="space-y-3">
      <div className={cn('flex items-center gap-2 rounded-xl border px-4 py-2.5', toneClass)}>
        <Icon className="h-4 w-4 shrink-0" />
        <h2 className="flex-1 font-semibold">{title}</h2>
        <span className="rounded-full bg-background/70 px-2.5 py-0.5 text-sm font-bold tabular-nums">{count}</span>
      </div>
      {count === 0 ? (
        <p className="rounded-xl border border-dashed py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {children}
        </div>
      )}
    </section>
  )
}

/** Top KPI tile */
function KpiTile({ label, value, tone, icon: Icon }: {
  label: string; value: number | string; tone: string; icon: React.ElementType
}) {
  return (
    <div className={cn('flex items-center gap-3 rounded-xl border p-4', tone)}>
      <Icon className="h-6 w-6 shrink-0 opacity-70" />
      <div className="min-w-0">
        <p className="text-2xl font-bold tabular-nums leading-tight">{value}</p>
        <p className="text-xs font-medium opacity-80">{label}</p>
      </div>
    </div>
  )
}

// ── Status filters for table view ─────────────────────────────────────────────
const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'PENDING',     label: 'Pending' },
  { value: 'ASSIGNED',    label: 'Assigned' },
  { value: 'IN_PROGRESS', label: 'Running' },
  { value: 'PAUSED',      label: 'Paused' },
  { value: 'ON_HOLD',     label: 'On hold' },
  { value: 'COMPLETED',   label: 'Completed' },
]

const dash = <span className="text-muted-foreground">—</span>

// ── Main component ────────────────────────────────────────────────────────────

export default function JobCards() {
  const t = useT()
  const tableQuery = useTableQuery('pages-production-job-cards')


  const navigate = useNavigate()
  const [view, setView]     = useState<'board' | 'table'>('board')
  const { can } = usePermissions()
  const canPlan = can('production.edit')
  const [planning, setPlanning] = useState<{ woId: string; jobCardId: string } | null>(null)
  const [statusFilter, setStatusFilter] = useState('all')

  // ── Board queries: load all active + recent completed ──
  const { data: activeData, isLoading: loadingActive, isFetching: fetchingActive, refetch } = useQuery({
    queryKey: ['jc-board-active'],
    // Load a wide page of all non-closed cards so we can group them client-side.
    // "Completed" are recent ones (the 500-row cap is safe for any normal shop floor).
    queryFn: () => productionApi.getJobCards({ page: 1, pageSize: 500 }),
    refetchInterval: 15_000,
    select: (d) => (d?.items ?? []) as JobCardRow[],
  })

  // ── Table query (paginated) ──
  const { data: tableData, isLoading: loadingTable , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['job-cards', statusFilter, ...tableQuery.queryKey],
    queryFn: () => productionApi.getJobCards({
      status: statusFilter === 'all' ? undefined : statusFilter,
      ...tableQuery.params,
    }),
    enabled: view === 'table',
  })

  // ── Board grouping ──
  const all = activeData ?? []
  const running  = useMemo(() => all.filter((j) => STATUS_GROUPS.running.includes(j.status)), [all])
  const upcoming = useMemo(() => all.filter((j) => STATUS_GROUPS.upcoming.includes(j.status)), [all])
  const done     = useMemo(() => all.filter((j) => STATUS_GROUPS.done.includes(j.status)), [all])

  // ── Table columns ──
  const columns: ColumnDef<JobCardRow>[] = [
    { accessorKey: 'jcNo', header: 'JC#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    {
      id: 'wo', header: 'WO#',
      cell: ({ row }) => row.original.woNo
        ? <Link to={`/production/work-orders/${row.original.woId}`} onClick={(e) => e.stopPropagation()} className="font-mono font-medium text-primary hover:underline">{row.original.woNo}</Link>
        : dash, accessorFn: (record) => record?.woNo},
    {
      id: 'item', header: t('Item'),
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="block truncate font-medium">{row.original.itemName ?? '—'}</span>
          <span className="font-mono text-xs text-muted-foreground">{row.original.itemCode}</span>
        </div>
      ), accessorFn: (record) => [record?.itemName, record?.itemCode].filter(value => value !== null && value !== undefined).join(' ')},
    { id: 'op', header: t('Operation'), cell: ({ row }) => `Op ${row.original.sequence}${row.original.operationName ? ` · ${row.original.operationName}` : ''}` , accessorFn: (record) => [record?.sequence, record?.operationName].filter(value => value !== null && value !== undefined).join(' ')},
    { id: 'machine', header: t('Machine'), cell: ({ row }) => row.original.machineName || dash , accessorFn: (record) => record?.machineName},
    { id: 'operator', header: t('Operator'), cell: ({ row }) => row.original.operatorName || dash , accessorFn: (record) => record?.operatorName},
    {
      id: 'progress', header: t('Progress'),
      cell: ({ row }) => {
        const planned = Math.max(n(row.original.plannedQty), 1)
        const good    = n(row.original.goodQty)
        const reject  = n(row.original.rejectQty)
        const pct     = Math.min(100, Math.round((good / planned) * 100))
        return (
          <div className="w-28 space-y-1">
            <div className="flex justify-between text-xs">
              <span className="font-semibold">{good}/{planned}</span>
              {reject > 0 && <span className="text-red-600">{reject} rej</span>}
            </div>
            <Progress value={pct} className="h-1.5" />
          </div>
        )
      }, accessorFn: (record) => [record?.plannedQty, record?.goodQty, record?.rejectQty].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'status', header: t('Status'), cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => navigate(`/production/job-cards/${row.original.id}`)}>
          <Eye className="h-4 w-4" />
        </Button>
      ),
    },
  ]

  const loading = view === 'board' ? loadingActive : loadingTable

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Job Cards')}
        description={t('Live overview of every operation on the shop floor.')}
        breadcrumbs={[{ label: t('Production') }, { label: t('Job Cards') }]}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={fetchingActive}>
              <RefreshCw className={cn('mr-1.5 h-4 w-4', fetchingActive && 'animate-spin')} />{t('Refresh')}
            </Button>
            <div className="flex rounded-lg border bg-muted/30 p-0.5">
              <button
                type="button"
                aria-pressed={view === 'board'}
                onClick={() => setView('board')}
                className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors duration-200 ease-out motion-reduce:transition-none',
                  view === 'board' ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                <Activity className="h-3.5 w-3.5" />{t('Board')}
              </button>
              <button
                type="button"
                aria-pressed={view === 'table'}
                onClick={() => setView('table')}
                className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors duration-200 ease-out motion-reduce:transition-none',
                  view === 'table' ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                <LayoutList className="h-3.5 w-3.5" />{t('Table')}
              </button>
            </div>
          </div>
        }
      />

      {loading && view === 'board' ? (
        <MachineLoader label={t('Loading job cards...')} />
      ) : view === 'board' ? (
        <div key="board" className="app-panel-enter space-y-6">
          {/* ── KPI Strip ── */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KpiTile
              label={t('Running now')}
              value={running.filter((j) => j.status === 'IN_PROGRESS').length}
              tone="border-emerald-200 bg-emerald-50 text-emerald-900"
              icon={Play}
            />
            <KpiTile
              label={t('Paused')}
              value={running.filter((j) => j.status === 'PAUSED').length}
              tone="border-amber-200 bg-amber-50 text-amber-900"
              icon={Pause}
            />
            <KpiTile
              label={t('Up next')}
              value={upcoming.length}
              tone="border-blue-200 bg-blue-50 text-blue-900"
              icon={SlidersHorizontal}
            />
            <KpiTile
              label={t('Completed')}
              value={done.length}
              tone="border-slate-200 bg-slate-50 text-slate-900"
              icon={CheckCircle2}
            />
          </div>

          {/* ── Running / Paused ── */}
          <BoardSection
            title={t('Running now')}
            icon={Activity}
            count={running.length}
            tone="green"
            emptyText="No job cards are running right now."
          >
            {running.map((jc) => (
              <JcTile key={jc.id} jc={jc} onClick={() => navigate(`/production/job-cards/${jc.id}`)}
                onPlan={canPlan && jc.status !== 'COMPLETED' ? () => setPlanning({ woId: jc.woId, jobCardId: jc.id }) : undefined} />
            ))}
          </BoardSection>

          {/* ── Up Next ── */}
          <BoardSection
            title={t('Up next')}
            icon={Clock}
            count={upcoming.length}
            tone="amber"
            emptyText="No job cards waiting to start."
          >
            {upcoming.map((jc) => (
              <JcTile key={jc.id} jc={jc} onClick={() => navigate(`/production/job-cards/${jc.id}`)} />
            ))}
          </BoardSection>

          {/* ── Done Today ── */}
          <BoardSection
            title={t('Completed')}
            icon={CheckCircle2}
            count={done.length}
            tone="slate"
            emptyText={t('Nothing completed yet.')}
          >
            {done.map((jc) => (
              <JcTile key={jc.id} jc={jc} onClick={() => navigate(`/production/job-cards/${jc.id}`)} />
            ))}
          </BoardSection>
        </div>
      ) : (
        /* ── Table view ── */
        <div key="table" className="app-panel-enter space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('Filter by status')}>
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => { setStatusFilter(f.value); tableQuery.resetPage() }}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  statusFilter === f.value
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
                aria-pressed={statusFilter === f.value}
              >
                {t(f.label)}
              </button>
            ))}
          </div>
          <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={tableData?.tableCapabilities} onExport={() => tableQuery.exportAll<JobCardRow>(params => productionApi.getJobCards({ status: statusFilter === 'all' ? undefined : statusFilter, ...params }))}
            columns={columns}
            data={(tableData?.items as JobCardRow[] | undefined) ?? []}
            isLoading={loadingTable}
            pagination={tableData
              ? { page: tableData.page, limit: tableData.pageSize, total: tableData.total, totalPages: tableData.totalPages ?? Math.ceil(tableData.total / tableData.pageSize) }
              : undefined}
            {...tableQuery.tableProps}
            searchable

            searchPlaceholder="Search by JC#, item, machine…"
            emptyMessage={statusFilter === 'all' ? 'No job cards yet' : 'No job cards with this status'}
            onRowClick={(row) => navigate(`/production/job-cards/${row.id}`)}
          />
        </div>
      )}
      <PlanMachinesDialog woId={planning?.woId ?? null} focusJobCardId={planning?.jobCardId} open={!!planning} onClose={() => setPlanning(null)} />
    </div>
  )
}
