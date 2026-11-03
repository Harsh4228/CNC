import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { qualityApi, masterApi } from '@/lib/api'
import { AlertTriangle, CheckCircle, Wrench, TrendingDown } from 'lucide-react'
import { formatDate } from '@/lib/utils'

const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899']

interface QualityTrendRow {
  date: string
  goodQty: number
  rejectQty: number
  rejectionRate: number
  topReason: string
}

export default function QualityReport() {
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().split('T')[0]
  })
  const [dateTo, setDateTo] = useState(new Date().toISOString().split('T')[0])
  const [machineFilter, setMachineFilter] = useState('ALL')

  const { data: machines } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ limit: 100 }),
  })

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['quality-report', dateFrom, dateTo, machineFilter],
    queryFn: () => qualityApi.getQualityReport({ dateFrom, dateTo, machineId: machineFilter !== 'ALL' ? machineFilter : undefined }),
  })

  const summary = data?.summary || {}
  const byMachine = data?.byMachine || []
  const byOperator = data?.byOperator || []
  const byReason = data?.byReason || []
  const trend: QualityTrendRow[] = data?.trend || []

  const trendColumns: ColumnDef<QualityTrendRow>[] = [
    { accessorKey: 'date', header: 'Date', cell: ({ row }) => formatDate(row.original.date) },
    { accessorKey: 'goodQty', header: 'Good Qty', cell: ({ row }) => <span className="text-green-600 font-medium">{row.original.goodQty}</span> , meta: { filterType: 'number' }},
    { accessorKey: 'rejectQty', header: 'Reject Qty', cell: ({ row }) => <span className="text-red-600 font-medium">{row.original.rejectQty}</span> , meta: { filterType: 'number' }},
    {
      accessorKey: 'rejectionRate',
      header: 'Rejection Rate',
      cell: ({ row }) => {
        const r = row.original.rejectionRate ?? 0
        return (
          <span className={`font-bold ${r > 5 ? 'text-red-600' : r > 2 ? 'text-yellow-600' : 'text-green-600'}`}>
            {r.toFixed(2)}%
          </span>
        )
      }, meta: { filterType: 'number' }},
    { accessorKey: 'topReason', header: 'Top Reject Reason', cell: ({ row }) => <span className="text-sm">{row.original.topReason || '—'}</span> },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quality Report"
        description="Rejection trends by machine, operator, and reason"
      />

      <div className="flex gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-36" />
          <span className="text-muted-foreground">to</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-36" />
        </div>
        <Select value={machineFilter} onValueChange={setMachineFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="All machines" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Machines</SelectItem>
            {(machines?.items || []).map((m: any) => (
              <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KPICard title="Total Produced" value={summary.totalProduced || 0} icon={CheckCircle} color="blue" />
        <KPICard title="Total Rejected" value={summary.totalRejected || 0} icon={AlertTriangle} color="red" />
        <KPICard title="Rejection Rate" value={`${(summary.rejectionRate || 0).toFixed(2)}%`} icon={TrendingDown} color="yellow" />
        <KPICard title="Open NCRs" value={summary.openNCRs || 0} icon={Wrench} color="orange" />
      </div>

      <Tabs defaultValue="machine">
        <TabsList>
          <TabsTrigger value="machine">By Machine</TabsTrigger>
          <TabsTrigger value="operator">By Operator</TabsTrigger>
          <TabsTrigger value="reason">By Reason</TabsTrigger>
          <TabsTrigger value="trend">Trend</TabsTrigger>
        </TabsList>

        <TabsContent value="machine">
          <Card>
            <CardHeader><CardTitle>Rejection by Machine</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={byMachine}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="machineName" />
                  <YAxis yAxisId="left" orientation="left" />
                  <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `${v}%`} />
                  <Tooltip />
                  <Legend />
                  <Bar yAxisId="left" dataKey="rejectQty" fill="#ef4444" name="Reject Qty" />
                  <Bar yAxisId="right" dataKey="rejectionRate" fill="#f97316" name="Rejection Rate %" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="operator">
          <Card>
            <CardHeader><CardTitle>Rejection by Operator</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={byOperator} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" />
                  <YAxis type="category" dataKey="operatorName" width={120} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="rejectQty" fill="#ef4444" name="Reject Qty" />
                  <Bar dataKey="goodQty" fill="#22c55e" name="Good Qty" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="reason">
          <Card>
            <CardHeader><CardTitle>Rejection by Reason</CardTitle></CardHeader>
            <CardContent>
              <div className="flex gap-8 items-center justify-center flex-wrap">
                <ResponsiveContainer width={300} height={280}>
                  <PieChart>
                    <Pie data={byReason} dataKey="count" nameKey="reason" cx="50%" cy="50%" outerRadius={100} label={({ reason, percent }) => `${reason}: ${(percent * 100).toFixed(0)}%`} labelLine={false}>
                      {byReason.map((_: any, i: number) => (
                        <Cell key={i} fill={COLORS[i % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="space-y-2">
                  {byReason.map((r: any, i: number) => (
                    <div key={r.reason} className="flex items-center gap-2 text-sm">
                      <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                      <span>{r.reason}</span>
                      <span className="text-muted-foreground">({r.count} pcs)</span>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="trend">
          <Card>
            <CardHeader><CardTitle>Daily Rejection Trend</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={trend}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={(v) => new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="goodQty" fill="#22c55e" name="Good" stackId="a" />
                  <Bar dataKey="rejectQty" fill="#ef4444" name="Reject" stackId="a" />
                </BarChart>
              </ResponsiveContainer>
              <div className="mt-4">
                <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-reports-quality-report" columns={trendColumns} data={trend} isLoading={isLoading} />
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
