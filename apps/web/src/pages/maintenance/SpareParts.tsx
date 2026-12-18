import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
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
import { apiMessage } from '@/lib/errors'

// API adds computed stock flags; unitCost / stockValue are omitted for non-cost roles
type SparePartRow = SparePart & { isLowStock?: boolean; stockValue?: number }

const adjustSchema = z.object({
  quantity: z.coerce.number().min(0.001, 'Must be > 0'),
  type: z.enum(['ADD', 'CONSUME']),
  reason: z.string().optional(),
})

type AdjustData = z.infer<typeof adjustSchema>

export default function SpareParts() {
  const tableQuery = useTableQuery('pages-maintenance-spare-parts')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [adjustPart, setAdjustPart] = useState<SparePart | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['spare-parts', ...tableQuery.queryKey],
    queryFn: () => maintenanceApi.getSpareParts({ ...tableQuery.params }),
  })

  const adjustForm = useForm<AdjustData>({ resolver: zodResolver(adjustSchema) })

  const adjustMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: AdjustData }) => maintenanceApi.adjustSparePartQty(id, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['spare-parts'] }); toast({ title: 'Stock adjusted' }); setAdjustPart(null); adjustForm.reset() },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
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
      }, meta: { filterType: 'number' }},
    { accessorKey: 'minQuantity', header: 'Min Stock' , meta: { filterType: 'number' }},
    ...(canSeeCost
      ? [{ accessorKey: 'unitCost', header: 'Unit Cost', cell: ({ getValue }) => `₹${Number(getValue() || 0).toLocaleString('en-IN')}` , meta: { filterType: 'number' }} as ColumnDef<SparePartRow>]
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
        actions={<Button onClick={() => navigate('/maintenance/spare-parts/new')}><Plus className="mr-2 h-4 w-4" />Add Part</Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard title="Total Parts" value={totalParts} icon={Package} color="blue" />
        <KPICard title="Low Stock Alerts" value={lowStock} icon={AlertTriangle} color="red" />
        {canSeeCost && <KPICard title="Total Value" value={`₹${(totalValue ?? 0).toLocaleString('en-IN')}`} icon={Wrench} color="green" />}
      </div>

      <DataTable emptyMessage="No spare parts yet. Add the first part to track its stock." error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<SparePartRow>(params => maintenanceApi.getSpareParts({ ...params }))}
        columns={columns}
        data={allParts}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search spare parts..."
      />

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
