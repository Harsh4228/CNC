import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, Phone, Mail, Star } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Vendor } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  contactPerson: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').or(z.literal('')).optional(),
  address: z.string().optional(),
  gstNumber: z.string().optional(),
  vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH'], { required_error: 'Required' }),
  rating: z.coerce.number().min(1).max(5).optional(),
  leadTimeDays: z.coerce.number().min(0).optional(),
  paymentTerms: z.string().optional(),
})

type FormData = z.infer<typeof schema>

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
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Vendor | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['vendors', page, search],
    queryFn: () => masterApi.getVendors({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) =>
      editing ? masterApi.updateVendor(editing.id, d) : masterApi.createVendor(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendors'] })
      toast({ title: `Vendor ${editing ? 'updated' : 'created'} successfully` })
      setModalOpen(false)
      setEditing(null)
      reset()
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const toggleMutation = useMutation({
    mutationFn: (v: Vendor) => masterApi.updateVendor(v.id, { isActive: !v.isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vendors'] }),
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const openCreate = () => { setEditing(null); reset({}); setModalOpen(true) }
  const openEdit = (v: Vendor) => {
    setEditing(v)
    reset({
      code: v.code,
      name: v.name,
      contactPerson: v.contactPerson ?? '',
      phone: v.phone ?? '',
      email: v.email ?? '',
      address: v.address ?? '',
      gstNumber: v.gstNumber ?? '',
      vendorType: v.vendorType as FormData['vendorType'],
      rating: v.rating ?? undefined,
      leadTimeDays: v.leadTimeDays ?? undefined,
      paymentTerms: v.paymentTerms ?? '',
    })
    setModalOpen(true)
  }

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
            <DropdownMenuItem onClick={() => openEdit(row.original)}>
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

  const watchedType = watch('vendorType')

  return (
    <div>
      <PageHeader
        title="Vendors"
        description="Manage vendor master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors' }]}
        actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />New Vendor</Button>}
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

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? 'Edit Vendor' : 'New Vendor'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}>
            <Input {...register('code')} placeholder="VEND-001" />
          </FormField>
          <FormField label="Name" required error={errors.name?.message}>
            <Input {...register('name')} />
          </FormField>
          <FormField label="Vendor Type" required error={errors.vendorType?.message}>
            <Select value={watchedType} onValueChange={(v) => setValue('vendorType', v as FormData['vendorType'])}>
              <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                <SelectItem value="SERVICE">Service Provider</SelectItem>
                <SelectItem value="BOTH">Material & Service</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Contact Person" error={errors.contactPerson?.message}>
            <Input {...register('contactPerson')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input {...register('phone')} type="tel" />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input {...register('email')} type="email" />
          </FormField>
          <FormField label="GST Number" error={errors.gstNumber?.message}>
            <Input {...register('gstNumber')} placeholder="22AAAAA0000A1Z5" />
          </FormField>
          <FormField label="Payment Terms" error={errors.paymentTerms?.message}>
            <Input {...register('paymentTerms')} placeholder="Net 30" />
          </FormField>
          <FormField label="Lead Time (days)" error={errors.leadTimeDays?.message}>
            <Input {...register('leadTimeDays')} type="number" min={0} />
          </FormField>
          <FormField label="Rating (1â€“5)" error={errors.rating?.message}>
            <Input {...register('rating')} type="number" min={1} max={5} />
          </FormField>
          <FormField label="Address" error={errors.address?.message} className="col-span-2">
            <Input {...register('address')} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
