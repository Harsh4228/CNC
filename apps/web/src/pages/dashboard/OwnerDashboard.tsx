import { useQuery } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Cpu, DollarSign, Package, Send, TrendingUp, Activity } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared/PageHeader'
import { KPICard } from '@/components/shared/KPICard'
import { dashboardApi } from '@/lib/api'
import { formatCurrency, cn } from '@/lib/utils'

const stagger = {
  container: { animate: { transition: { staggerChildren: 0.08 } } },
  item: { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0, transition: { duration: 0.35 } } },
}

export default function OwnerDashboard() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard', 'owner'],
    queryFn: dashboardApi.getOwner,
    refetchInterval: 60_000,
  })

  if (isLoading || (isError && !data)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Owner Dashboard" description="Business at a glance" breadcrumbs={[{ label: 'Dashboard' }]} />
        {isLoading ? <MachineLoader label="Loading dashboard..." className="min-h-[calc(100dvh-16rem)]" /> : (
          <div role="alert" className="rounded-lg border border-destructive/30 p-4">
            <p className="mb-3 text-sm text-destructive">Unable to load dashboard metrics.</p>
            <Button variant="outline" onClick={() => refetch()}>Try again</Button>
          </div>
        )}
      </div>
    )
  }

  const machineStatuses = [
    { label: 'Running',   count: data?.machines?.running,   dot: 'bg-emerald-500', text: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200' },
    { label: 'Idle',      count: data?.machines?.idle,      dot: 'bg-amber-400',   text: 'text-amber-600',   bg: 'bg-amber-50 border-amber-200' },
    { label: 'Breakdown', count: data?.machines?.breakdown, dot: 'bg-red-500',     text: 'text-red-600',     bg: 'bg-red-50 border-red-200' },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        title="Owner Dashboard"
        description="Business at a glance"
        breadcrumbs={[{ label: 'Dashboard' }]}
      />

      {/* Machine Status — horizontal pill strip */}
      <motion.div variants={stagger.container} initial="initial" animate="animate"
        className="grid grid-cols-1 gap-4 sm:grid-cols-3"
      >
        {machineStatuses.map((item) => (
          <motion.div key={item.label} variants={stagger.item} className="min-w-0">
            <div className={cn('h-full min-w-0 rounded-xl border p-5 flex items-center gap-4', item.bg)}>
              <div className={cn('h-10 w-10 rounded-full flex items-center justify-center', item.dot, 'opacity-20')} />
              <div className="relative -ml-12">
                <div className={cn('h-3 w-3 rounded-full absolute top-1.5 left-1.5', item.dot)} />
              </div>
              <div className="ml-4">
                {isLoading
                  ? <MachineLoader size="sm" />
                  : <p className={cn('text-4xl font-bold', item.text)}>{item.count ?? 0}</p>
                }
                <p className="text-sm text-muted-foreground font-medium">{item.label}</p>
              </div>
            </div>
          </motion.div>
        ))}
      </motion.div>

      {/* KPI Row */}
      <motion.div variants={stagger.container} initial="initial" animate="animate"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5"
      >
        {[
          { title: "Today's Production", value: data?.todayProduction ?? 0, unit: 'pcs', icon: Package, color: 'green' as const },
          { title: 'Pending Deliveries', value: data?.pendingDeliveries ?? 0, unit: 'orders', icon: Send, color: 'yellow' as const },
          ...(data?.overdueInvoicesAmount !== undefined || isLoading ? [{
            title: 'Overdue Invoices',
            value: isLoading ? '—' : formatCurrency(data?.overdueInvoicesAmount ?? 0),
            icon: DollarSign,
            color: 'red' as const,
            description: data?.overdueInvoicesCount ? `${data.overdueInvoicesCount} invoice(s) past due` : undefined,
          }] : []),
        ].map((kpi, i) => (
          <motion.div key={kpi.title} variants={stagger.item} className="min-w-0">
            <KPICard {...kpi} value={isLoading ? '—' : kpi.value} />
          </motion.div>
        ))}
      </motion.div>

      {/* Fleet + Revenue — two column */}
      <div className="grid lg:grid-cols-5 gap-5">
        {/* Machine Fleet — 3 cols */}
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="h-4 w-4 text-primary" />
              Machine Fleet
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">
                <MachineLoader label="Loading fleet..." size="sm" />
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  { label: 'Total Machines', value: data?.machines?.total ?? 0 },
                  { label: 'Running',         value: data?.machines?.running ?? 0, bar: (data?.machines?.running ?? 0) / Math.max(data?.machines?.total ?? 1, 1), color: 'bg-emerald-500' },
                  { label: 'Idle',            value: data?.machines?.idle ?? 0,    bar: (data?.machines?.idle ?? 0)    / Math.max(data?.machines?.total ?? 1, 1), color: 'bg-amber-400' },
                  { label: 'Breakdown',       value: data?.machines?.breakdown ?? 0,bar: (data?.machines?.breakdown ?? 0) / Math.max(data?.machines?.total ?? 1, 1), color: 'bg-red-500' },
                  { label: 'Utilisation',     value: `${data?.machines?.utilizationPct ?? 0}%`, bar: (data?.machines?.utilizationPct ?? 0) / 100, color: 'bg-primary' },
                ].map((row) => (
                  <div key={row.label} className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground w-28 shrink-0">{row.label}</span>
                    {row.bar !== undefined && (
                      <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className={cn('h-full rounded-full transition-all', row.color)} style={{ width: `${row.bar * 100}%` }} />
                      </div>
                    )}
                    <span className="text-sm font-semibold text-foreground w-10 text-right">{row.value}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Revenue — 2 cols */}
        {(isLoading || data?.outstandingReceivables !== undefined) && (
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <TrendingUp className="h-4 w-4 text-emerald-500" />
                Revenue Overview
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {isLoading ? (
                <MachineLoader label="Loading revenue..." size="sm" />
              ) : (
                <>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Outstanding Receivables</p>
                    <p className="break-words text-2xl sm:text-3xl font-bold text-emerald-600">
                      {formatCurrency(data?.outstandingReceivables ?? 0)}
                    </p>
                  </div>
                  <div className="border-t pt-4 space-y-2.5">
                    {[
                      { label: 'Overdue', value: formatCurrency(data?.overdueInvoicesAmount ?? 0), color: 'text-red-600' },
                      { label: 'Pending deliveries', value: `${data?.pendingDeliveries ?? 0} orders`, color: 'text-amber-600' },
                    ].map(row => (
                      <div key={row.label} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">{row.label}</span>
                        <span className={cn('text-sm font-semibold', row.color)}>{row.value}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
