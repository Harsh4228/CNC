import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi } from '@/lib/api'
import { Package, Wrench } from 'lucide-react'
import type { SparePart } from '@/types'

// API adds computed stock flags; unitCost / stockValue are omitted for non-cost roles
type SparePartRow = SparePart & { isLowStock?: boolean; stockValue?: number }

const schema = z.object({
  partNo: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  unit: z.string().default('PCS'),
  quantity: z.coerce.number().min(0, 'Required'),
  minQuantity: z.coerce.number().min(0, 'Required'),
  storageLocation: z.string().optional(),
  unitCost: z.coerce.number().min(0, 'Required'),
  supplier: z.string().optional(),
})

const adjustSchema = z.object({
  quantity: z.coerce.number().min(0.001, 'Must be > 0'),
  type: z.enum(['ADD', 'CONSUME']),
  reason: z.string().optional(),
})

type FormData = z.infer<typeof schema>
type AdjustData = z.infer<typeof adjustSchema>

export default function SpareParts() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [adjustPart, setAdjustPart] = useState<SparePart | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['spare-parts', page, search],
    queryFn: () => maintenanceApi.getSpareParts({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })
  const adjustForm = useForm<AdjustData>({ resolver: zodResolver(adjustSchema) })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createSparePart,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['spare-parts'] }); toast({ title: 'Spare part added' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const adjustMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: AdjustData }) => maintenanceApi.adjustSparePartQty(id, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['spare-parts'] }); toast({ title: 'Stock adjusted' }); setAdjustPart(null); adjustForm.reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const allParts: SparePartRow[] = data?.items || []
  // Counts and stock value are computed by the API over all matching parts
  const totalParts: number = data?.summary?.totalParts ?? data?.total ?? allParts.length
  const lowStock: number = data?.summary?.lowStock ?? 0
  const totalValue: number | undefined = data?.summary?.totalValue
  const canSeeCost = totalValue !== undefined

  const columns: ColumnDef<SparePartRow>[] = [
    { accessorKey: 'partNo', header: 'Part#', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'unit', header: 'Unit' },
    {
      accessorKey: 'quantity', header: 'Stock',
      cell: ({ getValue, row }) => {
        const qty = getValue() as number
        const low = !!row.original.isLowStock
        return (
          <span className={low ? 'text-red-600 font-medium flex items-center gap-1' : 'font-medium'}>
            {low && <AlertTriangle className="h-3 w-3" />}{qty}
          </span>
        )
      },
    },
    { accessorKey: 'minQuantity', header: 'Min Stock' },
    ...(canSeeCost
      ? [{ accessorKey: 'unitCost', header: 'Unit Cost', cell: ({ getValue }) => `₹${Number(getValue() || 0).toLocaleString('en-IN')}` } as ColumnDef<SparePartRow>]
      : []),
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => setAdjustPart(row.original)}>
          Adjust Stock
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spare Parts"
        description="Manage maintenance spare parts inventory"
        breadcrumbs={[{ label: 'Maintenance' }, { label: 'Spare Parts' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />Add Part</Button>}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Total Parts" value={totalParts} icon={Package} color="blue" />
        <KPICard title="Low Stock Alerts" value={lowStock} icon={AlertTriangle} color="red" />
        {canSeeCost && <KPICard title="Total Value" value={`₹${(totalValue ?? 0).toLocaleString('en-IN')}`} icon={Wrench} color="green" />}
      </div>

      <DataTable
        columns={columns}
        data={allParts}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search spare parts..."
      />

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="Add Spare Part"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>{createMutation.isPending ? 'Adding...' : 'Add'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Part Number" required error={errors.partNo?.message}><Input {...register('partNo')} /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Unit" error={errors.unit?.message}><Input {...register('unit')} defaultValue="PCS" /></FormField>
          <FormField label="Initial Quantity" required error={errors.quantity?.message}><Input {...register('quantity')} type="number" min="0" step="0.01" /></FormField>
          <FormField label="Min Quantity" required error={errors.minQuantity?.message}><Input {...register('minQuantity')} type="number" min="0" /></FormField>
          <FormField label="Unit Cost (₹)" required error={errors.unitCost?.message}><Input {...register('unitCost')} type="number" min="0" step="0.01" /></FormField>
          <FormField label="Storage Location" error={errors.storageLocation?.message} className="col-span-2"><Input {...register('storageLocation')} placeholder="e.g. Cabinet B-2" /></FormField>
          <FormField label="Supplier" error={errors.supplier?.message} className="col-span-2"><Input {...register('supplier')} /></FormField>
        </form>
      </Modal>

      <Modal open={!!adjustPart} onOpenChange={(o) => !o && setAdjustPart(null)} title={`Adjust Stock: ${adjustPart?.name || ''}`}
        footer={<>
          <Button variant="outline" onClick={() => setAdjustPart(null)}>Cancel</Button>
          <Button onClick={adjustForm.handleSubmit((d) => adjustPart && adjustMutation.mutate({ id: adjustPart.id, data: d }))} disabled={adjustMutation.isPending}>
            {adjustMutation.isPending ? 'Saving...' : 'Adjust'}
          </Button>
        </>}
      >
        <form className="space-y-4">
          <div className="p-3 bg-muted rounded text-sm">
            Current stock: <strong>{adjustPart?.quantity} {adjustPart?.unit}</strong>
          </div>
          <FormField label="Adjustment Type" required error={adjustForm.formState.errors.type?.message}>
            <div className="flex gap-2">
              <Button type="button" variant={adjustForm.watch('type') === 'ADD' ? 'default' : 'outline'} onClick={() => adjustForm.setValue('type', 'ADD')}>+ Add Stock</Button>
              <Button type="button" variant={adjustForm.watch('type') === 'CONSUME' ? 'destructive' : 'outline'} onClick={() => adjustForm.setValue('type', 'CONSUME')}>- Consume</Button>
            </div>
          </FormField>
          <FormField label="Quantity" required error={adjustForm.formState.errors.quantity?.message}>
            <Input {...adjustForm.register('quantity')} type="number" step="0.01" min="0.001" />
          </FormField>
          <FormField label="Reason" error={adjustForm.formState.errors.reason?.message}>
            <Input {...adjustForm.register('reason')} placeholder="Reason for adjustment" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
