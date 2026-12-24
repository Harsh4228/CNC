import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Ban, CheckCircle2, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { PhoneLink, EmailLink, StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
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
    { accessorKey: 'name', header: 'Vendor name' },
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
      accessorKey: 'email',
      header: 'Email',
      size: 240,
      cell: ({ getValue }) => <EmailLink email={getValue() as string} />,
    },
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'CLOSED'} />, meta: { filterType: 'select' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="icon" disabled={toggleMutation.isPending}
          className={row.original.isActive ? 'h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive' : 'h-8 w-8 text-[hsl(var(--brand-green))] hover:bg-[hsl(var(--brand-green)/0.1)]'}
          aria-label={`${row.original.isActive ? 'Deactivate' : 'Activate'} ${row.original.name}`} title={row.original.isActive ? 'Deactivate' : 'Activate'}
          onClick={() => toggleMutation.mutate(row.original)}>
          {row.original.isActive ? <Ban className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
        </Button>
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

      <DataTable onEdit={(r) => navigate(editUrl(`/master/vendors/${r.id}`))} error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Vendor>(params => masterApi.getVendors({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by vendor name or code…"
        emptyMessage="None found. Clear the search or filters, or press New Vendor at the top to add one."
        onRowClick={(row) => navigate(`/master/vendors/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
