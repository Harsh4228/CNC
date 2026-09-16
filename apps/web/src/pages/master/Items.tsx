import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Item } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  category: z.string().optional(),
  drawingNo: z.string().optional(),
  materialSpec: z.string().optional(),
  unit: z.string().default('PCS'),
  customerId: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Items() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Item | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['items', page, search],
    queryFn: () => masterApi.getItems({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateItem(editing.id, d) : masterApi.createItem(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['items'] }); toast({ title: 'Item saved' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  function openEdit(item: Item) {
    setEditing(item)
    reset({
      code: item.code,
      name: item.name,
      category: item.category,
      drawingNo: item.drawingNo,
      materialSpec: item.materialSpec,
      unit: item.unit,
      customerId: item.customerId,
    })
    setModalOpen(true)
  }

  const columns: ColumnDef<Item>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'drawingNo', header: 'Drawing No', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'materialSpec', header: 'Material Spec', cell: ({ getValue }) => (getValue() as string) || '-' },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || '-' },
    { accessorKey: 'isActive', header: 'Active', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/items/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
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
        actions={<Button onClick={() => { setEditing(null); reset({ unit: 'PCS' }); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Item</Button>}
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
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Item' : 'New Item'} size="md"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="ITEM-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Category" error={errors.category?.message}><Input {...register('category')} placeholder="MACHINED_PART" /></FormField>
          <FormField label="Unit" error={errors.unit?.message}><Input {...register('unit')} defaultValue="PCS" /></FormField>
          <FormField label="Drawing No" error={errors.drawingNo?.message}><Input {...register('drawingNo')} /></FormField>
          <FormField label="Material Spec" error={errors.materialSpec?.message}><Input {...register('materialSpec')} placeholder="EN8 / SS304 etc." /></FormField>
          <FormField label="Customer" error={errors.customerId?.message} className="col-span-2">
            <Controller
              name="customerId"
              control={control}
              render={({ field }) => (
                <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Link to customer (optional)..." />
              )}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
