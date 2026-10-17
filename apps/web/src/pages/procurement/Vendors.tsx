import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2, Star, Phone, Mail } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { masterApi } from '@/lib/api'

type VendorRow = {
  id: string
  code: string
  name: string
  vendorType: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  gstNumber: string | null
  paymentTerms: string | null
  leadTimeDays: number | null
  rating: number | null
  isActive: boolean
  createdAt: string
}

function StarRating({ rating }: { rating: number | null }) {
  if (!rating) return <span className="text-xs text-muted-foreground">Not rated</span>
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(s => (
        <Star key={s} className={`h-3 w-3 ${s <= rating ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/30'}`} />
      ))}
    </div>
  )
}

export default function Vendors() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const { data, isLoading } = useQuery({
    queryKey: ['vendors', page, search],
    queryFn: () => masterApi.getVendors({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const columns: ColumnDef<VendorRow>[] = [
    {
      id: 'vendor',
      header: 'Vendor',
      cell: ({ row: { original: v } }) => (
        <div>
          <p className="font-medium">{v.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{v.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'vendorType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>,
    },
    {
      id: 'contact',
      header: 'Contact',
      cell: ({ row: { original: v } }) => (
        <div className="text-sm">
          {v.contactPerson && <p>{v.contactPerson}</p>}
          {v.phone && <p className="text-xs text-muted-foreground flex items-center gap-1"><Phone className="h-3 w-3" />{v.phone}</p>}
          {v.email && <p className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="h-3 w-3" />{v.email}</p>}
        </div>
      ),
    },
    {
      id: 'gst',
      header: 'GST Number',
      cell: ({ row: { original: v } }) => (
        <span className="font-mono text-xs">{v.gstNumber || '—'}</span>
      ),
    },
    {
      id: 'terms',
      header: 'Payment / Lead',
      cell: ({ row: { original: v } }) => (
        <div className="text-xs text-muted-foreground">
          <p>{v.paymentTerms || '—'}</p>
          {v.leadTimeDays && <p>{v.leadTimeDays} day lead time</p>}
        </div>
      ),
    },
    {
      id: 'rating',
      header: 'Rating',
      cell: ({ row }) => <StarRating rating={row.original.rating} />,
    },
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => navigate(`/procurement/vendors/${row.original.id}/edit`, { state: { row: row.original } })}>
          <Edit2 className="h-3.5 w-3.5" />
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Vendors"
        description="Manage your approved vendor list"
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Vendors' }]}
        actions={<Button onClick={() => navigate('/procurement/vendors/new')}><Plus className="mr-2 h-4 w-4" />New Vendor</Button>}
      />

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by name or code..."
      />
    </div>
  )
}
