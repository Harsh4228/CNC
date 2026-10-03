import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2, Layers, BookOpen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'

type MaterialRow = {
  id: string
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  minStockQty: string | null
  reorderQty: string | null
  unitCost?: string | null   // absent for roles without cost access
  isActive: boolean
  currentStock: string
  lotCount: number
  /** computed by the API from available stock vs min stock */
  stockStatus: 'OUT' | 'LOW' | 'OK'
}

type MaterialForm = {
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  minStockQty: string
  reorderQty: string
  unitCost: string
  isActive: boolean
}

const TYPE_LABELS: Record<string, string> = {
  RAW_MATERIAL: 'Raw Material',
  CONSUMABLE: 'Consumable',
  SPARE_PART: 'Spare Part',
}

const TYPE_COLORS: Record<string, string> = {
  RAW_MATERIAL: 'bg-blue-100 text-blue-800',
  CONSUMABLE: 'bg-purple-100 text-purple-800',
  SPARE_PART: 'bg-orange-100 text-orange-800',
}

const UNITS = ['KG', 'GM', 'LTR', 'ML', 'MTR', 'MM', 'NOS', 'PCS', 'SET', 'BOX', 'ROLL', 'SHEET']

export default function Materials() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<MaterialRow | null>(null)
  const showCost = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const { data, isLoading } = useQuery({
    queryKey: ['materials', page, search],
    queryFn: () => masterApi.getMaterials({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<MaterialForm>({
    defaultValues: {
      code: '', name: '', materialType: 'RAW_MATERIAL', unit: 'KG',
      minStockQty: '', reorderQty: '', unitCost: '', isActive: true,
    },
  })

  const openCreate = () => {
    setEditing(null)
    reset({ code: '', name: '', materialType: 'RAW_MATERIAL', unit: 'KG', minStockQty: '', reorderQty: '', unitCost: '', isActive: true })
    setModalOpen(true)
  }

  const openEdit = (m: MaterialRow) => {
    setEditing(m)
    reset({
      code: m.code,
      name: m.name,
      materialType: m.materialType,
      unit: m.unit,
      minStockQty: m.minStockQty ? String(Number(m.minStockQty)) : '',
      reorderQty: m.reorderQty ? String(Number(m.reorderQty)) : '',
      unitCost: m.unitCost ? String(Number(m.unitCost)) : '',
      isActive: m.isActive,
    })
    setModalOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: (form: MaterialForm) => {
      const payload = {
        ...form,
        minStockQty: form.minStockQty ? String(form.minStockQty) : null,
        reorderQty: form.reorderQty ? String(form.reorderQty) : null,
        // Roles without cost access never see unitCost — don't overwrite it
        ...(showCost ? { unitCost: form.unitCost ? String(form.unitCost) : null } : { unitCost: undefined }),
      }
      return editing ? masterApi.updateMaterial(editing.id, payload) : masterApi.createMaterial(payload)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['materials'] })
      qc.invalidateQueries({ queryKey: ['materials-combo'] })
      toast({ title: editing ? 'Material updated' : 'Material created' })
      setModalOpen(false)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<MaterialRow>[] = [
    {
      id: 'material',
      header: 'Material',
      cell: ({ row: { original: m } }) => (
        <div>
          <p className="font-medium">{m.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{m.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'materialType',
      header: 'Type',
      cell: ({ getValue }) => {
        const v = getValue() as string
        return (
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_COLORS[v] ?? ''}`}>
            {TYPE_LABELS[v] ?? v}
          </span>
        )
      },
    },
    {
      accessorKey: 'unit',
      header: 'Unit',
    },
    {
      id: 'stock',
      header: 'Current Stock',
      cell: ({ row: { original: m } }) => {
        const stock = Number(m.currentStock)
        const isLow = m.stockStatus === 'LOW'
        const isOut = m.stockStatus === 'OUT'
        return (
          <div>
            <p className={`font-semibold ${isOut ? 'text-red-600' : isLow ? 'text-yellow-600' : 'text-foreground'}`}>
              {stock.toFixed(3)} {m.unit}
            </p>
            {m.lotCount > 0 && (
              <p className="text-xs text-muted-foreground">{m.lotCount} lot{m.lotCount !== 1 ? 's' : ''}</p>
            )}
          </div>
        )
      },
    },
    {
      id: 'levels',
      header: 'Min / Reorder',
      cell: ({ row: { original: m } }) => (
        <div className="text-xs text-muted-foreground">
          <p>Min: {m.minStockQty ? Number(m.minStockQty).toFixed(3) : '—'}</p>
          <p>Reorder: {m.reorderQty ? Number(m.reorderQty).toFixed(3) : '—'}</p>
        </div>
      ),
    },
    {
      id: 'cost',
      header: 'Unit Cost',
      cell: ({ row }) => (
        <span className="text-sm">
          {row.original.unitCost ? `₹${Number(row.original.unitCost).toFixed(2)}` : '—'}
        </span>
      ),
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
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => openEdit(row.original)} title="Edit">
            <Edit2 className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" asChild title="View lots">
            <Link to={`/stores/lots?materialId=${row.original.id}`}>
              <Layers className="h-3.5 w-3.5" />
            </Link>
          </Button>
          <Button variant="ghost" size="sm" asChild title="Stock ledger">
            <Link to={`/stores/ledger?materialId=${row.original.id}`}>
              <BookOpen className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Materials"
        description="Manage raw materials, consumables, and spare parts"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Materials' }]}
        actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />New Material</Button>}
      />

      <DataTable
        columns={showCost ? columns : columns.filter((c) => c.id !== 'cost')}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by name or code..."
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) setEditing(null) }}
        title={editing ? 'Edit Material' : 'New Material'}
        description={editing ? `Editing ${editing.name}` : 'Add a new material to the master list'}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => saveMutation.mutate(d))} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving...' : editing ? 'Update' : 'Create'}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Material Code" required error={errors.code?.message}>
            <Input {...register('code', { required: 'Required' })} placeholder="MAT-001" className="font-mono" />
          </FormField>

          <FormField label="Material Name" required error={errors.name?.message}>
            <Input {...register('name', { required: 'Required' })} placeholder="Material description" />
          </FormField>

          <FormField label="Type" required error={errors.materialType?.message}>
            <Controller
              control={control}
              name="materialType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="RAW_MATERIAL">Raw Material</SelectItem>
                    <SelectItem value="CONSUMABLE">Consumable</SelectItem>
                    <SelectItem value="SPARE_PART">Spare Part</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          <FormField label="Unit" required error={errors.unit?.message}>
            <Controller
              control={control}
              name="unit"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {UNITS.map((u) => (
                      <SelectItem key={u} value={u}>{u}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          <FormField label="Min Stock Qty" hint="Alert when stock falls at or below this">
            <Input {...register('minStockQty')} type="number" step="0.001" min="0" placeholder="0.000" />
          </FormField>

          <FormField label="Reorder Qty" hint="Suggested purchase quantity when reordering">
            <Input {...register('reorderQty')} type="number" step="0.001" min="0" placeholder="0.000" />
          </FormField>

          {showCost && <FormField label="Unit Cost (₹)" className="col-span-2">
            <Input {...register('unitCost')} type="number" step="0.01" min="0" placeholder="0.00" />
          </FormField>}

          {editing && (
            <div className="col-span-2 flex items-center gap-3 rounded-md border px-3 py-2">
              <Controller
                control={control}
                name="isActive"
                render={({ field }) => (
                  <Switch id="isActive" checked={field.value} onCheckedChange={field.onChange} />
                )}
              />
              <Label htmlFor="isActive" className="cursor-pointer">
                {watch('isActive') ? 'Active — material is available for use' : 'Inactive — material is disabled'}
              </Label>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
