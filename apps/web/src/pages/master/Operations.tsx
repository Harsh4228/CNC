import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, Trash2, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Operation, OperationType } from '@/types'

const OPERATION_TYPES: OperationType[] = [
  'MACHINING', 'INSPECTION', 'QUALITY_CHECK', 'EXTERNAL', 'DEBURRING', 'ASSEMBLY',
]

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  operationType: z.string().min(1, 'Required'),
  description: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Operations() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [editing, setEditing] = useState<Operation | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['operations', page, search],
    queryFn: () => masterApi.getOperations({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateOperation(editing.id, d) : masterApi.createOperation(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['operations'] }); toast({ title: 'Operation saved' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: () => masterApi.deleteOperation(deleting!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['operations'] }); toast({ title: 'Operation deleted' }); setDeleteOpen(false) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  function openEdit(op: Operation) {
    setEditing(op)
    reset({ code: op.code, name: op.name, operationType: op.operationType, description: op.description })
    setModalOpen(true)
  }

  const columns: ColumnDef<Operation>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'operationType', header: 'Type' },
    { accessorKey: 'description', header: 'Description', cell: ({ getValue }) => <span className="text-muted-foreground text-sm">{(getValue() as string) || '-'}</span> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onClick={() => { setDeleting(row.original.id); setDeleteOpen(true) }}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Operations"
        description="Manage manufacturing operations"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Operations' }]}
        actions={<Button onClick={() => { setEditing(null); reset({}); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Operation</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Operation' : 'New Operation'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="space-y-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="OP-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Turning" /></FormField>
          <FormField label="Operation Type" required error={errors.operationType?.message}>
            <Select value={watch('operationType')} onValueChange={(v) => setValue('operationType', v)}>
              <SelectTrigger><SelectValue placeholder="Select type..." /></SelectTrigger>
              <SelectContent>
                {OPERATION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Description" error={errors.description?.message}><Textarea {...register('description')} rows={2} /></FormField>
        </form>
      </Modal>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Operation"
        description="This operation will be permanently deleted."
        onConfirm={() => deleteMutation.mutate()}
        isLoading={deleteMutation.isPending}
      />
    </div>
  )
}
