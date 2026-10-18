import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Factory, Cpu, AlertTriangle, TrendingDown, DollarSign, CheckSquare, Wrench, Send, Wallet, ChevronRight,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { KPICard } from '@/components/shared/KPICard'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { dashboardApi, financeApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { ShopOverhead } from '@/types'
import { formatCurrency, formatDate } from '@/lib/utils'
import { cn } from '@/lib/utils'

const MACHINE_STATUS_COLORS: Record<string, string> = {
  RUNNING: 'bg-green-500',
  IDLE: 'bg-yellow-400',
  BREAKDOWN: 'bg-red-500',
  MAINTENANCE: 'bg-orange-400',
  SETUP: 'bg-blue-400',
}

export default function ManagementDashboard() {
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'management'],
    queryFn: dashboardApi.getManagement,
    refetchInterval: 30000,
  })

  const { data: shopFloor, isLoading: sfLoading } = useQuery({
    queryKey: ['dashboard', 'shop-floor'],
    queryFn: dashboardApi.getShopFloor,
    refetchInterval: 30000,
  })

  // Shop overhead (Finance → Shop costs) — money, so only for roles that see costs
  const perms = usePermissions()
  const canSeeOverhead = perms.can('costing.view') || perms.can('finance.view')
  const { data: overhead } = useQuery<ShopOverhead>({
    queryKey: ['shop-overhead'],
    queryFn: financeApi.getShopOverhead,
    enabled: canSeeOverhead,
    staleTime: 60_000,
  })

  const { data: deliveryRisk, isLoading: drLoading } = useQuery({
    queryKey: ['dashboard', 'delivery-risk'],
    queryFn: dashboardApi.getDeliveryRisk,
    refetchInterval: 60000,
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Management Dashboard"
        description="Real-time overview of manufacturing operations"
        breadcrumbs={[{ label: 'Dashboard' }]}
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        {isLoading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-32" />)
        ) : (
          <>
            <KPICard title="Active Work Orders" value={data?.activeWorkOrders ?? 0} icon={Factory} color="blue" />
            <KPICard
              title="Machines Running"
              value={data?.machineStatus?.running ?? 0}
              icon={Cpu}
              color="green"
              description={`${data?.machineStatus?.idle ?? 0} idle, ${data?.machineStatus?.breakdown ?? 0} breakdown`}
            />
            <KPICard title="Dispatched Today" value={data?.dispatchedToday ?? 0} unit="pcs" icon={Send} color="green" />
            <KPICard title="At-Risk Orders" value={data?.atRiskWorkOrders ?? 0} unit="orders" icon={AlertTriangle} color="red" />
            {/* Money KPI is only sent to cost roles (ADMIN / MANAGER / FINANCE) */}
            {data?.pendingInvoicesAmount !== undefined && (
              <KPICard title="Pending Invoices" value={formatCurrency(data.pendingInvoicesAmount)} icon={DollarSign} color="yellow" />
            )}
            <KPICard
              title="Breakdowns Today"
              value={data?.breakdownsToday ?? 0}
              icon={Wrench}
              color={data?.breakdownsToday > 0 ? 'red' : 'green'}
            />
          </>
        )}
      </div>

      {/* Shop overhead: what running the shop costs (Finance → Shop costs) */}
      {overhead && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-4 w-4" />Shop overhead</CardTitle>
            <Link to="/finance/shop-costs" className="flex items-center text-xs text-primary hover:underline">
              {overhead.monthly > 0 ? 'Manage costs' : 'Add shop costs'}<ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {overhead.monthly > 0 ? (
              <div className="grid grid-cols-2 gap-3 text-center md:grid-cols-5">
                {[
                  ['Per month', formatCurrency(overhead.monthly)],
                  ['Per day', formatCurrency(overhead.perDay)],
                  ['Per hour', formatCurrency(overhead.perHour)],
                  ['Per minute', `₹${overhead.perMinute.toFixed(2)}`],
                  ['Per machine hour', overhead.perMachineHour !== null ? formatCurrency(overhead.perMachineHour) : '—'],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md bg-muted/40 p-2">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="text-lg font-bold">{value}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No shop costs entered yet — add salaries, rent and other costs to see what the shop costs per day and hour.</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Machine OEE Summary */}
      {data?.machineOEE && (
        <div className="grid grid-cols-3 gap-4">
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">OEE Availability</p>
              <p className="text-2xl font-bold text-blue-600">{data.machineOEE.availability?.toFixed(1)}%</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">OEE Quality</p>
              <p className="text-2xl font-bold text-green-600">{data.machineOEE.quality?.toFixed(1)}%</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">OEE Performance</p>
              <p className="text-2xl font-bold text-yellow-600">{data.machineOEE.performance?.toFixed(1)}%</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Machine Status Grid */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Cpu className="h-5 w-5" />
            Live Machine Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sfLoading ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {(shopFloor || []).map((item: any) => {
                const m = item.machine
                const status = m?.status || 'IDLE'
                return (
                  <div
                    key={m?.id}
                    className={cn(
                      'rounded-lg border p-3',
                      status === 'RUNNING' && 'border-green-200 bg-green-50',
                      status === 'BREAKDOWN' && 'border-red-200 bg-red-50',
                      status === 'IDLE' && 'border-yellow-200 bg-yellow-50',
                      status === 'MAINTENANCE' && 'border-orange-200 bg-orange-50',
                    )}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-sm">{m?.code}</span>
                      <span className={cn('h-2.5 w-2.5 rounded-full', MACHINE_STATUS_COLORS[status] || 'bg-gray-400')} />
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{m?.name}</p>
                    {item.operator && (
                      <p className="mt-1 text-xs font-medium truncate">{item.operator.name}</p>
                    )}
                    {item.currentJob && (
                      <p className="mt-0.5 text-xs text-muted-foreground truncate">
                        JC: {item.currentJob.jcNo}
                      </p>
                    )}
                    <StatusBadge status={status} className="mt-1 text-[10px]" />
                  </div>
                )
              })}
              {!sfLoading && (!shopFloor || shopFloor.length === 0) && (
                <p className="col-span-4 py-8 text-center text-sm text-muted-foreground">No machines found</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delivery Risk Orders */}
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-500" />
              Orders at Delivery Risk
            </CardTitle>
          </CardHeader>
          <CardContent>
            {drLoading ? (
              <Skeleton className="h-40" />
            ) : (
              <div className="space-y-2">
                {(!deliveryRisk || deliveryRisk.length === 0) ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">No orders at risk</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium">WO#</th>
                        <th className="pb-2 text-left font-medium">Item</th>
                        <th className="pb-2 text-left font-medium">Due Date</th>
                        <th className="pb-2 text-right font-medium">Days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deliveryRisk.slice(0, 8).map((order: any) => (
                        <tr key={order.id} className="border-b last:border-0">
                          <td className="py-2 font-mono text-xs">{order.woNo}</td>
                          <td className="py-2 truncate max-w-[120px]">{order.itemName || '—'}</td>
                          <td className={cn('py-2', order.isOverdue ? 'text-red-600' : 'text-yellow-600')}>
                            {formatDate(order.dueDate)}
                          </td>
                          <td className="py-2 text-right font-medium">{order.daysUntilDue}d</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
