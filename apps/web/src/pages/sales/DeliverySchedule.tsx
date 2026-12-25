// Sales → Delivery schedule: every open order's schedule dates up to a day that are not fully dispatched — overdue,
// part-sent or still due — with the finished goods ready to send, so dispatch and planning see what to send first.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, CalendarClock, PackageCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { SCHEDULE_STATE } from '@/components/sales/DeliverySchedulePanel'
import { DateInput } from '@/components/ui/date-input'

interface Row {
  id: string; dueDate: string; qty: number; covered: number; short: number; state: 'SHORT' | 'OVERDUE' | 'DUE'
  soId: string; soNo: string; customerName: string; itemCode: string; itemName: string; unit: string | null; inStock: number
}
const ALL = 'ALL'
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export default function DeliverySchedule() {
  const [to, setTo] = useState(() => inDays(14))
  const [state, setState] = useState<string>(ALL)
  const { data, isLoading, error, refetch } = useQuery<{ rows: Row[] }>({
    queryKey: ['delivery-schedule', to, state],
    queryFn: () => salesApi.getDeliverySchedule({ to, state: state === ALL ? undefined : state }),
  })
  const rows = data?.rows ?? []
  const overdue = rows.filter(r => r.state === 'OVERDUE')
  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'dueDate', header: 'Due', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    { accessorKey: 'customerName', header: 'Customer' },
    { accessorKey: 'soNo', header: 'Order', cell: ({ row }) => <Link className="font-mono underline-offset-2 hover:underline" to={`/sales/orders/${row.original.soId}`}>{row.original.soNo}</Link> },
    { id: 'item', header: 'Item', accessorFn: r => `${r.itemCode} ${r.itemName}`, cell: ({ row }) => <span><span className="font-mono text-xs">{row.original.itemCode}</span> {row.original.itemName}</span> },
    { accessorKey: 'qty', header: 'Due qty', meta: { filterType: 'number' } },
    { accessorKey: 'covered', header: 'Sent', meta: { filterType: 'number' } },
    { accessorKey: 'short', header: 'Still to send', cell: ({ getValue }) => <b>{getValue() as number}</b>, meta: { filterType: 'number' } },
    {
      accessorKey: 'inStock', header: 'Ready in stock', meta: { filterType: 'number' },
      cell: ({ row }) => <span className={row.original.inStock >= row.original.short ? 'text-emerald-700' : 'text-amber-700'}>{row.original.inStock}</span>,
    },
    { accessorKey: 'state', header: 'State', cell: ({ getValue }) => <StatusBadge status={SCHEDULE_STATE[getValue() as Row['state']]} />, meta: { filterType: 'select' } },
  ]
  return (
    <div className="space-y-6">
      <PageHeader
        title="Delivery Schedule"
        description="What customers expect by date and is not sent yet — overdue first"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Delivery Schedule' }]}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="sched-to">Due up to</Label><DateInput id="sched-to" className="w-44" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="space-y-1">
          <Label>Show</Label>
          <Select value={state} onValueChange={setState}>
            <SelectTrigger className="w-44" aria-label="Which lines"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Everything open</SelectItem>
              <SelectItem value="OVERDUE">Overdue</SelectItem>
              <SelectItem value="SHORT">Part sent</SelectItem>
              <SelectItem value="DUE">Not started</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KPICard title="Overdue lines" value={overdue.length} icon={AlertTriangle} color="red" />
        <KPICard title="Pieces overdue" value={Math.round(overdue.reduce((s, r) => s + r.short, 0))} icon={CalendarClock} color="orange" />
        <KPICard title="Lines with stock ready" value={rows.filter(r => r.inStock >= r.short).length} icon={PackageCheck} color="green" />
      </div>
      <DataTable
        tableId="sales-delivery-schedule"
        columns={columns}
        data={rows}
        isLoading={isLoading}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        emptyMessage="Nothing due and unsent up to this date. Orders get a schedule on the order's Delivery schedule tab."
      />
    </div>
  )
}
