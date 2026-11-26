import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, UserX, UserCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge, PhoneLink, EmailLink } from '@/components/shared/StatusBadge'
import { editUrl } from '@/components/shared/DetailPage'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Customer } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

export default function Customers() {
  const del = usePermanentDelete('customers')
  const tableQuery = useTableQuery('pages-master-customers')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['customers', ...tableQuery.queryKey],
    queryFn: () => masterApi.getCustomers({ ...tableQuery.params }),
  })

  // New customers are created on /master/customers/new; editing happens in place on the detail page (Edit → ?mode=edit)
  const toggleActiveMutation = useMutation({
    mutationFn: (c: Customer) =>
      masterApi.updateCustomer(c.id, { isActive: !c.isActive }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      toast({ title: 'Customer status updated' })
    },
    onError: (err: any) => {
      toast({ title: 'Error', description: err?.response?.data?.message || 'Operation failed', variant: 'destructive' })
    },
  })

  const columns: ColumnDef<Customer>[] = [
    {
      accessorKey: 'code',
      header: 'Code',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    { accessorKey: 'name', header: 'Customer Name' },
    { accessorKey: 'contactPerson', header: 'Contact Person' },
    {
      accessorKey: 'phone',
      header: 'Phone',
      cell: ({ getValue }) => <PhoneLink phone={getValue() as string} />,
    },
    {
      accessorKey: 'email',
      header: 'Email',
      size: 240,
      cell: ({ getValue }) => <EmailLink email={getValue() as string} />,
    },
    { accessorKey: 'city', header: 'City' },
    {
      accessorKey: 'creditTermsDays',
      header: 'Credit Terms',
      cell: ({ getValue }) => <span>{getValue() as number} days</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/customers/${row.original.id}`)}>
              <Eye className="mr-2 h-4 w-4" /> View Details
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(editUrl(`/master/customers/${row.original.id}`))}>
              <Edit className="mr-2 h-4 w-4" /> Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className={row.original.isActive ? 'text-red-600 focus:text-red-600' : 'text-emerald-600 focus:text-emerald-600'}
              onClick={() => toggleActiveMutation.mutate(row.original)}
            >
              {row.original.isActive
                ? <><UserX className="mr-2 h-4 w-4" /> Deactivate</>
                : <><UserCheck className="mr-2 h-4 w-4" /> Activate</>}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  const pagination = data
    ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages }
    : undefined

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Manage customer master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Customers' }]}
        actions={
          <div className="flex flex-wrap gap-2"><MasterImportButton master="customers" />
          <Button onClick={() => navigate('/master/customers/new')}>
            <Plus className="mr-2 h-4 w-4" /> New Customer
          </Button></div>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Customer>(params => masterApi.getCustomers({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={pagination}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by name, code…"
        onRowClick={(row) => navigate(`/master/customers/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
