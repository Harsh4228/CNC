import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { ItemPhotoCell } from '@/components/master/ItemPhotos'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import type { Item } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

export default function Items() {
  const del = usePermanentDelete('items')
  const tableQuery = useTableQuery('pages-master-items')


  const navigate = useNavigate()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['items', ...tableQuery.queryKey],
    queryFn: () => masterApi.getItems({ ...tableQuery.params }),
  })

  const columns: ColumnDef<Item>[] = [
    {
      id: 'photo', header: '', enableSorting: false, enableColumnFilter: false,
      // Main photo; a click opens all the item's photos (to look at — they are changed on the item page)
      cell: ({ row }) => <ItemPhotoCell itemId={row.original.id} photoPath={row.original.photoPath} photoCount={row.original.photoCount} itemName={row.original.name} />,
    },
    { accessorKey: 'code', header: 'Part code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    {
      accessorKey: 'itemType', header: 'Type',
      cell: ({ getValue }) => (getValue() as string) === 'JOB_WORK'
        ? <Badge variant="info" className="whitespace-nowrap text-xs">Job work</Badge> : <Badge variant="outline" className="whitespace-nowrap text-xs">In-house</Badge>, meta: { filterType: 'select' }},
    // Wide enough for a part name on one or two lines
    { accessorKey: 'name', header: 'Name', size: 320, cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span> },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => (getValue() as string) || '-' , meta: { filterType: 'select' }},
    { accessorKey: 'drawingNo', header: 'Drawing No', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'drawingRev', header: 'Drg Rev', enableSorting: false, cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '-'}</span> },
    { accessorKey: 'materialSpec', header: 'Material Spec', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'customerPartNo', header: 'Customer part code', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      accessorKey: 'status', header: 'Status',
      // Only RELEASED items can be quoted / produced
      cell: ({ getValue }) => <StatusBadge status={(getValue() as string) === 'RELEASED' ? 'RELEASED' : 'DRAFT'} />, meta: { filterType: 'select' }},
    {
      id: 'readyToMake', header: 'Ready to make', enableSorting: false,
      cell: ({ row }) => row.original.readyToMake
        ? <Badge variant="success" title="Has a 3D model, a routing and an approved NC program" className="whitespace-nowrap">Ready to make</Badge>
        : <span className="text-muted-foreground" title="Needs a 3D model, a routing and an approved NC program">-</span> },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || '-' , accessorFn: (record) => record?.customer?.name},
    { accessorKey: 'isActive', header: 'Active', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Row actions" onClick={(e) => e.stopPropagation()}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => navigate(`/master/items/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(`/master/items/${row.original.id}?mode=edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Items"
        description="Every part you make or machine for a customer. Open one to see its drawing, routing and cost."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Items' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="items" /><Button onClick={() => navigate('/master/items/new')}><Plus className="mr-2 h-4 w-4" />New Item</Button></div>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Item>(params => masterApi.getItems({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by part code, name or drawing number…"
        emptyMessage="None found. Clear the search or filters, or press New Item at the top to add one."
        onRowClick={(row) => navigate(`/master/items/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
