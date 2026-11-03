import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { dashboardApi, masterApi } from '@/lib/api'
import { Package, AlertTriangle, CheckCircle, Clock } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { differenceInDays, parseISO } from 'date-fns'

interface OrderProgressRow {
  woNo: string
  soNo: string
  itemCode: string
  itemName: string
  customerName: string
  qty: number
  completedQty: number
  dueDate: string
  currentOperation: string
  completionPct: number
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH'
  daysRemaining: number
}

function RiskBadge({ level }: { level: string }) {
  if (level === 'HIGH') return <Badge className="bg-red-600 text-white">HIGH RISK</Badge>
  if (level === 'MEDIUM') return <Badge className="bg-yellow-500 text-white">AT RISK</Badge>
  return <Badge className="bg-green-600 text-white">ON TRACK</Badge>
}

export default function OrderProgress() {
  const [customerFilter, setCustomerFilter] = useState('ALL')
  const [riskFilter, setRiskFilter] = useState('ALL')

  const { data: customers } = useQuery({
    queryKey: ['customers-list'],
    queryFn: () => masterApi.getCustomers({ limit: 100 }),
  })

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['order-progress', customerFilter, riskFilter],
    queryFn: () => dashboardApi.getOrderPipeline({
      customerId: customerFilter !== 'ALL' ? customerFilter : undefined,
      risk: riskFilter !== 'ALL' ? riskFilter : undefined,
    }),
  })

  const orders: OrderProgressRow[] = data?.orders || []
  const summary = data?.summary || {}

  const columns: ColumnDef<OrderProgressRow>[] = [
    {
      id: 'order',
      header: 'Work Order / SO',
      cell: ({ row }) => (
        <div>
          <div className="font-mono font-medium text-sm">{row.original.woNo}</div>
          <div className="text-xs text-muted-foreground">{row.original.soNo}</div>
        </div>
      ), accessorFn: (record) => [record?.woNo, record?.soNo].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-sm">{row.original.itemName}</div>
          <div className="text-xs text-muted-foreground">{row.original.itemCode}</div>
        </div>
      ), accessorFn: (record) => [record?.itemName, record?.itemCode].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'customerName', header: 'Customer' },
    {
      id: 'qty',
      header: 'Qty',
      cell: ({ row }) => (
        <span className="text-sm">
          <span className="text-green-600 font-medium">{row.original.completedQty}</span>
          <span className="text-muted-foreground">/{row.original.qty}</span>
        </span>
      ), accessorFn: (record) => record?.completedQty},
    {
      accessorKey: 'completionPct',
      header: 'Progress',
      cell: ({ row }) => (
        <div className="w-32 space-y-1">
          <Progress value={row.original.completionPct} className="h-2" />
          <div className="text-xs text-muted-foreground text-center">{(row.original.completionPct ?? 0).toFixed(0)}%</div>
        </div>
      ), meta: { filterType: 'number' }},
    { accessorKey: 'currentOperation', header: 'Current Operation', cell: ({ row }) => <span className="text-sm">{row.original.currentOperation || '—'}</span> },
    {
      accessorKey: 'dueDate',
      header: 'Due Date',
      cell: ({ row }) => {
        const days = row.original.daysRemaining
        const isOverdue = days < 0
        return (
          <div>
            <div className={`text-sm font-medium ${isOverdue ? 'text-red-600' : days <= 3 ? 'text-orange-600' : ''}`}>
              {formatDate(row.original.dueDate)}
            </div>
            <div className="text-xs text-muted-foreground">
              {isOverdue ? `${Math.abs(days)}d overdue` : `${days}d remaining`}
            </div>
          </div>
        )
      }, meta: { filterType: 'date' }},
    {
      accessorKey: 'riskLevel',
      header: 'Risk',
      cell: ({ row }) => <RiskBadge level={row.original.riskLevel} />,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Order Progress Report"
        description="Delivery risk assessment for all active work orders"
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KPICard title="Total Active WOs" value={summary.totalActive || 0} icon={Package} color="blue" />
        <KPICard title="On Track" value={summary.onTrack || 0} icon={CheckCircle} color="green" />
        <KPICard title="At Risk" value={summary.atRisk || 0} icon={Clock} color="yellow" />
        <KPICard title="High Risk / Late" value={summary.highRisk || 0} icon={AlertTriangle} color="red" />
      </div>

      <div className="flex gap-3 flex-wrap">
        <Select value={customerFilter} onValueChange={setCustomerFilter}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Filter by customer" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Customers</SelectItem>
            {(customers?.items || []).map((c: any) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={riskFilter} onValueChange={setRiskFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Risk level" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Levels</SelectItem>
            <SelectItem value="HIGH">High Risk</SelectItem>
            <SelectItem value="MEDIUM">At Risk</SelectItem>
            <SelectItem value="LOW">On Track</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-reports-order-progress"
        columns={columns}
        data={orders}
        isLoading={isLoading}
      />
    </div>
  )
}
