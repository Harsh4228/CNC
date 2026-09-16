import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@/components/shared/PageHeader'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { financeApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { TrendingUp, IndianRupee, Clock, Receipt } from 'lucide-react'

export default function CostAnalysis() {
  const { data, isLoading } = useQuery({
    queryKey: ['revenue-summary'],
    queryFn: () => financeApi.getCostAnalysis({}),
    refetchInterval: 60000,
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Revenue Summary"
        description="Current month revenue and collection overview"
        breadcrumbs={[{ label: 'Finance' }, { label: 'Revenue Summary' }]}
      />

      <div className="grid grid-cols-4 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-32" />)
        ) : (
          <>
            <KPICard title="Monthly Revenue" value={formatCurrency(data?.monthlyRevenue ?? 0)} icon={IndianRupee} color="green" />
            <KPICard title="Collected" value={formatCurrency(data?.monthlyCollected ?? 0)} icon={Receipt} color="blue" />
            <KPICard title="Pending (Month)" value={formatCurrency(data?.monthlyPending ?? 0)} icon={Clock} color="yellow" />
            <KPICard title="Total Outstanding" value={formatCurrency(data?.totalOutstanding ?? 0)} icon={TrendingUp} color="red" />
          </>
        )}
      </div>

      {/* Period Info */}
      <Card>
        <CardHeader><CardTitle>Current Period</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <Skeleton className="h-24" /> : (
            <div className="grid grid-cols-3 gap-6 text-center">
              <div>
                <p className="text-sm text-muted-foreground">Period</p>
                <p className="font-medium mt-1">
                  {data?.period ? `${formatDate(data.period.from)} – ${formatDate(data.period.to)}` : '—'}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Invoices Issued</p>
                <p className="text-3xl font-bold text-blue-600 mt-1">{data?.invoiceCount ?? 0}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Collection Rate</p>
                <p className="text-3xl font-bold text-green-600 mt-1">
                  {data?.monthlyRevenue > 0
                    ? `${((data.monthlyCollected / data.monthlyRevenue) * 100).toFixed(1)}%`
                    : '—'}
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Revenue Breakdown */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Revenue vs Collection</CardTitle></CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-32" /> : (
              <div className="space-y-4">
                {[
                  { label: 'Total Billed', value: data?.monthlyRevenue ?? 0, color: 'bg-blue-500', pct: 100 },
                  {
                    label: 'Collected',
                    value: data?.monthlyCollected ?? 0,
                    color: 'bg-green-500',
                    pct: data?.monthlyRevenue > 0 ? (data.monthlyCollected / data.monthlyRevenue) * 100 : 0,
                  },
                  {
                    label: 'Pending',
                    value: data?.monthlyPending ?? 0,
                    color: 'bg-yellow-400',
                    pct: data?.monthlyRevenue > 0 ? (data.monthlyPending / data.monthlyRevenue) * 100 : 0,
                  },
                ].map((item) => (
                  <div key={item.label}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-muted-foreground">{item.label}</span>
                      <span className="font-medium">{formatCurrency(item.value)}</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2">
                      <div
                        className={`h-2 rounded-full ${item.color}`}
                        style={{ width: `${Math.min(item.pct, 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Outstanding Summary</CardTitle></CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-32" /> : (
              <div className="flex flex-col items-center justify-center py-6 space-y-2">
                <p className="text-5xl font-bold text-red-600">{formatCurrency(data?.totalOutstanding ?? 0)}</p>
                <p className="text-sm text-muted-foreground">total outstanding across all periods</p>
                <p className="text-xs text-muted-foreground mt-2">
                  Includes SENT, PARTIALLY_PAID, and OVERDUE invoices
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
