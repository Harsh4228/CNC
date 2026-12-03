import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AlertTriangle, CircleDot, Layers, PackageOpen, Save, Search, Wrench } from 'lucide-react'
import { FormSection } from '@/components/master/CatalogForm'
import { PhotoPanel, RecordPhotoPanel, usePendingPhotos } from '@/components/shared/PhotoPanel'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import type { CuttingInsert, Tool } from '@/types'
import { ToolingStockPanel } from '@/components/toolroom/ToolingStockPanel'

/** A role that cannot see costs does not get the insert's cost, so it cannot be asked to fill it in when editing. */
const blank = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : v)
// Only the code is needed (old stock is often written up without a price or nose radius); the rest can come later
const insertSchema = (_costVisible: boolean) => z.object({
  name: z.string().trim().min(1, 'Required').max(255),
  code: z.string().trim().max(100).optional(),
  fitsToolIds: z.array(z.string()).optional(),
  size: z.string().trim().max(50).optional(),
  material: z.string().trim().max(100).optional(),
  make: z.string().trim().max(100).optional(),
  grade: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(5000).optional(),
  cuttingEdges: z.preprocess(blank, z.coerce.number({ invalid_type_error: 'Enter a number' }).int('Whole number').min(1, 'At least 1').max(16, '16 at most').optional()),
  pricePerInsert: z.preprocess(blank, z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0).optional()),
  cornerRadiusMm: z.preprocess(blank, z.coerce.number({ invalid_type_error: 'Enter a number' }).positive('More than 0').optional()),
  minStockQty: z.preprocess(blank, z.coerce.number().int('Whole number').min(0, 'Cannot be negative').optional()),
  isActive: z.boolean(),
})
/** What the insert cuts, as the crib writes it */
const MATERIALS = ['MS', 'SS', 'CI', 'Aluminium', 'Mix', 'Finishing']
type InsertFormData = z.infer<ReturnType<typeof insertSchema>>

const adjustSchema = z.object({
  delta: z.coerce.number({ invalid_type_error: 'Required' }).int('Whole number').refine((v) => v !== 0, 'Required: must not be zero'),
  reason: z.string().trim().min(1, 'Required').max(255),
})
type AdjustData = z.infer<typeof adjustSchema>

const positiveOrUndefined = (v: unknown) => (Number(v) > 0 ? Number(v) : undefined)
type ApiError = { response?: { data?: { message?: string } } }

export function InsertForm({ editing }: { editing: CuttingInsert | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const editable = can('tools.edit')
  // Creating always asks for the cost; editing shows it only to roles that are sent it
  const costVisible = !editing || can('costing.view')
  const [adjusting, setAdjusting] = useState(false)

  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<InsertFormData>({
    resolver: zodResolver(insertSchema(costVisible)),
    defaultValues: editing ? {
      code: editing.code,
      name: editing.name,
      fitsToolIds: editing.fitsToolIds ?? [],
      size: editing.size ?? '',
      material: editing.material ?? '',
      make: editing.make ?? '',
      grade: editing.grade ?? '',
      notes: editing.notes ?? '',
      cuttingEdges: editing.cuttingEdges,
      pricePerInsert: positiveOrUndefined(editing.pricePerInsert),
      cornerRadiusMm: positiveOrUndefined(editing.cornerRadiusMm),
      minStockQty: editing.minStockQty,
      isActive: editing.isActive,
    } : { isActive: true, fitsToolIds: [] },
  })
  const isActive = watch('isActive')

  const refresh = () => qc.invalidateQueries({ queryKey: ['cutting-inserts'] })

  const pending = usePendingPhotos()
  const save = useMutation({
    mutationFn: (d: InsertFormData): Promise<CuttingInsert> => (editing ? masterApi.updateCuttingInsert(editing.id, d) : masterApi.createCuttingInsert(d)),
    onSuccess: async (saved) => {
      // Photos chosen before saving go up now that the insert exists
      const failed = !editing && pending.count ? await pending.uploadTo('insert', saved.id) : 0
      refresh()
      toast(failed
        ? { title: 'Insert created', description: `${failed} photo${failed === 1 ? '' : 's'} could not be uploaded — add again on this page.`, variant: 'destructive' }
        : { title: editing ? 'Insert saved' : 'Insert created' })
      // Saved: back to the list (photos chosen before saving were uploaded with it)
      navigate('/master/cutting-inserts')
    },
    onError: (error: ApiError) => toast({ title: 'Insert not saved', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const adjustForm = useForm<AdjustData>({ resolver: zodResolver(adjustSchema) })
  const adjust = useMutation({
    mutationFn: (d: AdjustData) => masterApi.adjustInsertStock(editing!.id, d.delta, d.reason),
    onSuccess: () => {
      refresh()
      toast({ title: 'Stock adjusted' })
      setAdjusting(false)
      adjustForm.reset()
    },
    onError: (error: ApiError) => toast({ title: 'Stock not adjusted', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const low = !!editing && editing.currentStock <= editing.minStockQty

  return (
    <form onSubmit={handleSubmit((d) => save.mutate(d))} className="space-y-4" noValidate>
      {/* Fields beside the photos (photos on top on a phone) */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <fieldset disabled={!editable} className="min-w-0 space-y-4">
        <FormSection icon={Layers} title="Insert" description="Only the name is needed — the rest can be filled in later.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label="Name" required hint="e.g. TNMG, APMT, MGMN, VBMT" error={errors.name?.message}>
              <Input {...register('name')} autoFocus={!editing} />
            </FormField>
            <FormField label="Size" hint="As written: 160404, 09T308, 400" error={errors.size?.message}>
              <Input {...register('size')} className="font-mono" />
            </FormField>
            {costVisible && (
              <FormField label="Cost per insert (₹)" hint="Cost of one insert. Blank = not known yet" error={errors.pricePerInsert?.message}>
                <Input {...register('pricePerInsert')} type="number" min="0" step="0.01" />
              </FormField>
            )}
            <FormField label="Corners per insert" hint="Usable cutting corners, e.g. 6 for TNMG. Blank = 4" error={errors.cuttingEdges?.message}>
              <Input {...register('cuttingEdges')} type="number" min="1" max="16" step="1" />
            </FormField>
          </div>
        </FormSection>

        <FormSection icon={Wrench} title="Fits tools" description="The tools this insert goes in. In a setup, picking one of these tools offers this insert first.">
          <FitsTools value={watch('fitsToolIds') ?? []} disabled={!editable} onChange={(ids) => setValue('fitsToolIds', ids, { shouldDirty: true })} />
        </FormSection>

        <FormSection icon={CircleDot} title="More details" description="Optional.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label="Insert code" hint="Blank = made from name, size, material and company" error={errors.code?.message}>
              <Input {...register('code')} className="font-mono" placeholder={editing ? undefined : 'Made for you'} />
            </FormField>
            <FormField label="Material (what it cuts)" hint="Pick or type: MS, SS, CI…" error={errors.material?.message}>
              <Input {...register('material')} list="insert-materials" />
              <datalist id="insert-materials">{MATERIALS.map((m) => <option key={m} value={m} />)}</datalist>
              <div className="mt-1 flex flex-wrap gap-1">
                {MATERIALS.map((m) => (
                  <button key={m} type="button" onClick={() => setValue('material', m, { shouldDirty: true })}
                    className={`rounded-full border px-2 py-0.5 text-xs ${watch('material') === m ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{m}</button>
                ))}
              </div>
            </FormField>
            <FormField label="Company / make" hint="e.g. DESKAR, Sumitomo, CERATIZIT" error={errors.make?.message}>
              <Input {...register('make')} />
            </FormField>
            <FormField label="Grade" hint="e.g. Pa315, GC4325, IC907" error={errors.grade?.message}>
              <Input {...register('grade')} />
            </FormField>
            <FormField label="Nose radius (mm)" hint="e.g. 0.4, 0.8" error={errors.cornerRadiusMm?.message}>
              <Input {...register('cornerRadiusMm')} type="number" min="0" step="0.01" />
            </FormField>
            <FormField label="Description" hint="e.g. roughing, finishing" error={errors.notes?.message}>
              <Input {...register('notes')} />
            </FormField>
          </div>
        </FormSection>

        {editing && (
          <FormSection icon={PackageOpen} title="Stock" description="How many are in stock, and when to warn.">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label="Min stock" hint="Warn at or below this quantity" error={errors.minStockQty?.message}>
                <Input {...register('minStockQty')} type="number" min="0" step="1" />
              </FormField>
              <div className="space-y-1">
                <p className="text-sm font-medium">In stock</p>
                <p className="flex items-center gap-2 text-2xl font-semibold">
                  {editing.currentStock}
                  {low && <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3 w-3" />Low</span>}
                </p>
                <p className="text-xs text-muted-foreground">Receive, issue and count it under Tool Room → Tooling Stock.</p>
                {can('stores.edit') && (
                  <Button type="button" variant="outline" size="sm" onClick={() => { adjustForm.reset(); setAdjusting(true) }}>Adjust stock</Button>
                )}
              </div>
            </div>
          </FormSection>
        )}
      </fieldset>
      <div className="order-first space-y-4 lg:order-last lg:sticky lg:top-20">
        {/* What is on the shelf: receive, count, min / max and history right here */}
        {editing && <ToolingStockPanel kind="insert" id={editing.id} />}
        {editing
          ? <RecordPhotoPanel entity="insert" id={editing.id} canEdit={editable} onChanged={refresh} />
          // New insert: photos are chosen now and uploaded right after Save
          : <PhotoPanel title="Photos" canEdit={editable} {...pending.panelProps} />}
      </div>
      </div>

      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {editing ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Switch checked={isActive} onCheckedChange={(c) => setValue('isActive', c, { shouldDirty: true })} />
              Active
            </label>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => navigate('/master/cutting-inserts')}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}><Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      )}

      {editing && (
        <Modal
          open={adjusting}
          onOpenChange={setAdjusting}
          title={`Adjust stock: ${editing.code}`}
          size="sm"
          footer={<>
            <Button type="button" variant="outline" onClick={() => setAdjusting(false)}>Cancel</Button>
            <Button type="button" disabled={adjust.isPending} onClick={adjustForm.handleSubmit((d) => adjust.mutate(d))}>
              {adjust.isPending ? 'Saving…' : 'Adjust'}
            </Button>
          </>}
        >
          <div className="space-y-4">
            <FormField label="Change (plus adds, minus issues)" required error={adjustForm.formState.errors.delta?.message}>
              <Input {...adjustForm.register('delta')} type="number" step="1" placeholder="e.g. 50 or -10" />
            </FormField>
            <FormField label="Reason" required error={adjustForm.formState.errors.reason?.message}>
              <Input {...adjustForm.register('reason')} placeholder="e.g. Purchase receipt, issued to machine" />
            </FormField>
          </div>
        </Modal>
      )}
    </form>
  )
}

/** Tick the tools the insert fits; the ticked ones first, then a search over the rest */
function FitsTools({ value, onChange, disabled }: { value: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
  const [q, setQ] = useState('')
  const { data, isLoading } = useQuery({ queryKey: ['tools', 'catalog'], queryFn: () => masterApi.getTools({ page: 1, limit: 500 }) })
  const tools = ((data?.items ?? []) as Tool[]).filter((t) => t.isActive !== false || value.includes(t.id))
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = tools
    .filter((t) => value.includes(t.id) || words.every((w) => `${t.code} ${t.name} ${t.toolType ?? ''}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)) || a.code.localeCompare(b.code))
    .slice(0, 60)
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading tools…</p>
  if (!tools.length) return <p className="text-sm text-muted-foreground">No tools yet — add them under Master → Tools.</p>
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools…" className="h-9 pl-8" aria-label="Search tools" />
      </div>
      <p className="text-xs text-muted-foreground">{value.length ? `${value.length} tool${value.length === 1 ? '' : 's'} ticked` : 'None ticked yet'}</p>
      <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {shown.map((t) => {
          const on = value.includes(t.id)
          return (
            <label key={t.id} className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${on ? 'border-primary bg-primary/5' : 'hover:bg-muted/60'}`}>
              <Checkbox checked={on} disabled={disabled} onCheckedChange={() => toggle(t.id)} />
              <span className="min-w-0"><span className="font-mono">{t.code}</span><span className="block truncate text-xs text-muted-foreground">{[t.name !== t.code ? t.name : null, t.toolType].filter(Boolean).join(' · ')}</span></span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
