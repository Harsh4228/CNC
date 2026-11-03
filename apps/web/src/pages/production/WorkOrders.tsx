import { useTableQuery } from '@/hooks/useTableQuery'
﻿import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Play, AlertTriangle, MoreHorizontal, Factory, Clipboard, Clock } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate, cn } from '@/lib/utils'
import type { WoStatus } from '@/types/production'
import { PriorityBadge, QtyBar, WoStatusBadge, errMsg, toNum, useRefreshProduction } from '@/components/production/board/boardUi'

interface WORow {
  id: string
  woNo: string
  qty: string
  qtyCompleted: string
  qtyRejected: string
  dueDate: string | null
  priority: string
  status: WoStatus
  item?: { name: string; code: string } | null
  progressPct?: number
  isOverdue?: boolean
  customer?: { name: string } | null
  salesOrder?: { soNo: string } | null
}

type Chip = WoStatus | 'ALL'
const CHIPS: { value: Chip; label: string }[] = [
  { value: 'PLANNED', label: 'Planned' },
  { value: 'RELEASED', label: 'Released' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'ALL', label: 'All' },
]

export default function WorkOrders() {
  const tableQuery = useTableQuery('pages-production-work-orders')


  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const { can } = usePermissions()
  const canEdit = can('production.edit')
  const [status, setStatus] = useState<Chip>('ALL')
  const [releasing, setReleasing] = useState<WORow | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['work-orders', status, ...tableQuery.queryKey],
    queryFn: () => productionApi.getWorkOrders({ status: status === 'ALL' ? undefined : status, ...tableQuery.params }),
    refetchInterval: 30_000,
  })

  const releaseMutation = useMutation({
    mutationFn: (id: string) => productionApi.releaseWorkOrder(id),
    onSuccess: (r) => {
      refresh()
      toast({ title: `${r?.workOrder?.woNo ?? 'Work order'} released`, description: `${r?.tasks?.length ?? 0} tasks created (one per operation, all ${r?.lot?.qty ?? ''} pcs in lot ${r?.lot?.lotNo ?? ''}).` })
      setReleasing(null)
    },
    onError: (e) => toast({ title: 'Could not release the work order', description: errMsg(e), variant: 'destructive' }),
  })

  const allWOs: WORow[] = data?.items || []
  // KPI counts cover every matching WO and are computed by the API
  const openWOs: number = data?.summary?.open ?? 0
  const inProgressWOs: number = data?.summary?.inProgress ?? 0
  const dueThisWeek: number = data?.summary?.dueThisWeek ?? 0
  const overdueWOs: number = data?.summary?.overdue ?? 0

  const columns: ColumnDef<WORow>[] = [
    { accessorKey: 'woNo', header: 'WO', cell: ({ row }) => (
      <div>
        <span className="font-mono font-semibold">{row.original.woNo}</span>
        {row.original.salesOrder?.soNo && <div className="text-xs text-muted-foreground">{row.original.salesOrder.soNo}</div>}
      </div>
    ) },
    { id: 'item', header: 'Item', cell: ({ row }) => (
      <div className="max-w-[240px]">
        <div className="truncate text-sm font-medium">{row.original.item?.name || '—'}</div>
        <div className="text-xs text-muted-foreground">{row.original.item?.code}</div>
      </div>
    ) , accessorFn: (record) => [record?.item?.name, record?.item?.code].filter(value => value !== null && value !== undefined).join(' ')},
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || <span className="text-muted-foreground">Stock</span> , accessorFn: (record) => record?.customer?.name},
    { id: 'qty', header: () => <div className="text-right">Qty</div>, cell: ({ row }) => <div className="text-right font-semibold tabular-nums">{toNum(row.original.qty)}</div> , accessorFn: (record) => record?.qty},
    { id: 'ok', header: () => <div className="text-right">OK</div>, cell: ({ row }) => <div className="text-right tabular-nums text-green-700">{toNum(row.original.qtyCompleted)}</div> , accessorFn: (record) => record?.qtyCompleted},
    { id: 'rej', header: () => <div className="text-right">Rejected</div>, cell: ({ row }) => {
      const n = toNum(row.original.qtyRejected)
      return <div className={cn('text-right tabular-nums', n ? 'font-semibold text-red-600' : 'text-muted-foreground')}>{n}</div>
    } , accessorFn: (record) => record?.qtyRejected},
    {
      id: 'progress', header: 'Progress',
      cell: ({ row }) => {
        const wo = row.original
        const qty = toNum(wo.qty)
        const pct = wo.progressPct ?? 0
        return (
          <div className="min-w-[130px]">
            <div className="mb-1 text-xs">{pct}%</div>
            <QtyBar ok={toNum(wo.qtyCompleted)} rejected={toNum(wo.qtyRejected)} total={qty} />
          </div>
        )
      },
    },
    {
      accessorKey: 'dueDate', header: 'Due',
      cell: ({ row }) => {
        const overdue = !!row.original.isOverdue
        return (
          <span className={cn('whitespace-nowrap font-medium', overdue && 'text-red-600')}>
            {row.original.dueDate ? formatDate(row.original.dueDate) : '—'}
            {overdue && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      }, meta: { filterType: 'date' }},
    { accessorKey: 'priority', header: 'Priority', cell: ({ row }) => <PriorityBadge priority={row.original.priority} /> , meta: { filterType: 'select' }},
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <WoStatusBadge status={row.original.status} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <div onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => navigate(`/production/work-orders/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />Open board</DropdownMenuItem>
              {canEdit && row.original.status === 'PLANNED' && (
                <DropdownMenuItem onClick={() => setReleasing(row.original)}><Play className="mr-2 h-4 w-4" />Release…</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Work Orders"
        description="Plan and follow production: open a work order to see its operations, tasks and pieces"
        breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders' }]}
        actions={canEdit ? <Button onClick={() => navigate('/production/work-orders/new')}><Plus className="mr-2 h-4 w-4" />New WO</Button> : undefined}
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KPICard title="Total Open" value={openWOs} icon={Factory} color="blue" />
        <KPICard title="In Progress" value={inProgressWOs} icon={Clock} color="green" />
        <KPICard title="Due This Week" value={dueThisWeek} icon={Clipboard} color="yellow" />
        <KPICard title="Overdue" value={overdueWOs} icon={AlertTriangle} color="red" />
      </div>

      <div className="flex flex-wrap gap-2">
        {CHIPS.map((c) => (
          <button key={c.value} type="button" onClick={() => { setStatus(c.value); tableQuery.resetPage() }}
            className={cn('rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
              status === c.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
            {c.label}
          </button>
        ))}
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<WORow>(params => productionApi.getWorkOrders({ status: status === 'ALL' ? undefined : status, ...params }))}
        columns={columns}
        data={allWOs}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages ?? Math.ceil((data.total ?? 0) / (data.pageSize || 20)) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search WO no., item code or name…"
        emptyMessage={status === 'ALL' && !tableQuery.tableProps.serverQuery.search ? 'No work orders yet — click "New WO" to plan one.' : 'No work order matches.'}
        onRowClick={(row) => navigate(`/production/work-orders/${row.id}`)}
      />


      <ConfirmDialog
        open={!!releasing}
        onOpenChange={(o) => { if (!o) setReleasing(null) }}
        title={`Release ${releasing?.woNo ?? ''}?`}
        description={`This creates the operations from the item's routing, one lot with all ${toNum(releasing?.qty)} pieces (serial numbers) and one task per operation. The tasks then appear in the machine queues for planning.`}
        onConfirm={() => releasing && releaseMutation.mutate(releasing.id)}
        isLoading={releaseMutation.isPending}
        confirmLabel="Release"
        variant="default"
      />
    </div>
  )
}
