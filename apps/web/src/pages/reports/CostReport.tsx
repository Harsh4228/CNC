import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line } from 'recharts'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { financeApi, masterApi } from '@/lib/api'
import { TrendingUp, DollarSign, BarChart3, Percent } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'

interface CostRow {
  soNo: string
  customerName: string
  itemName: string
  revenue: number
  materialCost: number
  laborCost: number
  machineCost: number
  overheadCost: number
  totalCost: number
  profit: number
  marginPct: number
  quotedMarginPct: number
  variance: number
}

export default function CostReport() {
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setMonth(d.getMonth() - 3); return d.toISOString().split('T')[0]
  })
  const [dateTo, setDateTo] = useState(new Date().toISOString().split('T')[0])
  const [customerFilter, setCustomerFilter] = useState('ALL')

  const { data: customers } = useQuery({
    queryKey: ['customers-list'],
    queryFn: () => masterApi.getCustomers({ pageSize: 100 }),
  })

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['cost-report', dateFrom, dateTo, customerFilter],
    queryFn: () => financeApi.getCostReport({ dateFrom, dateTo, customerId: customerFilter !== 'ALL' ? customerFilter : undefined }),
  })

  const summary = data?.summary || {}
  const byOrder: CostRow[] = data?.byOrder || []
  const byCustomer = data?.byCustomer || []
  const monthlyTrend = data?.monthlyTrend || []

  const columns: ColumnDef<CostRow>[] = [
    { accessorKey: 'soNo', header: 'SO #', cell: ({ row }) => <span className="font-mono text-sm">{row.original.soNo}</span> },
    { accessorKey: 'customerName', header: 'Customer' },
    { accessorKey: 'itemName', header: 'Item' },
    { accessorKey: 'revenue', header: 'Revenue', cell: ({ row }) => <span className="font-medium">{formatCurrency(row.original.revenue)}</span> },
    { accessorKey: 'materialCost', header: 'Material', cell: ({ row }) => formatCurrency(row.original.materialCost) , meta: { filterType: 'number' }},
    { accessorKey: 'laborCost', header: 'Labor', cell: ({ row }) => formatCurrency(row.original.laborCost) , meta: { filterType: 'number' }},
    { accessorKey: 'machineCost', header: 'Machine', cell: ({ row }) => formatCurrency(row.original.machineCost) , meta: { filterType: 'number' }},
    {
      accessorKey: 'profit',
      header: 'Profit',
      cell: ({ row }) => (
        <span className={row.original.profit >= 0 ? 'text-green-600 font-medium' : 'text-red-600 font-medium'}>
          {formatCurrency(row.original.profit)}
        </span>
      ),
    },
    {
      accessorKey: 'marginPct',
      header: 'Margin %',
      cell: ({ row }) => {
        const mp = row.original.marginPct ?? 0
        const qm = row.original.quotedMarginPct ?? 0
        const va = row.original.variance ?? 0
        return (
          <div className="space-y-1">
            <Badge variant={mp >= 15 ? 'default' : mp >= 5 ? 'secondary' : 'destructive'}>
              {mp.toFixed(1)}% actual
            </Badge>
            <div className="text-xs text-muted-foreground">
              Quoted: {qm.toFixed(1)}%
              {' '}
              <span className={va >= 0 ? 'text-green-600' : 'text-red-600'}>
                ({va >= 0 ? '+' : ''}{va.toFixed(1)}%)
              </span>
            </div>
          </div>
        )
      }, meta: { filterType: 'number' }},
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cost Analysis Report"
        description="Quoted vs actual cost comparison, margin by customer and order"
      />

      <div className="flex gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-36" />
          <span className="text-muted-foreground">to</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-36" />
        </div>
        <Select value={customerFilter} onValueChange={setCustomerFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="All customers" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Customers</SelectItem>
            {(customers?.items || []).map((c: any) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KPICard title="Total Revenue" value={formatCurrency(summary.totalRevenue || 0)} icon={DollarSign} color="blue" />
        <KPICard title="Total Profit" value={formatCurrency(summary.totalProfit || 0)} icon={TrendingUp} color="green" />
        <KPICard title="Avg Margin" value={`${(summary.avgMargin || 0).toFixed(1)}%`} icon={Percent} color="yellow" />
        <KPICard title="Orders Analyzed" value={summary.orderCount || 0} icon={BarChart3} color="blue" />
      </div>

      <Tabs defaultValue="orders">
        <TabsList>
          <TabsTrigger value="orders">By Order</TabsTrigger>
          <TabsTrigger value="customer">By Customer</TabsTrigger>
          <TabsTrigger value="trend">Monthly Trend</TabsTrigger>
        </TabsList>

        <TabsContent value="orders">
          <Card>
            <CardHeader><CardTitle>Cost Breakdown per Sales Order</CardTitle></CardHeader>
            <CardContent>
              <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-reports-cost-report" columns={columns} data={byOrder} isLoading={isLoading} />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="customer">
          <Card>
            <CardHeader><CardTitle>Margin by Customer</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={320}>
                <BarChart data={byCustomer}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="customerName" />
                  <YAxis yAxisId="left" tickFormatter={(v) => formatCurrency(v)} />
                  <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `${v}%`} />
                  <Tooltip formatter={(v: number, name: string) => name.includes('%') ? `${v.toFixed(1)}%` : formatCurrency(v)} />
                  <Legend />
                  <Bar yAxisId="left" dataKey="revenue" fill="#3b82f6" name="Revenue" />
                  <Bar yAxisId="left" dataKey="profit" fill="#22c55e" name="Profit" />
                  <Bar yAxisId="right" dataKey="marginPct" fill="#f59e0b" name="Margin %" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="trend">
          <Card>
            <CardHeader><CardTitle>Monthly Cost vs Revenue Trend</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={monthlyTrend}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`} />
                  <Tooltip formatter={(v: number) => formatCurrency(v)} />
                  <Legend />
                  <Line type="monotone" dataKey="revenue" stroke="#3b82f6" strokeWidth={2} name="Revenue" />
                  <Line type="monotone" dataKey="totalCost" stroke="#ef4444" strokeWidth={2} name="Cost" />
                  <Line type="monotone" dataKey="profit" stroke="#22c55e" strokeWidth={2} name="Profit" />
                </LineChart>
              </ResponsiveContainer>
              <ResponsiveContainer width="100%" height={200} className="mt-4">
                <BarChart data={monthlyTrend}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis tickFormatter={(v) => `${v}%`} />
                  <Tooltip formatter={(v: number) => `${v.toFixed(1)}%`} />
                  <Bar dataKey="avgMargin" fill="#f59e0b" name="Avg Margin %" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
