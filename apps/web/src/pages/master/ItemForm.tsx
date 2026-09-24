import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useFieldArray, useWatch, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ArrowLeft, Download, Plus, Save, Star, Trash2, Upload } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { DrawingCombobox } from '@/components/shared/DrawingCombobox'
import { UploadDrawingDialog, DRAWING_TYPES } from '@/components/shared/UploadDrawingDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatCurrency, getFileUrl } from '@/lib/utils'
import { COST_ROLES } from '@/lib/machineCost'
import { useAuth } from '@/hooks/useAuth'
import type { Drawing, Item, ItemDrawing } from '@/types'

const UNITS = ['PCS', 'SET', 'NOS', 'KG', 'MTR']
const BOM_UNITS = ['kg', 'g', 'mtr', 'mm', 'pcs', 'ltr']

const bomLineSchema = z.object({
  materialId: z.string().min(1, 'Select a material'),
  materialLabel: z.string(),
  quantityPerPiece: z.string().refine(v => Number(v) > 0, 'Must be more than 0'),
  unit: z.string().trim().min(1, 'Required'),
  notes: z.string(),
  // Display only (not sent): material unit cost, present for cost roles
  unitCost: z.string().nullable(),
})

const schema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().trim().min(1, 'Required'),
  description: z.string(),
  category: z.string(),
  customerId: z.string(),
  materialSpec: z.string(),
  weightKg: z.string(),
  unit: z.string().trim().min(1, 'Required'),
  bom: z.array(bomLineSchema)
    .refine(lines => new Set(lines.map(l => l.materialId).filter(Boolean)).size === lines.filter(l => l.materialId).length, 'Each material can be added only once'),
})

type FormData = z.infer<typeof schema>
type BomLine = FormData['bom'][number]

const EMPTY: FormData = {
  code: '', name: '', description: '', category: '', customerId: '', materialSpec: '',
  weightKg: '', unit: 'PCS', bom: [],
}

const blankLine = (): BomLine => ({ materialId: '', materialLabel: '', quantityPerPiece: '', unit: 'kg', notes: '', unitCost: null })

const toForm = (item: Item): FormData => ({
  code: item.code, name: item.name, description: item.description ?? '', category: item.category ?? '',
  customerId: item.customerId ?? '', materialSpec: item.materialSpec ?? '',
  weightKg: item.weightKg?.toString() ?? '', unit: item.unit || 'PCS',
  bom: (item.bom ?? []).map(b => ({
    materialId: b.materialId,
    materialLabel: b.material ? `${b.material.name} (${b.material.code})` : '',
    quantityPerPiece: String(Number(b.quantityPerPiece)),
    unit: b.unit,
    notes: b.notes ?? '',
    unitCost: b.unitCost ?? null,
  })),
})

// items.drawing_no is not sent: the server copies it from the primary drawing
const toPayload = (d: FormData, drawingIds: string[], primaryDrawingId: string | null) => ({
  code: d.code, name: d.name, description: d.description, category: d.category, customerId: d.customerId,
  materialSpec: d.materialSpec, weightKg: d.weightKg, unit: d.unit,
  bom: d.bom.map(({ materialId, quantityPerPiece, unit, notes }) => ({ materialId, quantityPerPiece, unit, notes })),
  drawingIds,
  primaryDrawingId,
})

const toItemDrawing = (d: Drawing): ItemDrawing => ({
  id: d.id, drawingNo: d.drawingNo, title: d.title, drawingType: d.drawingType, isPrimary: d.isPrimary,
  currentRevision: d.currentRevision,
  filePath: d.currentRevisionData?.filePath ?? null, approvedAt: d.currentRevisionData?.approvedAt ?? null,
})

export default function ItemForm() {
  const { id } = useParams<{ id: string }>()
  const isEdit = !!id
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { hasAnyRole } = useAuth()
  const showCosts = hasAnyRole(...COST_ROLES)
  const [linkedDrawings, setLinkedDrawings] = useState<ItemDrawing[]>([])
  const [primaryId, setPrimaryId] = useState<string | null>(null)
  const [drawingError, setDrawingError] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [revising, setRevising] = useState<Pick<Drawing, 'id' | 'drawingNo' | 'itemId' | 'currentRevision'> | null>(null)

  const { data: item, isLoading } = useQuery<Item>({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id!),
    enabled: isEdit,
  })

  const { register, handleSubmit, reset, control, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'bom' })
  const bom = useWatch({ control, name: 'bom' }) ?? []
  const itemValues = useWatch({ control })

  useEffect(() => {
    if (item) {
      reset(toForm(item))
      const itemDrawings = item.drawings ?? []
      setLinkedDrawings(itemDrawings)
      setPrimaryId(itemDrawings.find(d => d.isPrimary)?.id ?? itemDrawings[0]?.id ?? null)
    }
  }, [item, reset])

  const backTo = isEdit ? `/master/items/${id}` : '/master/items'

  const mutation = useMutation({
    mutationFn: (d: FormData) => {
      const payload = toPayload(d, linkedDrawings.map(dr => dr.id), primaryId)
      return isEdit ? masterApi.updateItem(id!, payload) : masterApi.createItem(payload)
    },
    onSuccess: (saved: Item) => {
      qc.invalidateQueries({ queryKey: ['items'] })
      qc.invalidateQueries({ queryKey: ['item', saved.id] })
      toast({ title: isEdit ? 'Item updated' : 'Item created' })
      navigate(`/master/items/${saved.id}`)
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  if (isEdit && isLoading) return <LoadingSpinner />

  function pickMaterial(index: number, materialId: string, material?: { name: string; code: string; unit: string; unitCost?: string | null }) {
    setValue(`bom.${index}.materialId`, materialId, { shouldValidate: true })
    setValue(`bom.${index}.materialLabel`, material ? `${material.name} (${material.code})` : '')
    // The material's stock unit is the usual BOM unit; still editable
    if (material?.unit) setValue(`bom.${index}.unit`, material.unit)
    setValue(`bom.${index}.unitCost`, material?.unitCost ?? null)
  }

  function linkDrawing(drawing?: Drawing) {
    if (!drawing) return
    if (linkedDrawings.some(d => d.id === drawing.id)) {
      toast({ title: `${drawing.drawingNo} is already added` })
      return
    }
    setLinkedDrawings(prev => [...prev, toItemDrawing(drawing)])
    // The first drawing becomes primary
    setPrimaryId(prev => prev ?? drawing.id)
    setDrawingError('')
  }

  /** After a "New Rev" upload, show the new current revision on that row. */
  function refreshDrawing(drawing: Drawing) {
    setLinkedDrawings(prev => prev.map(d => d.id === drawing.id ? toItemDrawing(drawing) : d))
  }

  function removeDrawing(drawingId: string) {
    const remaining = linkedDrawings.filter(d => d.id !== drawingId)
    setLinkedDrawings(remaining)
    if (primaryId === drawingId) setPrimaryId(remaining[0]?.id ?? null)
  }

  const onSubmit = handleSubmit((d) => {
    if (!linkedDrawings.length) {
      setDrawingError('Add at least one drawing: pick an unassigned drawing or upload one')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    mutation.mutate(d)
  })

  const lineCost = (line: BomLine) => Number(line.quantityPerPiece || 0) * Number(line.unitCost || 0)
  const materialCostPerPiece = bom.reduce((sum, line) => sum + lineCost(line), 0)

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? `Edit ${item?.name ?? 'Item'}` : 'New Item'}
        description="Part details, bill of materials and drawings"
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Items', href: '/master/items' },
          { label: isEdit ? item?.code ?? 'Edit' : 'New' },
        ]}
        actions={<>
          <Button type="button" variant="outline" onClick={() => navigate(backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Cancel</Button>
          <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving...' : 'Save Item'}</Button>
        </>}
      />

      {/* ── Drawings (required) ─────────────────────────── */}
      <Card className={drawingError ? 'border-destructive' : undefined}>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Drawings <span className="text-destructive">*</span></CardTitle>
            <CardDescription>
              Every item needs at least one drawing. Pick an uploaded (unassigned) drawing or upload one here.
              The ★ primary drawing is the one the routing is built for.
            </CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setUploadOpen(true)}><Upload className="mr-2 h-4 w-4" />Upload Drawing</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="max-w-md">
            <DrawingCombobox value="" unassignedOnly onChange={(_id, drawing) => linkDrawing(drawing)} placeholder="Pick an unassigned drawing..." />
          </div>
          {drawingError && <p className="text-sm text-destructive">{drawingError}</p>}
          {linkedDrawings.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No drawings yet.</p>
          ) : (
            <div className="divide-y rounded-md border">
              {linkedDrawings.map(d => {
                const url = getFileUrl(d.filePath)
                const isPrimary = d.id === primaryId
                return (
                  <div key={d.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Button type="button" variant="ghost" size="icon" title={isPrimary ? 'Primary drawing' : 'Make primary'} onClick={() => setPrimaryId(d.id)}>
                        <Star className={isPrimary ? 'h-4 w-4 fill-amber-400 text-amber-400' : 'h-4 w-4 text-muted-foreground'} />
                      </Button>
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-medium">
                          <span className="font-mono">{d.drawingNo}</span>
                          {d.currentRevision && <Badge variant="outline" className="font-mono text-xs">Rev {d.currentRevision}</Badge>}
                          {d.approvedAt
                            ? <Badge variant="secondary" className="text-xs">Approved</Badge>
                            : <span className="text-xs text-muted-foreground">Approval pending</span>}
                          {isPrimary && <Badge className="text-xs">Primary</Badge>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {DRAWING_TYPES.find(t => t.value === d.drawingType)?.label ?? 'Part drawing'}{d.title ? ` • ${d.title}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {url && (
                        <a href={url} target="_blank" rel="noreferrer">
                          <Button type="button" variant="ghost" size="sm"><Download className="mr-1 h-3.5 w-3.5" />File</Button>
                        </a>
                      )}
                      <Button type="button" variant="ghost" size="sm"
                        onClick={() => setRevising({ id: d.id, drawingNo: d.drawingNo, itemId: item?.id ?? null, currentRevision: d.currentRevision })}>
                        <Upload className="mr-1 h-3.5 w-3.5" />New Rev
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="text-destructive" title="Remove from this item (back to Unassigned)"
                        onClick={() => removeDrawing(d.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Basic ─────────────────────────────────────────── */}
      <Card>
        <CardHeader><CardTitle>Basic Information</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Item Code" required error={errors.code?.message}><Input {...register('code')} placeholder="KHL-FL-80" /></FormField>
          <FormField label="Name" required error={errors.name?.message} className="lg:col-span-2"><Input {...register('name')} placeholder="Flange 80NB PN16" /></FormField>
          <FormField label="Unit" required error={errors.unit?.message}>
            <Input {...register('unit')} list="item-units" />
            <datalist id="item-units">{UNITS.map(u => <option key={u} value={u} />)}</datalist>
          </FormField>
          <FormField label="Customer" className="lg:col-span-2">
            <Controller control={control} name="customerId" render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} />} />
          </FormField>
          <FormField label="Category"><Input {...register('category')} placeholder="Machined Component" /></FormField>
          <FormField label="Material Spec"><Input {...register('materialSpec')} placeholder="SS304" /></FormField>
          <FormField label="Finished Weight (kg)"><Input type="number" min={0} step="any" {...register('weightKg')} placeholder="1.9" /></FormField>
          <FormField label="Description" className="sm:col-span-2"><Textarea {...register('description')} rows={2} /></FormField>
        </CardContent>
      </Card>

      {/* ── BOM ───────────────────────────────────────────── */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Bill of Materials</CardTitle>
            <CardDescription>Raw material consumed per finished piece. Any active material can be picked; stock is not checked here.</CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => append(blankLine())}><Plus className="mr-2 h-4 w-4" />Add Material</Button>
        </CardHeader>
        <CardContent>
          {fields.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No materials added yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Material</th>
                    <th className="w-32 py-2 pr-2 font-medium">Qty / Piece</th>
                    <th className="w-28 py-2 pr-2 font-medium">Unit</th>
                    {showCosts && <th className="w-28 py-2 pr-2 text-right font-medium">Unit Cost</th>}
                    {showCosts && <th className="w-28 py-2 pr-2 text-right font-medium">Cost / Piece</th>}
                    <th className="py-2 pr-2 font-medium">Notes</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {fields.map((f, i) => {
                    const line = bom[i] ?? f
                    const lineError = errors.bom?.[i]
                    return (
                      <tr key={f.id} className="border-b align-top last:border-0">
                        <td className="py-2 pr-2">
                          <MaterialCombobox
                            value={line.materialId}
                            selectedName={line.materialLabel}
                            onChange={(materialId, material) => pickMaterial(i, materialId, material)}
                          />
                          {lineError?.materialId && <p className="mt-1 text-xs text-destructive">{lineError.materialId.message}</p>}
                        </td>
                        <td className="py-2 pr-2">
                          <Input type="number" min={0} step="any" {...register(`bom.${i}.quantityPerPiece`)} placeholder="2.4" />
                          {lineError?.quantityPerPiece && <p className="mt-1 text-xs text-destructive">{lineError.quantityPerPiece.message}</p>}
                        </td>
                        <td className="py-2 pr-2">
                          <Input {...register(`bom.${i}.unit`)} list="bom-units" />
                        </td>
                        {showCosts && (
                          <td className="py-2 pr-2 pt-4 text-right text-muted-foreground">
                            {line.unitCost != null ? formatCurrency(Number(line.unitCost)) : '—'}
                          </td>
                        )}
                        {showCosts && (
                          <td className="py-2 pr-2 pt-4 text-right font-medium">
                            {line.unitCost != null && line.quantityPerPiece ? formatCurrency(lineCost(line)) : '—'}
                          </td>
                        )}
                        <td className="py-2 pr-2"><Input {...register(`bom.${i}.notes`)} placeholder="Bar Ø90 × 50 mm" /></td>
                        <td className="py-2">
                          <Button type="button" variant="ghost" size="icon" className="text-destructive" onClick={() => remove(i)}><Trash2 className="h-4 w-4" /></Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                {showCosts && (
                  <tfoot>
                    <tr>
                      <td colSpan={4} className="pt-3 pr-2 text-right text-sm text-muted-foreground">Material cost per piece</td>
                      <td className="pt-3 pr-2 text-right font-semibold">{formatCurrency(materialCostPerPiece)}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
              <datalist id="bom-units">{BOM_UNITS.map(u => <option key={u} value={u} />)}</datalist>
            </div>
          )}
          {errors.bom?.root?.message && <p className="mt-2 text-sm text-destructive">{errors.bom.root.message}</p>}
          {typeof errors.bom?.message === 'string' && <p className="mt-2 text-sm text-destructive">{errors.bom.message}</p>}
        </CardContent>
      </Card>

      <UploadDrawingDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onUploaded={linkDrawing}
        hideItem
        defaults={{ title: itemValues.name ?? '' }}
      />
      <UploadDrawingDialog
        open={!!revising}
        onOpenChange={(o) => { if (!o) setRevising(null) }}
        reviseDrawing={revising}
        onUploaded={refreshDrawing}
      />
    </form>
  )
}
