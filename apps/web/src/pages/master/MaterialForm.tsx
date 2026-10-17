import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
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
  scrapRate?: string | null
  isActive: boolean
}

type MaterialFormData = {
  code: string
  name: string
  materialType: 'RAW_MATERIAL' | 'CONSUMABLE' | 'SPARE_PART'
  unit: string
  minStockQty: string
  reorderQty: string
  unitCost: string
  scrapRate: string
  isActive: boolean
}

const UNITS = ['KG', 'GM', 'LTR', 'ML', 'MTR', 'MM', 'NOS', 'PCS', 'SET', 'BOX', 'ROLL', 'SHEET']

const EMPTY: MaterialFormData = {
  code: '', name: '', materialType: 'RAW_MATERIAL', unit: 'KG', minStockQty: '', reorderQty: '', unitCost: '', scrapRate: '', isActive: true,
}

const toForm = (m: MaterialRow): MaterialFormData => ({
  code: m.code,
  name: m.name,
  materialType: m.materialType,
  unit: m.unit,
  minStockQty: m.minStockQty ? String(Number(m.minStockQty)) : '',
  reorderQty: m.reorderQty ? String(Number(m.reorderQty)) : '',
  unitCost: m.unitCost ? String(Number(m.unitCost)) : '',
  scrapRate: m.scrapRate ? String(Number(m.scrapRate)) : '',
  isActive: m.isActive,
})

/** New material (/master/materials/new) or edit (/master/materials/:id/edit). */
export default function MaterialForm() {
  const { id } = useParams<{ id: string }>()
  const stateRow = (useLocation().state as { row?: MaterialRow } | null)?.row
  // No single-get endpoint: use the row handed over by the list, else find it in the list endpoint
  const { data, isLoading } = useQuery({
    queryKey: ['materials', 'for-edit'],
    queryFn: () => masterApi.getMaterials({ page: 1, pageSize: 500 }),
    enabled: !!id && !stateRow,
  })
  if (!id) return <MaterialFormBody editing={null} />
  const row: MaterialRow | undefined = stateRow ?? (data?.items as MaterialRow[] | undefined)?.find((m) => m.id === id)
  if (!row) {
    return <p className="p-6 text-sm text-muted-foreground">{isLoading ? 'Loading…' : 'Material not found.'}</p>
  }
  return <MaterialFormBody editing={row} />
}

function MaterialFormBody({ editing }: { editing: MaterialRow | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const showCost = usePermissions().can('costing.view') // cost fields are only sent to roles with costing.view

  const { register, handleSubmit, control, watch, formState: { errors } } = useForm<MaterialFormData>({
    defaultValues: editing ? toForm(editing) : EMPTY,
  })

  const saveMutation = useMutation({
    mutationFn: (form: MaterialFormData) => {
      const payload = {
        ...form,
        minStockQty: form.minStockQty ? String(form.minStockQty) : null,
        reorderQty: form.reorderQty ? String(form.reorderQty) : null,
        // Roles without cost access never see unitCost — don't overwrite it
        ...(showCost
          ? { unitCost: form.unitCost ? String(form.unitCost) : null, scrapRate: form.scrapRate ? String(form.scrapRate) : null }
          : { unitCost: undefined, scrapRate: undefined }),
      }
      return editing ? masterApi.updateMaterial(editing.id, payload) : masterApi.createMaterial(payload)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['materials'] })
      qc.invalidateQueries({ queryKey: ['materials-combo'] })
      toast({ title: editing ? 'Material updated' : 'Material created' })
      navigate('/master/materials')
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title={editing ? 'Edit Material' : 'New Material'}
      description={editing ? `Editing ${editing.name}` : 'Add a new material to the master list'}
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Materials', href: '/master/materials' }, { label: editing ? 'Edit' : 'New' }]}
      backTo="/master/materials"
      onSubmit={handleSubmit((d) => saveMutation.mutate(d))}
      saving={saveMutation.isPending}
      submitLabel={editing ? 'Update' : 'Create'}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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

        {showCost && <FormField label={`Price (₹ per ${watch('unit') || 'unit'})`} hint="What you pay for this material">
          <Input {...register('unitCost')} type="number" step="0.01" min="0" placeholder="0.00" />
        </FormField>}

        {showCost && <FormField label="Scrap price (₹ per kg)" hint="What the scrap dealer pays for its chips / turnings">
          <Input {...register('scrapRate')} type="number" step="0.01" min="0" placeholder="0.00" />
        </FormField>}

        {editing && (
          <div className="flex items-center gap-3 rounded-md border px-3 py-2 md:col-span-2">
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
    </FormPage>
  )
}
