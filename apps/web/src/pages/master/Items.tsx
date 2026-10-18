import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { masterApi } from '@/lib/api'
import type { Item } from '@/types'

export default function Items() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['items', page, search],
    queryFn: () => masterApi.getItems({ page, limit: 20, search }),
  })

  const columns: ColumnDef<Item>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    {
      accessorKey: 'itemType', header: 'Type',
      cell: ({ getValue }) => (getValue() as string) === 'JOB_WORK'
        ? <Badge variant="info" className="whitespace-nowrap text-xs">Job work</Badge> : <Badge variant="outline" className="whitespace-nowrap text-xs">In-house</Badge>,
    },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'drawingNo', header: 'Drawing No', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'materialSpec', header: 'Material Spec', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'customerPartNo', header: 'Customer Part No', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      accessorKey: 'status', header: 'Status',
      // Only RELEASED items can be quoted / produced
      cell: ({ getValue }) => <StatusBadge status={(getValue() as string) === 'RELEASED' ? 'RELEASED' : 'DRAFT'} />,
    },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || '-' },
    { accessorKey: 'isActive', header: 'Active', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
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
        description="Manage parts and items master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Items' }]}
        actions={<Button onClick={() => navigate('/master/items/new')}><Plus className="mr-2 h-4 w-4" />New Item</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search items..."
        onRowClick={(row) => navigate(`/master/items/${row.id}`)}
      />
    </div>
  )
}
