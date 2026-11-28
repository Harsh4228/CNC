import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StarRating, PhoneLink, EmailLink, StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { editUrl } from '@/components/shared/DetailPage'
import type { Vendor } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'
import { apiMessage } from '@/lib/errors'


export default function Vendors() {
  const del = usePermanentDelete('vendors')
  const tableQuery = useTableQuery('pages-master-vendors')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['vendors', ...tableQuery.queryKey],
    queryFn: () => masterApi.getVendors({ ...tableQuery.params }),
  })

  const toggleMutation = useMutation({
    mutationFn: (v: Vendor) => masterApi.updateVendor(v.id, { isActive: !v.isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const columns: ColumnDef<Vendor>[] = [
    {
      accessorKey: 'code',
      header: 'Code',
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span>,
    },
    { accessorKey: 'name', header: 'Name' },
    {
      accessorKey: 'vendorType',
      header: 'Supplies',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
    {
      accessorKey: 'contactPerson',
      header: 'Contact',
      cell: ({ getValue }) => getValue() as string || '-',
    },
    {
      accessorKey: 'phone',
      header: 'Phone',
      cell: ({ getValue }) => <PhoneLink phone={getValue() as string} />,
    },
    {
      accessorKey: 'city',
      header: 'City',
      cell: ({ getValue }) => getValue() as string || '-',
    },
    {
      accessorKey: 'gstNumber',
      header: 'GST',
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string || '-'}</span>,
    },
    {
      accessorKey: 'email',
      header: 'Email',
      size: 240,
      cell: ({ getValue }) => <EmailLink email={getValue() as string} />,
    },
    {
      accessorKey: 'rating',
      header: 'Rating',
      cell: ({ getValue }) => <StarRating value={getValue() as number} />,
    },
    {
      accessorKey: 'leadTimeDays',
      header: 'Lead Time',
      cell: ({ getValue }) => {
        const v = getValue() as number
        return v != null ? `${v}d` : '-'
      }, meta: { filterType: 'number' }},
    {
      accessorKey: 'creditTermsDays',
      header: 'Credit Days',
      cell: ({ getValue }) => `${getValue() as number ?? 30}d`, meta: { filterType: 'number' }},
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'CLOSED'} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" onClick={(e) => e.stopPropagation()}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/vendors/${row.original.id}`)}>
              <Eye className="mr-2 h-4 w-4" />View Details
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(editUrl(`/master/vendors/${row.original.id}`))}>
              <Edit className="mr-2 h-4 w-4" />Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => toggleMutation.mutate(row.original)}
              className={row.original.isActive ? 'text-red-600' : 'text-green-600'}
            >
              {row.original.isActive ? 'Deactivate' : 'Activate'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Vendors"
        description="Every firm you buy from or sell to — one record each, picked on sales and on purchase screens"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors' }]}
        actions={<div className="flex flex-wrap gap-2"><MasterImportButton master="vendors" /><Button onClick={() => navigate('/master/vendors/new')}><Plus className="mr-2 h-4 w-4" />New Vendor</Button></div>}
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Vendor>(params => masterApi.getVendors({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by name or code..."
        onRowClick={(row) => navigate(`/master/vendors/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
