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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Machine, MachineType } from '@/types'

const MACHINE_TYPES: MachineType[] = ['VMC', 'VTL', 'LATHE', 'DRILLING', 'GRINDING', 'EDM', 'WELDING', 'INSPECTION', 'OTHER']

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  machineType: z.string().min(1, 'Required'),
  manufacturer: z.string().optional(),
  model: z.string().optional(),
  location: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Machines() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Machine | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['machines', page, search],
    queryFn: () => masterApi.getMachines({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateMachine(editing.id, d) : masterApi.createMachine(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['machines'] }); toast({ title: 'Machine saved' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  function openEdit(machine: Machine) {
    setEditing(machine)
    reset({
      code: machine.code,
      name: machine.name,
      machineType: machine.machineType,
      manufacturer: machine.manufacturer,
      model: machine.model,
      location: machine.location,
    })
    setModalOpen(true)
  }

  const columns: ColumnDef<Machine>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'machineType', header: 'Type' },
    { accessorKey: 'manufacturer', header: 'Manufacturer', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'location', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'currentStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/machines/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Machines"
        description="Manage machine master data and status"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines' }]}
        actions={<Button onClick={() => { setEditing(null); reset({}); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Machine</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search machines..."
        onRowClick={(row) => navigate(`/master/machines/${row.id}`)}
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Machine' : 'New Machine'} size="md"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="VMC-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Makino V56i" /></FormField>
          <FormField label="Machine Type" required error={errors.machineType?.message}>
            <Select value={watch('machineType')} onValueChange={(v) => setValue('machineType', v)}>
              <SelectTrigger><SelectValue placeholder="Select type..." /></SelectTrigger>
              <SelectContent>
                {MACHINE_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Manufacturer" error={errors.manufacturer?.message}><Input {...register('manufacturer')} placeholder="Makino" /></FormField>
          <FormField label="Model" error={errors.model?.message}><Input {...register('model')} placeholder="V56i" /></FormField>
          <FormField label="Location" error={errors.location?.message}><Input {...register('location')} placeholder="Bay A" /></FormField>
        </form>
      </Modal>
    </div>
  )
}
