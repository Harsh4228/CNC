import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, Edit, MoreHorizontal, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { editUrl } from '@/components/shared/DetailPage'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Routing } from '@/types'

export default function Routings() {
  const tableQuery = useTableQuery('pages-master-routings')


  const navigate = useNavigate()
  const { canEdit } = usePermissions()

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['routings', ...tableQuery.queryKey],
    queryFn: () => masterApi.getRoutings({ ...tableQuery.params }),
  })

  const columns: ColumnDef<Routing>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.item?.code || ''}</p>
        </div>
      ), accessorFn: (record) => [record?.item?.name, record?.item?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'ops',
      header: 'Operations',
      cell: ({ row }) => {
        const count = row.original.operationCount ?? row.original.operations?.length ?? 0
        return count > 0
          ? <span className="text-xs bg-slate-100 rounded-full px-2 py-0.5">{count} ops</span>
          : <span className="text-xs text-amber-600">No operations</span>
      }, accessorFn: (record) => [record?.operationCount, record?.operations?.length].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.needsReview && <Badge variant="outline" className="border-amber-300 text-xs text-amber-700">Drawing changed — review</Badge>}
        </div>
      ), meta: { filterType: 'select' }},
    {
      id: 'approved',
      header: 'Approved',
      cell: ({ row }) => row.original.approvedAt ? (
        <span className="text-xs text-muted-foreground">{formatDate(row.original.approvedAt)}</span>
      ) : <span className="text-xs text-muted-foreground">-</span>, accessorFn: (record) => record?.approvedAt},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" onClick={(e) => e.stopPropagation()}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          {/* Portal events still bubble through the React tree — keep them off the row's onRowClick */}
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => navigate(`/master/routings/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            {/* Old routings are read-only: they open in view mode */}
            {canEdit('master/routings') && row.original.isActive !== false && (
              <DropdownMenuItem onClick={() => navigate(editUrl(`/master/routings/${row.original.id}`))}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Routings"
        description="One routing per item — the operation sequence used for quoting and production"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings' }]}
        actions={canEdit('master/routings') && <Button onClick={() => navigate('/master/routings/new')}><Plus className="mr-2 h-4 w-4" />New Routing</Button>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Routing>(params => masterApi.getRoutings({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by item code or name…"
        emptyMessage="None found. Clear the search or filters, or press New Routing at the top to add one."
        onRowClick={(row) => navigate(`/master/routings/${row.id}`)}
      />
    </div>
  )
}
