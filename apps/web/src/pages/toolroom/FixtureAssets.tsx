import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, Trash2, Wrench } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { Package, CheckCircle, AlertTriangle } from 'lucide-react'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  assetType: z.string().min(1, 'Required'),
  notes: z.string().optional(),
  currentLocation: z.string().optional(),
  status: z.string().default('AVAILABLE'),
  ownership: z.string().default('INTERNAL'),
})

type FormData = z.infer<typeof schema>

export default function FixtureAssets() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editItem, setEditItem] = useState<any>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['fixtures', page, search],
    queryFn: () => toolroomApi.getFixtures({ page, limit: 20, search: search || undefined }),
  })

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: toolroomApi.createFixture,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fixtures'] }); toast({ title: 'Fixture created' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => toolroomApi.updateFixture(id, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fixtures'] }); toast({ title: 'Fixture updated' }); setModalOpen(false); setEditItem(null); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => toolroomApi.deleteFixture(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fixtures'] }); toast({ title: 'Fixture deleted' }); setDeleteId(null) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const openEdit = (item: any) => {
    setEditItem(item)
    setValue('code', item.code)
    setValue('name', item.name)
    setValue('assetType', item.assetType)
    setValue('notes', item.notes || '')
    setValue('currentLocation', item.currentLocation || '')
    setValue('status', item.status)
    setValue('ownership', item.ownership || 'INTERNAL')
    setModalOpen(true)
  }

  const openCreate = () => {
    setEditItem(null)
    reset()
    setModalOpen(true)
  }

  const onSubmit = (d: FormData) => {
    if (editItem) updateMutation.mutate({ id: editItem.id, data: d })
    else createMutation.mutate(d)
  }

  const allItems = data?.items || []
  // Status counts across all fixtures come from the API (not just the current page).
  const available = data?.summary?.available ?? 0
  const inUse = data?.summary?.inUse ?? 0
  const maintenance = data?.summary?.maintenance ?? 0

  const columns: ColumnDef<any>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'assetType', header: 'Type' },
    { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => <span className="text-muted-foreground">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'currentLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'lastUsedAt', header: 'Last Used', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => openEdit(row.original)}>
            <Edit className="mr-1 h-3 w-3" />Edit
          </Button>
          <Button variant="destructive" size="sm" onClick={() => setDeleteId(row.original.id)}>
            <Trash2 className="h-3 w-3" />
          </Button>
        </div>
      ),
    },
  ]

  const isPending = createMutation.isPending || updateMutation.isPending

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fixture & Asset Management"
        description="Track jigs, fixtures, and production assets"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Fixtures & Assets' }]}
        actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />New Fixture</Button>}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Available" value={available} icon={CheckCircle} color="green" />
        <KPICard title="In Use" value={inUse} icon={Package} color="blue" />
        <KPICard title="In Maintenance" value={maintenance} icon={Wrench} color="yellow" />
      </div>

      <DataTable
        columns={columns}
        data={allItems}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search fixtures..."
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) { setEditItem(null); reset() } }}
        title={editItem ? 'Edit Fixture' : 'New Fixture'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit(onSubmit)} disabled={isPending}>{isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Type" required error={errors.assetType?.message}>
            <Select onValueChange={(v) => setValue('assetType', v)} defaultValue={editItem?.assetType}>
              <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="JIG">Jig</SelectItem>
                <SelectItem value="FIXTURE">Fixture</SelectItem>
                <SelectItem value="DIE">Die</SelectItem>
                <SelectItem value="MOLD">Mold</SelectItem>
                <SelectItem value="TEMPLATE">Template</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Location" error={errors.currentLocation?.message}><Input {...register('currentLocation')} placeholder="e.g. Shelf A-3" /></FormField>
          <FormField label="Ownership" error={errors.ownership?.message}>
            <Select onValueChange={(v) => setValue('ownership', v)} defaultValue={editItem?.ownership || 'INTERNAL'}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="INTERNAL">Internal</SelectItem>
                <SelectItem value="CUSTOMER">Customer</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Status" error={errors.status?.message}>
            <Select onValueChange={(v) => setValue('status', v)} defaultValue={editItem?.status || 'AVAILABLE'}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="AVAILABLE">Available</SelectItem>
                <SelectItem value="IN_USE">In Use</SelectItem>
                <SelectItem value="MAINTENANCE">Maintenance</SelectItem>
                <SelectItem value="RETIRED">Retired</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Notes" error={errors.notes?.message} className="col-span-2">
            <Input {...register('notes')} placeholder="Optional notes" />
          </FormField>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Delete Fixture"
        description="Are you sure you want to delete this fixture? This action cannot be undone."
        onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
        isLoading={deleteMutation.isPending}
        confirmLabel="Delete"
      />
    </div>
  )
}
