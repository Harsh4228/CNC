import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { dashboardApi, masterApi } from '@/lib/api'
import { Activity, Clock, Target, TrendingUp } from 'lucide-react'
import { formatDate } from '@/lib/utils'

interface OEERow {
  date: string
  plannedHours: number
  runningHours: number
  idleHours: number
  breakdownHours: number
  availability: number
  performance: number
  quality: number
  oee: number
  goodPieces: number
  rejectPieces: number
  /** Run time reported by the machine itself (machine connection) */
  measured?: boolean
  spindleHours?: number | null
}

function OEEGauge({ value, label, color }: { value: number; label: string; color: string }) {
  const clampedValue = Math.min(100, Math.max(0, value))
  const circumference = 2 * Math.PI * 45
  const strokeDashoffset = circumference - (clampedValue / 100) * circumference

  return (
    <div className="flex flex-col items-center gap-2">
      <svg width="120" height="120" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="45" fill="none" stroke="#e5e7eb" strokeWidth="10" />
        <circle
          cx="60" cy="60" r="45" fill="none"
          stroke={color} strokeWidth="10"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          transform="rotate(-90 60 60)"
          style={{ transition: 'stroke-dashoffset 0.5s ease' }}
        />
        <text x="60" y="58" textAnchor="middle" className="fill-gray-900" fontSize="20" fontWeight="bold">
          {clampedValue.toFixed(0)}%
        </text>
        <text x="60" y="74" textAnchor="middle" className="fill-gray-500" fontSize="10">
          {label}
        </text>
      </svg>
    </div>
  )
}

export default function OEEReport() {
  const [machineId, setMachineId] = useState('ALL')
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return d.toISOString().split('T')[0]
  })
  const [dateTo, setDateTo] = useState(new Date().toISOString().split('T')[0])

  const { data: machines } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ limit: 100 }),
  })

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['oee-report', machineId, dateFrom, dateTo],
    queryFn: () => dashboardApi.getOEE(machineId !== 'ALL' ? machineId : undefined, { dateFrom, dateTo }),
  })

  const summary = data?.summary || {}
  const trend = data?.trend || []
  const tableData: OEERow[] = data?.tableData || []

  const n = (v: number | undefined) => (v ?? 0)

  const columns: ColumnDef<OEERow>[] = [
    { accessorKey: 'date', header: 'Date', cell: ({ row }) => formatDate(row.original.date) },
    { accessorKey: 'plannedHours', header: 'Planned Hrs', cell: ({ row }) => n(row.original.plannedHours).toFixed(1) , meta: { filterType: 'number' }},
    {
      accessorKey: 'runningHours', header: 'Running Hrs', meta: { filterType: 'number' },
      // "measured": the machine reported its own spindle / running time; otherwise planned − logged downtime
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {n(row.original.runningHours).toFixed(1)}
          {row.original.measured && <Badge variant="outline" className="ml-1.5 text-2xs" title="Spindle / running time reported by the machine">measured</Badge>}
        </span>
      ),
    },
    {
      accessorKey: 'availability',
      header: 'Availability',
      cell: ({ row }) => (
        <Badge variant={n(row.original.availability) >= 80 ? 'default' : 'destructive'}>
          {n(row.original.availability).toFixed(1)}%
        </Badge>
      ),
    },
    {
      accessorKey: 'performance',
      header: 'Performance',
      cell: ({ row }) => (
        <Badge variant={n(row.original.performance) >= 80 ? 'default' : 'destructive'}>
          {n(row.original.performance).toFixed(1)}%
        </Badge>
      ),
    },
    {
      accessorKey: 'quality',
      header: 'Quality',
      cell: ({ row }) => (
        <Badge variant={n(row.original.quality) >= 95 ? 'default' : 'destructive'}>
          {n(row.original.quality).toFixed(1)}%
        </Badge>
      ),
    },
    {
      accessorKey: 'oee',
      header: 'OEE',
      cell: ({ row }) => {
        const oee = n(row.original.oee)
        return (
          <span className={`font-bold text-lg ${oee >= 65 ? 'text-green-600' : oee >= 50 ? 'text-yellow-600' : 'text-red-600'}`}>
            {oee.toFixed(1)}%
          </span>
        )
      },
    },
    {
      id: 'quality_detail',
      header: 'Good / Reject',
      cell: ({ row }) => (
        <span className="text-sm">
          <span className="text-green-600">{row.original.goodPieces ?? 0}</span>
          {' / '}
          <span className="text-red-600">{row.original.rejectPieces ?? 0}</span>
        </span>
      ), accessorFn: (record) => [record?.goodPieces, record?.rejectPieces].filter(value => value !== null && value !== undefined).join(' ')},
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="OEE Report"
        description="Overall Equipment Effectiveness — Availability × Performance × Quality"
      />
      {(summary.measuredDays ?? 0) > 0 && (
        <p className="text-sm text-muted-foreground">
          On {summary.measuredDays} machine-day{summary.measuredDays === 1 ? '' : 's'} the running time is <b>measured</b>: it is the spindle-on time the
          machine reported itself, so idle time nobody logged lowers availability. On the other days it is planned time minus logged downtime.
        </p>
      )}

      <div className="flex gap-3 flex-wrap">
        <Select value={machineId} onValueChange={setMachineId}>
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Select machine" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Machines</SelectItem>
            {(machines?.items || []).map((m: any) => (
              <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-36" />
          <span className="text-muted-foreground">to</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-36" />
        </div>
      </div>

      {/* OEE Gauges */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-around flex-wrap gap-8">
            <OEEGauge value={summary.oee || 0} label="OEE" color="#2563eb" />
            <div className="text-center">
              <div className="text-5xl font-bold text-blue-600">{(summary.oee || 0).toFixed(1)}%</div>
              <div className="text-sm text-muted-foreground mt-1">Overall OEE</div>
              <div className="text-xs text-muted-foreground">World class: &gt;85%</div>
            </div>
            <OEEGauge value={summary.availability || 0} label="Availability" color="#16a34a" />
            <OEEGauge value={summary.performance || 0} label="Performance" color="#d97706" />
            <OEEGauge value={summary.quality || 0} label="Quality" color="#9333ea" />
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KPICard title="Avg Running Hours/Day" value={`${(summary.avgRunningHours || 0).toFixed(1)}h`} icon={Clock} color="blue" />
        <KPICard title="Total Downtime Hours" value={`${(summary.totalDowntime || 0).toFixed(1)}h`} icon={Activity} color="red" />
        <KPICard title="Total Good Pieces" value={summary.totalGoodPieces || 0} icon={Target} color="green" />
        <KPICard title="Rejection Rate" value={`${(summary.rejectionRate || 0).toFixed(2)}%`} icon={TrendingUp} color="yellow" />
      </div>

      {/* OEE Trend Chart */}
      <Card>
        <CardHeader>
          <CardTitle>OEE Trend</CardTitle>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={trend}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tickFormatter={(v) => new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} />
              <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
              <Tooltip formatter={(v: number) => `${v.toFixed(1)}%`} />
              <Legend />
              <Line type="monotone" dataKey="oee" stroke="#2563eb" strokeWidth={2} name="OEE" dot={false} />
              <Line type="monotone" dataKey="availability" stroke="#16a34a" strokeWidth={1.5} strokeDasharray="4 4" name="Availability" dot={false} />
              <Line type="monotone" dataKey="performance" stroke="#d97706" strokeWidth={1.5} strokeDasharray="4 4" name="Performance" dot={false} />
              <Line type="monotone" dataKey="quality" stroke="#9333ea" strokeWidth={1.5} strokeDasharray="4 4" name="Quality" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Daily OEE Breakdown</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-reports-oeereport" columns={columns} data={tableData} isLoading={isLoading} />
        </CardContent>
      </Card>
    </div>
  )
}
