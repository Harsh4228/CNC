import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line } from 'recharts'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hrApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { Users, TrendingUp, Clock, Award } from 'lucide-react'

function getDateRange(period: string): { fromDate: string; toDate: string } {
  const now = new Date()
  const toDate = now.toISOString().split('T')[0]
  let from = new Date()
  if (period === 'TODAY') { from = new Date(now.getFullYear(), now.getMonth(), now.getDate()) }
  else if (period === 'THIS_WEEK') { from.setDate(now.getDate() - now.getDay()) }
  else if (period === 'THIS_MONTH') { from = new Date(now.getFullYear(), now.getMonth(), 1) }
  else if (period === 'THIS_QUARTER') { from = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1) }
  return { fromDate: from.toISOString().split('T')[0], toDate }
}

export default function EmployeeProductivity() {
  const [period, setPeriod] = useState('THIS_MONTH')
  const [page, setPage] = useState(1)

  const { fromDate, toDate } = getDateRange(period)

  const { data, isLoading } = useQuery({
    queryKey: ['employee-productivity', period, page],
    queryFn: () => hrApi.getProductivity({ fromDate, toDate, page, pageSize: 50 }),
  })

  const records: any[] = data?.items ?? []

  // Compute KPIs from items
  const avgEfficiency = records.length > 0
    ? records.reduce((sum, r) => sum + Number(r.efficiencyPct || 0), 0) / records.length
    : 0
  const totalGoodQty = records.reduce((sum, r) => sum + Number(r.goodQty || 0), 0)
  const totalRejectQty = records.reduce((sum, r) => sum + Number(r.rejectQty || 0), 0)
  const totalActualMin = records.reduce((sum, r) => sum + Number(r.actualTimeMin || 0), 0)

  // Aggregate by employee for chart
  const byEmployee = Object.values(
    records.reduce((acc: any, r) => {
      const key = r.employeeId
      if (!acc[key]) acc[key] = { name: r.employeeName || r.employeeCode || r.employeeId.slice(0, 6), goodQty: 0, rejectQty: 0, count: 0, totalEff: 0 }
      acc[key].goodQty += Number(r.goodQty || 0)
      acc[key].rejectQty += Number(r.rejectQty || 0)
      acc[key].count += 1
      acc[key].totalEff += Number(r.efficiencyPct || 0)
      return acc
    }, {})
  ).sort((a: any, b: any) => b.goodQty - a.goodQty) as any[]

  // Trend by date
  const byDate = Object.values(
    records.reduce((acc: any, r) => {
      const date = r.workDate ? r.workDate.toString().split('T')[0] : 'unknown'
      if (!acc[date]) acc[date] = { date, goodQty: 0, rejectQty: 0, count: 0, totalEff: 0 }
      acc[date].goodQty += Number(r.goodQty || 0)
      acc[date].rejectQty += Number(r.rejectQty || 0)
      acc[date].count += 1
      acc[date].totalEff += Number(r.efficiencyPct || 0)
      return acc
    }, {})
  ).sort((a: any, b: any) => a.date.localeCompare(b.date)) as any[]

  const topPerformer = byEmployee.length > 0 ? byEmployee[0].name : '—'

  const columns: ColumnDef<any>[] = [
    {
      id: 'employee',
      header: 'Employee',
      cell: ({ row }) => row.original.employeeName ?? <span className="text-muted-foreground font-mono text-xs">{row.original.employeeId?.slice(0, 8)}</span>,
    },
    {
      id: 'department',
      header: 'Dept',
      cell: ({ row }) => row.original.department ?? <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'workDate',
      header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'goodQty',
      header: 'Good Qty',
      cell: ({ getValue }) => <span className="font-medium text-green-600">{Number(getValue() || 0).toFixed(0)}</span>,
    },
    {
      accessorKey: 'rejectQty',
      header: 'Reject Qty',
      cell: ({ getValue }) => <span className="text-red-600">{Number(getValue() || 0).toFixed(0)}</span>,
    },
    {
      accessorKey: 'efficiencyPct',
      header: 'Efficiency',
      cell: ({ getValue }) => {
        const v = Number(getValue() || 0)
        return (
          <div className="flex items-center gap-2">
            <div className="w-16 bg-gray-200 rounded-full h-1.5">
              <div className="bg-blue-600 h-1.5 rounded-full" style={{ width: `${Math.min(v, 100)}%` }} />
            </div>
            <span className="text-sm font-medium">{v.toFixed(1)}%</span>
          </div>
        )
      },
    },
    {
      accessorKey: 'actualTimeMin',
      header: 'Actual Time',
      cell: ({ getValue }) => {
        const m = Number(getValue() || 0)
        return m > 0 ? `${(m / 60).toFixed(1)}h` : '—'
      },
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Productivity"
        description="Track operator performance and efficiency"
        breadcrumbs={[{ label: 'HR' }, { label: 'Productivity' }]}
        actions={
          <Select value={period} onValueChange={(v) => { setPeriod(v); setPage(1) }}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="TODAY">Today</SelectItem>
              <SelectItem value="THIS_WEEK">This Week</SelectItem>
              <SelectItem value="THIS_MONTH">This Month</SelectItem>
              <SelectItem value="THIS_QUARTER">This Quarter</SelectItem>
            </SelectContent>
          </Select>
        }
      />

      <div className="grid grid-cols-4 gap-4">
        <KPICard title="Avg Efficiency" value={`${avgEfficiency.toFixed(1)}%`} icon={TrendingUp} color="blue" />
        <KPICard title="Operators" value={byEmployee.length} icon={Users} color="green" />
        <KPICard title="Total Hours" value={`${(totalActualMin / 60).toFixed(0)}h`} icon={Clock} color="yellow" />
        <KPICard title="Top Performer" value={topPerformer} icon={Award} color="green" />
      </div>

      {byEmployee.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Output by Operator (Top 10)</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={byEmployee.slice(0, 10)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" />
                  <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="goodQty" name="Good Pieces" fill="#10b981" />
                  <Bar dataKey="rejectQty" name="Reject Pieces" fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Daily Production Trend</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={byDate}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="goodQty" name="Good Pieces" stroke="#10b981" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="rejectQty" name="Reject Pieces" stroke="#ef4444" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader><CardTitle>Productivity Records</CardTitle></CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={records}
            isLoading={isLoading}
            pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
            onPageChange={setPage}
          />
        </CardContent>
      </Card>
    </div>
  )
}
