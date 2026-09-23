import { useQuery } from '@tanstack/react-query'
import { Cpu, AlertTriangle, DollarSign, Package, TrendingUp, Send } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/shared/PageHeader'
import { KPICard } from '@/components/shared/KPICard'
import { dashboardApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { cn } from '@/lib/utils'

export default function OwnerDashboard() {
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'owner'],
    queryFn: dashboardApi.getOwner,
    refetchInterval: 60000,
  })

  return (
    <div className="space-y-6">
      <PageHeader title="Owner Dashboard" description="Business at a glance" breadcrumbs={[{ label: 'Dashboard' }]} />

      {/* Machine Status - Large */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: 'Running', count: data?.machines?.running, color: 'bg-green-500', textColor: 'text-green-700' },
          { label: 'Idle', count: data?.machines?.idle, color: 'bg-yellow-400', textColor: 'text-yellow-700' },
          { label: 'Breakdown', count: data?.machines?.breakdown, color: 'bg-red-500', textColor: 'text-red-700' },
        ].map((item) => (
          <Card key={item.label}>
            <CardContent className="pt-6 text-center">
              <div className={cn('mx-auto mb-3 h-4 w-4 rounded-full', item.color)} />
              {isLoading ? (
                <Skeleton className="mx-auto h-12 w-16" />
              ) : (
                <p className={cn('text-5xl font-bold', item.textColor)}>{item.count ?? 0}</p>
              )}
              <p className="mt-1 text-sm text-muted-foreground font-medium">{item.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-3 gap-4">
        <KPICard
          title="Today's Production"
          value={isLoading ? '—' : (data?.todayProduction ?? 0)}
          unit="pcs"
          icon={Package}
          color="green"
        />
        <KPICard
          title="Pending Deliveries"
          value={isLoading ? '—' : (data?.pendingDeliveries ?? 0)}
          unit="orders"
          icon={Send}
          color="yellow"
        />
        {(isLoading || data?.overdueInvoicesAmount !== undefined) && (
          <KPICard
            title="Overdue Invoices"
            value={isLoading ? '—' : formatCurrency(data?.overdueInvoicesAmount ?? 0)}
            icon={DollarSign}
            color="red"
            description={data?.overdueInvoicesCount !== undefined ? `${data.overdueInvoicesCount} invoice(s) past due` : undefined}
          />
        )}
      </div>

      {/* Machine Summary Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Cpu className="h-5 w-5" />
            Machine Fleet Summary
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-24" />
          ) : (
            <div className="grid grid-cols-2 gap-4 text-center md:grid-cols-5">
              {[
                { label: 'Total Machines', value: data?.machines?.total ?? 0, color: 'text-gray-700' },
                { label: 'Running', value: data?.machines?.running ?? 0, color: 'text-green-600' },
                { label: 'Idle', value: data?.machines?.idle ?? 0, color: 'text-yellow-600' },
                { label: 'Breakdown', value: data?.machines?.breakdown ?? 0, color: 'text-red-600' },
                { label: 'Utilization', value: `${data?.machines?.utilizationPct ?? 0}%`, color: 'text-blue-600' },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border p-4">
                  <p className={cn('text-3xl font-bold', item.color)}>{item.value}</p>
                  <p className="text-sm text-muted-foreground mt-1">{item.label}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Revenue Overview — receivables are only sent to cost roles */}
      {(isLoading || data?.outstandingReceivables !== undefined) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-green-500" />
              Revenue Overview
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-24" />
            ) : (
              <div className="text-center py-4 space-y-2">
                <p className="text-5xl font-bold text-green-600">
                  {formatCurrency(data?.outstandingReceivables ?? 0)}
                </p>
                <p className="text-sm text-muted-foreground">Total outstanding receivables</p>
                <p className="text-sm text-muted-foreground mt-2">
                  {formatCurrency(data?.overdueInvoicesAmount ?? 0)} overdue · {data?.pendingDeliveries ?? 0} pending delivery orders
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
