import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Employee } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  department: z.string().min(1, 'Required'),
  designation: z.string().min(1, 'Required'),
  phone: z.string().min(1, 'Required'),
  email: z.string().email().or(z.literal('')).optional(),
  dateOfJoining: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Employees() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['employees', page, search],
    queryFn: () => masterApi.getEmployees({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) =>
      editing ? masterApi.updateEmployee(editing.id, d) : masterApi.createEmployee(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees'] })
      toast({ title: `Employee ${editing ? 'updated' : 'created'} successfully` })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  function openEdit(emp: Employee) {
    setEditing(emp)
    reset({
      code: emp.code,
      name: emp.name,
      department: emp.department,
      designation: emp.designation,
      phone: emp.phone,
      email: emp.email,
      dateOfJoining: emp.dateOfJoining,
    })
    setModalOpen(true)
  }

  const columns: ColumnDef<Employee>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'department', header: 'Department' },
    { accessorKey: 'designation', header: 'Designation' },
    { id: 'shift', header: 'Shift', cell: ({ row }) => row.original.shift?.name || '-' },
    { accessorKey: 'phone', header: 'Phone' },
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/employees/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Employees"
        description="Manage employee master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Employees' }]}
        actions={<Button onClick={() => { setEditing(null); reset({}); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Employee</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search employees..."
        onRowClick={(row) => navigate(`/master/employees/${row.id}`)}
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Employee' : 'New Employee'} size="md"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="EMP-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Department" required error={errors.department?.message}><Input {...register('department')} placeholder="Production" /></FormField>
          <FormField label="Designation" required error={errors.designation?.message}><Input {...register('designation')} placeholder="Operator" /></FormField>
          <FormField label="Phone" required error={errors.phone?.message}><Input {...register('phone')} /></FormField>
          <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" /></FormField>
          <FormField label="Date of Joining" error={errors.dateOfJoining?.message} className="col-span-2">
            <Input {...register('dateOfJoining')} type="date" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
