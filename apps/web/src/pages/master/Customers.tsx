import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, Phone, Mail, UserX, UserCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Customer } from '@/types'

const schema = z.object({
  code:            z.string().min(1, 'Code is required'),
  name:            z.string().min(1, 'Name is required'),
  contactPerson:   z.string().min(1, 'Contact person is required'),
  phone:           z.string().min(1, 'Phone is required'),
  email:           z.string().email('Enter a valid email').or(z.literal('')).optional(),
  address:         z.string().optional(),
  city:            z.string().optional(),
  state:           z.string().optional(),
  gstNumber:       z.string().optional(),
  creditTermsDays: z.coerce.number().min(0).default(30),
  notes:           z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Customers() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['customers', page, search],
    queryFn: () => masterApi.getCustomers({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const saveMutation = useMutation({
    mutationFn: (data: FormData) =>
      editing ? masterApi.updateCustomer(editing.id, data) : masterApi.createCustomer(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      toast({ title: `Customer ${editing ? 'updated' : 'created'} successfully` })
      setModalOpen(false)
      setEditing(null)
      reset()
    },
    onError: (err: any) => {
      toast({ title: 'Error', description: err?.response?.data?.message || 'Operation failed', variant: 'destructive' })
    },
  })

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

  const openCreate = () => {
    setEditing(null)
    reset({ creditTermsDays: 30 })
    setModalOpen(true)
  }

  const openEdit = (c: Customer) => {
    setEditing(c)
    reset({
      code:            c.code,
      name:            c.name,
      contactPerson:   c.contactPerson,
      phone:           c.phone,
      email:           c.email ?? '',
      address:         c.address ?? '',
      city:            c.city ?? '',
      state:           c.state ?? '',
      gstNumber:       c.gstNumber ?? '',
      creditTermsDays: c.creditTermsDays ?? 30,
      notes:           c.notes ?? '',
    })
    setModalOpen(true)
  }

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
      cell: ({ getValue }) => {
        const phone = getValue() as string
        if (!phone) return '-'
        return (
          <a href={`tel:${phone}`} className="text-primary hover:underline flex items-center gap-1" onClick={e => e.stopPropagation()}>
            <Phone className="h-3.5 w-3.5" />{phone}
          </a>
        )
      },
    },
    {
      accessorKey: 'email',
      header: 'Email',
      cell: ({ getValue }) => {
        const email = getValue() as string
        if (!email) return '-'
        return (
          <a href={`mailto:${email}`} className="text-primary hover:underline flex items-center gap-1" onClick={e => e.stopPropagation()}>
            <Mail className="h-3.5 w-3.5" />{email}
          </a>
        )
      },
    },
    { accessorKey: 'city', header: 'City' },
    {
      accessorKey: 'creditTermsDays',
      header: 'Credit Terms',
      cell: ({ getValue }) => <span>{getValue() as number} days</span>,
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
            <DropdownMenuItem onClick={() => openEdit(row.original)}>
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
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" /> New Customer
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={pagination}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by name, codeâ€¦"
        onRowClick={(row) => navigate(`/master/customers/${row.id}`)}
      />

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? 'Edit Customer' : 'New Customer'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => saveMutation.mutate(d))} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Savingâ€¦' : editing ? 'Update' : 'Create'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}>
            <Input {...register('code')} placeholder="CUST-001" />
          </FormField>
          <FormField label="Customer Name" required error={errors.name?.message}>
            <Input {...register('name')} placeholder="Acme Industries Pvt Ltd" />
          </FormField>
          <FormField label="Contact Person" required error={errors.contactPerson?.message}>
            <Input {...register('contactPerson')} placeholder="John Doe" />
          </FormField>
          <FormField label="Phone" required error={errors.phone?.message}>
            <Input {...register('phone')} placeholder="+91 98765 43210" type="tel" />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input {...register('email')} type="email" placeholder="contact@company.com" />
          </FormField>
          <FormField label="GST Number" error={errors.gstNumber?.message}>
            <Input {...register('gstNumber')} placeholder="29AAAAA0000A1Z5" />
          </FormField>
          <FormField label="City" error={errors.city?.message}>
            <Input {...register('city')} placeholder="Ahmedabad" />
          </FormField>
          <FormField label="State" error={errors.state?.message}>
            <Input {...register('state')} placeholder="Gujarat" />
          </FormField>
          <FormField label="Credit Terms (days)" error={errors.creditTermsDays?.message}>
            <Input {...register('creditTermsDays')} type="number" min={0} placeholder="30" />
          </FormField>
          <FormField label="Address" error={errors.address?.message} className="col-span-2">
            <Textarea {...register('address')} placeholder="Full address" rows={2} />
          </FormField>
          <FormField label="Notes" error={errors.notes?.message} className="col-span-2">
            <Textarea {...register('notes')} placeholder="Additional notes" rows={2} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
