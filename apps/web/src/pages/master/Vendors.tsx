import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, Phone, Mail, Star } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { editUrl } from '@/components/shared/DetailPage'
import type { Vendor } from '@/types'

const VENDOR_TYPE_LABELS: Record<string, string> = {
  MATERIAL: 'Material',
  SERVICE: 'Service',
  BOTH: 'Material & Service',
}

function StarRating({ value }: { value?: number | null }) {
  if (!value) return <span className="text-muted-foreground">-</span>
  return (
    <span className="flex items-center gap-0.5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${i < value ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`}
        />
      ))}
    </span>
  )
}

export default function Vendors() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['vendors', page, search],
    queryFn: () => masterApi.getVendors({ page, limit: 20, search }),
  })

  const toggleMutation = useMutation({
    mutationFn: (v: Vendor) => masterApi.updateVendor(v.id, { isActive: !v.isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<Vendor>[] = [
    {
      accessorKey: 'code',
      header: 'Code',
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span>,
    },
    { accessorKey: 'name', header: 'Vendor Name' },
    {
      accessorKey: 'vendorType',
      header: 'Type',
      cell: ({ getValue }) => {
        const t = getValue() as string
        return (
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
            t === 'MATERIAL' ? 'bg-blue-100 text-blue-700' :
            t === 'SERVICE' ? 'bg-purple-100 text-purple-700' :
            'bg-teal-100 text-teal-700'
          }`}>
            {VENDOR_TYPE_LABELS[t] ?? t}
          </span>
        )
      },
    },
    {
      accessorKey: 'contactPerson',
      header: 'Contact',
      cell: ({ getValue }) => getValue() as string || '-',
    },
    {
      accessorKey: 'phone',
      header: 'Phone',
      cell: ({ getValue }) => {
        const ph = getValue() as string
        if (!ph) return <span className="text-muted-foreground">-</span>
        return (
          <a
            href={`tel:${ph}`}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 text-primary hover:underline"
          >
            <Phone className="h-3.5 w-3.5" />{ph}
          </a>
        )
      },
    },
    {
      accessorKey: 'email',
      header: 'Email',
      cell: ({ getValue }) => {
        const em = getValue() as string
        if (!em) return <span className="text-muted-foreground">-</span>
        return (
          <a
            href={`mailto:${em}`}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 text-primary hover:underline"
          >
            <Mail className="h-3.5 w-3.5" />{em}
          </a>
        )
      },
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
      },
    },
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'CLOSED'} />,
    },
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
        description="Manage vendor master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors' }]}
        actions={<Button onClick={() => navigate('/master/vendors/new')}><Plus className="mr-2 h-4 w-4" />New Vendor</Button>}
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search vendors..."
        onRowClick={(row) => navigate(`/master/vendors/${row.id}`)}
      />
    </div>
  )
}
