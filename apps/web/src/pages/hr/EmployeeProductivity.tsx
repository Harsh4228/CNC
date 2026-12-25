import { useTableQuery } from '@/hooks/useTableQuery'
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
import { toLocalDay } from '@/lib/dates'

function getDateRange(period: string): { fromDate: string; toDate: string } {
  const now = new Date()
  const toDate = toLocalDay(now)
  let from = new Date()
  if (period === 'TODAY') { from = new Date(now.getFullYear(), now.getMonth(), now.getDate()) }
  else if (period === 'THIS_WEEK') { from.setDate(now.getDate() - now.getDay()) }
  else if (period === 'THIS_MONTH') { from = new Date(now.getFullYear(), now.getMonth(), 1) }
  else if (period === 'THIS_QUARTER') { from = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1) }
  return { fromDate: toLocalDay(from), toDate }
}

export default function EmployeeProductivity() {
  const tableQuery = useTableQuery('pages-hr-employee-productivity')


  const [period, setPeriod] = useState('THIS_MONTH')

  const { fromDate, toDate } = getDateRange(period)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['employee-productivity', period, ...tableQuery.queryKey],
    queryFn: () => hrApi.getProductivity({ fromDate, toDate, ...tableQuery.params }),
  })

  const records: any[] = data?.items ?? []

  // KPIs and chart series are aggregated by the API over the whole period (not just this page)
  const summary = data?.summary
  const byEmployee: any[] = data?.byEmployee ?? []   // top 10 by good qty
  const byDate: any[] = data?.byDate ?? []

  const columns: ColumnDef<any>[] = [
    {
      id: 'employee',
      header: 'Employee',
      cell: ({ row }) => row.original.employeeName ?? <span className="text-muted-foreground font-mono text-xs">{row.original.employeeId?.slice(0, 8)}</span>, accessorFn: (record) => [record?.employeeName, record?.employeeId].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'department',
      header: 'Dept',
      cell: ({ row }) => row.original.department ?? <span className="text-muted-foreground">—</span>, accessorFn: (record) => record?.department},
    {
      accessorKey: 'workDate',
      header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    {
      accessorKey: 'goodQty',
      header: 'Good Qty',
      cell: ({ getValue }) => <span className="font-medium text-green-600">{Number(getValue() || 0).toFixed(0)}</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'rejectQty',
      header: 'Reject Qty',
      cell: ({ getValue }) => <span className="text-red-600">{Number(getValue() || 0).toFixed(0)}</span>, meta: { filterType: 'number' }},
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
      }, meta: { filterType: 'number' }},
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
          <Select value={period} onValueChange={(v) => { setPeriod(v); tableQuery.resetPage() }}>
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

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KPICard title="Avg Efficiency" value={summary?.operatorCount ? `${Number(summary?.avgEfficiency ?? 0).toFixed(1)}%` : '—'} icon={TrendingUp} color="blue" />
        <KPICard title="Operators" value={summary?.operatorCount ?? 0} icon={Users} color="green" />
        <KPICard title="Total Hours" value={`${Number(summary?.totalHours ?? 0).toFixed(0)}h`} icon={Clock} color="yellow" />
        <KPICard title="Top Performer" value={summary?.topPerformer ?? '—'} icon={Award} color="green" />
      </div>

      {byEmployee.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Output by Operator (Top 10)</CardTitle></CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={byEmployee} layout="vertical">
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
          <DataTable emptyMessage="No production logged in this period. Operators' job time on the tablet shows up here." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<any>(params => hrApi.getProductivity({ fromDate, toDate, ...params }))}
            columns={columns}
            data={records}
            isLoading={isLoading}
            pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
            {...tableQuery.tableProps}
          />
        </CardContent>
      </Card>
    </div>
  )
}
