import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { ItemPhotoCell } from '@/components/master/ItemPhotos'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Button } from '@/components/ui/button'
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
    { accessorKey: 'customerPartNo', header: 'Customer part code', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'name', header: 'Item name', size: 320, cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span> },
    { accessorKey: 'drawingNo', header: 'Drawing no.', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'drawingRev', header: 'Rev', enableSorting: false, cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '-'}</span> },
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
