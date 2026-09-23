import { forwardRef, useImperativeHandle, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Edit, Trash2, MoreHorizontal } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { COST_BASES, COST_BASIS_LABEL, COST_HEAD_CATEGORIES, enumLabel } from '@/lib/machineCost'
import type { CostHead, CostBasis } from '@/types'

const schema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().trim().min(1, 'Required'),
  category: z.string().min(1, 'Required'),
  basis: z.string().min(1, 'Required'),
  defaultAmount: z.string(),
  description: z.string(),
})

type FormData = z.infer<typeof schema>

const EMPTY: FormData = { code: '', name: '', category: '', basis: '', defaultAmount: '0', description: '' }

export interface CostHeadsPanelHandle {
  openCreate: () => void
}

/** Cost head list + add/edit modal, shown as the "Cost Heads" tab on the Machines page. */
export const CostHeadsPanel = forwardRef<CostHeadsPanelHandle>(function CostHeadsPanel(_props, ref) {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [editing, setEditing] = useState<CostHead | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['cost-heads', page, search],
    queryFn: () => masterApi.getCostHeads({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateCostHead(editing.id, d) : masterApi.createCostHead(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['cost-heads'] }); toast({ title: 'Cost head saved' }); setModalOpen(false); reset(EMPTY) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: () => masterApi.deleteCostHead(deleting!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['cost-heads'] }); toast({ title: 'Cost head deactivated' }); setDeleteOpen(false) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  // The "New Cost Head" button lives in the Machines page header
  useImperativeHandle(ref, () => ({
    openCreate: () => { setEditing(null); reset(EMPTY); setModalOpen(true) },
  }), [reset])

  function openEdit(head: CostHead) {
    setEditing(head)
    reset({
      code: head.code, name: head.name, category: head.category, basis: head.basis,
      defaultAmount: String(head.defaultAmount ?? 0), description: head.description ?? '',
    })
    setModalOpen(true)
  }

  const columns: ColumnDef<CostHead>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => enumLabel(getValue() as string) },
    { accessorKey: 'basis', header: 'Basis', cell: ({ getValue }) => COST_BASIS_LABEL[getValue() as CostBasis] },
    { accessorKey: 'defaultAmount', header: 'Default Amount', cell: ({ getValue }) => formatCurrency(Number(getValue() ?? 0)) },
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onClick={() => { setDeleting(row.original.id); setDeleteOpen(true) }}><Trash2 className="mr-2 h-4 w-4" />Deactivate</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">
        Charges that can be assigned to machines: electricity, maintenance, grease, coolant and more
      </p>
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search cost heads..."
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Cost Head' : 'New Cost Head'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="GREASE" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Grease" /></FormField>
          <FormField label="Category" required error={errors.category?.message}>
            <Select value={watch('category')} onValueChange={(v) => setValue('category', v, { shouldValidate: true })}>
              <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
              <SelectContent>
                {COST_HEAD_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{enumLabel(c)}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Basis" required error={errors.basis?.message} hint="How the amount is entered on a machine">
            <Select value={watch('basis')} onValueChange={(v) => setValue('basis', v, { shouldValidate: true })}>
              <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
              <SelectContent>
                {COST_BASES.map((b) => <SelectItem key={b} value={b}>{COST_BASIS_LABEL[b]}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Default Amount (₹)" hint="Pre-filled when added to a machine">
            <Input type="number" min={0} step="any" {...register('defaultAmount')} />
          </FormField>
          <FormField label="Description" className="col-span-2"><Textarea {...register('description')} rows={2} /></FormField>
        </form>
      </Modal>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Deactivate Cost Head"
        description="It will no longer be offered on machines. Existing machine cost lines are kept."
        onConfirm={() => deleteMutation.mutate()}
        isLoading={deleteMutation.isPending}
      />
    </div>
  )
})
