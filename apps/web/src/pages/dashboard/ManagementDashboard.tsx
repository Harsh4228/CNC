import { DataTable } from '@/components/shared/DataTable'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Factory, Cpu, AlertTriangle, DollarSign, Wrench, Send, Wallet, ChevronRight,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { KPICard } from '@/components/shared/KPICard'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { dashboardApi, financeApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { ShopOverhead } from '@/types'
import { formatCurrency, formatDate, cn } from '@/lib/utils'

const MACHINE_STATUS_COLORS: Record<string, { dot: string; card: string }> = {
  RUNNING:     { dot: 'bg-emerald-500', card: 'border-emerald-200 bg-emerald-50/60' },
  IDLE:        { dot: 'bg-amber-400',   card: 'border-amber-200 bg-amber-50/60' },
  BREAKDOWN:   { dot: 'bg-red-500',     card: 'border-red-200 bg-red-50/60' },
  MAINTENANCE: { dot: 'bg-orange-400',  card: 'border-orange-200 bg-orange-50/60' },
  SETUP:       { dot: 'bg-blue-400',    card: 'border-blue-200 bg-blue-50/60' },
}

const stagger = {
  container: { animate: { transition: { staggerChildren: 0.06 } } },
  item: { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0, transition: { duration: 0.32 } } },
}

export default function ManagementDashboard() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard', 'management'],
    queryFn: dashboardApi.getManagement,
    refetchInterval: 30_000,
  })
  const { data: shopFloor, isLoading: sfLoading, isError: sfError, refetch: refetchShopFloor } = useQuery({
    queryKey: ['dashboard', 'shop-floor'],
    queryFn: dashboardApi.getShopFloor,
    refetchInterval: 30_000,
  })
  const perms = usePermissions()
  const { data: overhead } = useQuery<ShopOverhead>({
    queryKey: ['shop-overhead'],
    queryFn: financeApi.getShopOverhead,
    enabled: perms.can('costing.view') || perms.can('finance.view'),
    staleTime: 60_000,
  })
  const { data: deliveryRisk, isLoading: drLoading, isError: drError, refetch: refetchDeliveryRisk , error: tableReadError0 } = useQuery({
    queryKey: ['dashboard', 'delivery-risk'],
    queryFn: dashboardApi.getDeliveryRisk,
    refetchInterval: 60_000,
  })

  if (isLoading) {
    return (
      <div className="min-w-0 space-y-6">
        <PageHeader title="Management Dashboard" description="Real-time overview of manufacturing operations" breadcrumbs={[{ label: 'Dashboard' }]} />
        <MachineLoader label="Loading dashboard..." className="min-h-[calc(100dvh-16rem)]" />
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Management Dashboard"
        description="Real-time overview of manufacturing operations"
        breadcrumbs={[{ label: 'Dashboard' }]}
      />

      {/* KPI Cards */}
      <motion.div
        variants={stagger.container} initial="initial" animate="animate"
        className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6"
      >
        {isError && !data ? (
            <div role="alert" className="col-span-full rounded-lg border border-destructive/30 p-4">
              <p className="mb-3 text-sm text-destructive">Unable to load dashboard metrics.</p>
              <Button variant="outline" onClick={() => refetch()}>Try again</Button>
            </div>
          ) : (
            <>
              {[
                { title: 'Active Work Orders', value: data?.activeWorkOrders ?? 0, icon: Factory, color: 'blue' as const },
                { title: 'Machines Running', value: data?.machineStatus?.running ?? 0, icon: Cpu, color: 'green' as const, description: `${data?.machineStatus?.idle ?? 0} idle · ${data?.machineStatus?.breakdown ?? 0} down` },
                { title: 'Dispatched Today', value: `${data?.dispatchedToday ?? 0} pcs`, icon: Send, color: 'green' as const },
                { title: 'At-Risk Orders', value: data?.atRiskWorkOrders ?? 0, icon: AlertTriangle, color: 'red' as const },
                ...(data?.pendingInvoicesAmount !== undefined ? [{ title: 'Pending Invoices', value: formatCurrency(data.pendingInvoicesAmount), icon: DollarSign, color: 'yellow' as const }] : []),
                { title: 'Breakdowns Today', value: data?.breakdownsToday ?? 0, icon: Wrench, color: (data?.breakdownsToday ?? 0) > 0 ? ('red' as const) : ('green' as const) },
              ].map((kpi) => (
                <motion.div key={kpi.title} variants={stagger.item} className="min-w-0">
                  <KPICard {...kpi} />
                </motion.div>
              ))}
            </>
          )
        }
      </motion.div>

      {/* OEE + Shop Overhead side-by-side */}
      {(data?.machineOEE || overhead) && (
        <div className="grid lg:grid-cols-2 gap-5">
          {data?.machineOEE && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold">OEE Summary</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-3">
                  {[
                    { label: 'Availability', value: data.machineOEE.availability, color: 'text-blue-600', bar: 'bg-blue-500' },
                    { label: 'Quality',      value: data.machineOEE.quality,      color: 'text-emerald-600', bar: 'bg-emerald-500' },
                    { label: 'Performance',  value: data.machineOEE.performance,  color: 'text-amber-600', bar: 'bg-amber-400' },
                  ].map((oee) => (
                    <div key={oee.label} className="min-w-0 text-center">
                      <p className={cn('break-words text-2xl sm:text-3xl font-bold', oee.color)}>{oee.value?.toFixed(1)}%</p>
                      <p className="text-xs text-muted-foreground mt-1">{oee.label}</p>
                      <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className={cn('h-full rounded-full', oee.bar)} style={{ width: `${oee.value ?? 0}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {overhead && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Wallet className="h-4 w-4" /> Shop Overhead
                </CardTitle>
                <Link to="/finance/shop-costs" className="flex items-center text-xs text-primary hover:underline">
                  Manage <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </CardHeader>
              <CardContent>
                {overhead.monthly > 0 ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      ['Per month', formatCurrency(overhead.monthly)],
                      ['Per day', formatCurrency(overhead.perDay)],
                      ['Per hour', formatCurrency(overhead.perHour)],
                      ['Per machine hour', overhead.perMachineHour !== null ? formatCurrency(overhead.perMachineHour) : '—'],
                    ].map(([label, value]) => (
                      <div key={label} className="min-w-0 rounded-lg bg-muted/40 px-3 py-2.5">
                        <p className="text-xs text-muted-foreground">{label}</p>
                        <p className="break-words text-base font-bold">{value}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground py-2">
                    No shop costs entered yet. <Link to="/finance/shop-costs" className="text-primary hover:underline">Add costs →</Link>
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Live Machine Status + Delivery Risk */}
      <div className="grid xl:grid-cols-3 gap-5">
        {/* Machine grid — 2 cols */}
        <Card className="xl:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="h-4 w-4 text-primary" /> Live Machine Status
            </CardTitle>
          </CardHeader>
          <CardContent>
            {sfLoading ? (
              <MachineLoader label="Loading machines..." size="sm" />
            ) : sfError && !shopFloor ? (
              <div role="alert">
                <p className="mb-3 text-sm text-destructive">Unable to load machine status.</p>
                <Button variant="outline" onClick={() => refetchShopFloor()}>Try again</Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 min-[400px]:grid-cols-2 sm:grid-cols-3">
                {(shopFloor ?? []).map((item: any) => {
                  const m = item.machine
                  const status = m?.status || 'IDLE'
                  const colors = MACHINE_STATUS_COLORS[status] ?? { dot: 'bg-muted', card: 'border-border' }
                  return (
                    <div key={m?.id} className={cn('min-w-0 rounded-lg border p-3', colors.card)}>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="min-w-0 break-words font-semibold text-sm">{m?.code}</span>
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', colors.dot)} />
                      </div>
                      <p className="text-xs text-muted-foreground truncate">{m?.name}</p>
                      {item.operator && <p className="mt-1 text-xs font-medium truncate">{item.operator.name}</p>}
                      {item.currentJob && <p className="mt-0.5 text-[11px] text-muted-foreground truncate">JC: {item.currentJob.jcNo}</p>}
                    </div>
                  )
                })}
                {!sfLoading && (!shopFloor || shopFloor.length === 0) && (
                  <p className="col-span-full py-6 text-center text-sm text-muted-foreground">No machines found</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Delivery Risk — 1 col */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 text-red-500" /> Delivery Risk
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {drLoading ? (
              <MachineLoader label="Loading delivery risks..." size="sm" />
            ) : drError && !deliveryRisk ? (
              <div role="alert" className="p-5">
                <p className="mb-3 text-sm text-destructive">Unable to load delivery risks.</p>
                <Button variant="outline" onClick={() => refetchDeliveryRisk()}>Try again</Button>
              </div>
            ) : !deliveryRisk?.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No orders at risk</p>
            ) : (
              <DataTable<NonNullable<typeof deliveryRisk>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void refetchDeliveryRisk() }} tableId="pages-dashboard-management-dashboard-detail-1" data={deliveryRisk.slice(0, 8) ?? []} columns={[
                  {
                      id: 'woNo', header: "WO#", accessorFn: (order, index) => order?.woNo, cell: ({ row }) => {
                          const order = row.original;
                          return <div className="font-mono text-xs">{order.woNo}</div>;
                      }
                  },
                  {
                      id: 'isOverdue', header: "Due", accessorFn: (order, index) => order?.dueDate, meta: { filterType: 'date' }, cell: ({ row }) => {
                          const order = row.original;
                          return <div className={cn('text-xs', order.isOverdue ? 'text-red-600 font-medium' : 'text-amber-600')}>{formatDate(order.dueDate)}</div>;
                      }
                  },
                  {
                      id: 'daysUntilDue', header: "Days", accessorFn: (order, index) => order?.daysUntilDue, cell: ({ row }) => {
                          const order = row.original;
                          return <div className="text-right text-xs font-semibold">{order.daysUntilDue}d</div>;
                      }
                  }
              ]} />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
