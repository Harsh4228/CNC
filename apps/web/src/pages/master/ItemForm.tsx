import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FileUp, Sparkles, AlertTriangle, X, Star } from 'lucide-react'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi, engineeringApi, runAiJob } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { ItemExtraFields, DuplicateItemWarning, extraPayload } from './ItemExtraFields'
import { MODEL_3D_ACCEPT, DRAWING_ACCEPT } from '@/components/shared/UploadDrawingDialog'
import type { CastingReading } from '@/types'
import { findRawMaterial } from '@/lib/materialMatch'

const schema = z.object({
  itemType: z.enum(['IN_HOUSE', 'JOB_WORK'], { errorMap: () => ({ message: 'Choose In-house or Job work' }) }),
  name: z.string().min(1, 'Required'),
  category: z.string().optional(),
  drawingNo: z.string().optional(),
  materialSpec: z.string().optional(),
  unit: z.string().default('PCS'),
  customerId: z.string().optional(),
  description: z.string().optional(),
  revision: z.string().optional(),
  customerPartNo: z.string().optional(),
  stockShape: z.string().optional(),
  stockSizeMm: z.string().optional(),
  stockWidthMm: z.string().optional(),
  stockLengthMm: z.string().optional(),
  stockWeightKg: z.string().optional(),
  weightKg: z.string().optional(),
  rawMaterialId: z.string().optional(),
  handlingCharge: z.string().optional(),
  hsnCode: z.string().optional(),
  startFrom: z.string().optional(),
  boughtPricePerPiece: z.string().optional(),
}).refine(v => v.itemType !== 'JOB_WORK' || !!v.customerId, { path: ['customerId'], message: 'A job-work item needs its customer' })

type FormData = z.infer<typeof schema>

/** Result of POST /engineering/drawings/analyze (see ai.service drawingExtractionZ) */
type DrawingAnalysis = {
  fileName: string
  method: 'AI' | 'TEXT'
  /** v2 pipeline run (review flags, provider / prompt version) — sent back on create */
  runId?: string | null
  extraction: {
    titleBlock: { title: string | null; drawingNo: string | null; partNumber: string | null; revision: string | null; customer: string | null; company: string | null }
    part: { partType: string; description: string; material: string | null; stockSuggestion: string | null; estimatedWeightKg?: number | null }
    sizeTable: { isParametric: boolean; columns: string[]; rows: Array<{ size: string; itemCode: string | null }> }
    dimensions: Array<{ markedSpecial: boolean; appliesToSizes: string[] }>
    warnings: string[]
  }
}

const PART_TYPE_LABEL: Record<string, string> = {
  TURNED: 'Turned part', PRISMATIC: 'Milled / prismatic part', TURN_MILL: 'Turn-mill part', CASTING: 'Machined casting', FORGING: 'Machined forging', SHEET_METAL: 'Sheet metal part', OTHER: 'Part',
}

/** New item (drawing-first). An existing item is edited on its own page (ItemDetail, ?mode=edit). */
export default function ItemForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  // Drawing-first item creation
  const [drawingFile, setDrawingFile] = useState<File | null>(null)
  const [analysis, setAnalysis] = useState<DrawingAnalysis | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [size, setSize] = useState('')
  // Supporting files attached to the new item (not read by AI, never its primary drawing)
  const [modelFile, setModelFile] = useState<File | null>(null)
  const [castingFile, setCastingFile] = useState<File | null>(null)
  // Casting drawing: its own number + revision (never made up) and what the AI read from it
  const [castingNo, setCastingNo] = useState('')
  const [castingRev, setCastingRev] = useState('A')
  const [casting, setCasting] = useState<CastingReading | null>(null)
  const [castingElapsed, setCastingElapsed] = useState(0)
  // Raw material matched from the drawing's material callout (shown in the picker)
  const [matchedMaterial, setMatchedMaterial] = useState<{ id: string; name: string; code: string; unit?: string; scrapRate?: string | null } | null>(null)

  const canSeeCosts = usePermissions().can('costing.view')
  const { data: aiStatus } = useQuery({ queryKey: ['ai-status'], queryFn: engineeringApi.getAiStatus, staleTime: 60_000 })
  const aiReady = (aiStatus as any)?.configured === true

  const { register, handleSubmit, control, setValue, getValues, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { unit: 'PCS' },
  })
  const itemType = watch('itemType')
  const jobWork = itemType === 'JOB_WORK'
  const customerField = (
    <FormField label="Customer" required={jobWork} error={errors.customerId?.message} className={jobWork || !analysis ? 'md:col-span-2' : ''}>
      <Controller
        name="customerId"
        control={control}
        render={({ field }) => (
          <CustomerCombobox value={field.value} onChange={field.onChange} placeholder={jobWork ? 'Select the customer…' : 'Select customer (optional)'} addNew />
        )}
      />
    </FormField>
  )

  const analyzeMutation = useMutation({
    mutationFn: (file: File) => {
      setElapsed(0)
      return runAiJob<DrawingAnalysis>(() => engineeringApi.analyzeDrawing(file), setElapsed)
    },
    onSuccess: (result) => {
      setAnalysis(result)
      const { titleBlock: tb, part } = result.extraction
      // Prefill only what the user has not typed yet
      const fill = (field: keyof FormData, value: string | null | undefined) => {
        if (value && !getValues(field)) setValue(field, value, { shouldValidate: true })
      }
      fill('name', tb.title)
      fill('drawingNo', tb.drawingNo ?? tb.partNumber)
      fill('materialSpec', part.material)
      matchMaterial(part.material)
      fill('description', part.description)
      fill('category', part.partType === 'OTHER' ? null : part.partType)
      if (!getValues('revision')) setValue('revision', tb.revision || 'A')
      matchCustomer([tb.customer, tb.company])
      // Table drawings: one row → pick it; several → the user picks the size below
      const rows = result.extraction.sizeTable?.isParametric ? result.extraction.sizeTable.rows : []
      if (rows.length === 1) chooseSize(rows[0].size, result)
      toast({ title: 'Drawing read', description: `${result.extraction.dimensions.length} dimensions found — check the prefilled fields.` })
    },
    onError: (e: any) => {
      setDrawingFile(null)
      toast({ title: 'Could not read the drawing', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' })
    },
  })

  const castingMutation = useMutation({
    mutationFn: (file: File) => {
      setCastingElapsed(0)
      return runAiJob<{ fileName: string; reading: CastingReading }>(() => engineeringApi.readCastingDrawing(file), setCastingElapsed)
    },
    onSuccess: ({ reading }) => {
      setCasting(reading)
      if (reading.drawingNo && !castingNo) setCastingNo(reading.drawingNo)
      if (reading.revision) setCastingRev(reading.revision)
      if (reading.kind === 'OTHER') toast({ title: 'This does not look like a casting / forging drawing', description: 'Check the file.', variant: 'destructive' })
      else toast({ title: `${reading.kind === 'FORGING' ? 'Forging' : 'Casting'} drawing read`, description: 'Use the values you want below.' })
    },
    onError: (e: any) => toast({ title: 'Could not read the casting drawing', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }),
  })

  function onPickCasting(file: File | null) {
    setCastingFile(file)
    setCasting(null)
    if (!file) { setCastingNo(''); setCastingRev('A'); return }
    if (aiReady && /\.(pdf|png|jpe?g|gif|webp)$/i.test(file.name)) castingMutation.mutate(file)
  }

  /** Copies the casting's heat treatment / tests / notes into the item description. */
  function castingRequirementsToDescription(r: CastingReading) {
    const parts = [
      r.heatTreatment ? `Heat treatment: ${r.heatTreatment}` : null,
      r.tests.length ? `Tests: ${r.tests.map(t => t.detail || t.test).join('; ')}` : null,
      ...r.notes,
    ].filter(Boolean)
    if (!parts.length) return
    const current = getValues('description')?.trim()
    setValue('description', [current, `${r.kind === 'FORGING' ? 'Forging' : 'Casting'}: ${parts.join(' · ')}`].filter(Boolean).join('\n').slice(0, 5000), { shouldDirty: true })
  }

  const mutation = useMutation({
    mutationFn: async (d: FormData) => {
      // items.drawing_no mirrors the item's primary drawing, so it is never saved on the item itself:
      // with a drawing upload it becomes that drawing's number; otherwise drawings are added in the Drawings tab
      const { revision, drawingNo, customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece, ...rest } = d
      const item = { ...rest, ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece }) }
      if (analysis) {
        return engineeringApi.createItemFromDrawing({
          item,
          drawingNo: drawingNo || null,
          revision: revision || 'A',
          changeNotes: 'Initial drawing',
          fileName: analysis.fileName,
          method: analysis.method,
          extraction: analysis.extraction,
          selectedVariant: size || null,
          runId: analysis.runId ?? null,
        })
      }
      return masterApi.createItem(item)
    },
    onSuccess: async (res: any) => {
      qc.invalidateQueries({ queryKey: ['items'] })
      const created = res?.item ?? res
      if (created?.id) await attachFiles(created.id, res?.revisionId, created.code)
      if (analysis && res?.item?.id) {
        toast({ title: 'Item created from drawing', description: 'Review the dimensions, then plan the process.' })
        navigate(`/master/items/${res.item.id}?tab=drawings`)
      } else {
        toast({ title: 'Item saved' })
        navigate(res?.id ? `/master/items/${res.id}` : '/master/items')
      }
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  /** Table drawings: the size row gives the item code (SAP / part no.) and completes the name. */
  function chooseSize(value: string, a: DrawingAnalysis | null = analysis) {
    setSize(value)
    const row = a?.extraction.sizeTable.rows.find(r => r.size === value)
    if (!row) return
    // The size row's code (SAP / part no.) stays the customer's part number — the item code is generated
    if (row.itemCode && !getValues('customerPartNo')) setValue('customerPartNo', row.itemCode, { shouldValidate: true })
    const title = a?.extraction.titleBlock.title
    if (title) setValue('name', `${title} ${row.size}`.slice(0, 255), { shouldValidate: true })
  }

  /**
   * Supporting files of the new item: the 3D model goes with the main drawing's revision (same number and
   * revision letter); the casting / forging drawing is its own drawing with its own number and revision.
   */
  async function attachFiles(itemId: string, revisionId: string | undefined, itemCode?: string) {
    if (modelFile) {
      try {
        if (revisionId) await engineeringApi.uploadRevisionModel(revisionId, modelFile)
        else {
          // No drawing yet: the model is the item's own 3D document (customer part no, else the item code)
          const fd = new FormData()
          fd.append('file', modelFile)
          fd.append('itemId', itemId)
          fd.append('drawingNo', (getValues('customerPartNo')?.trim() || itemCode || 'MODEL').slice(0, 100))
          fd.append('title', '3D model')
          fd.append('drawingType', 'MODEL_3D')
          fd.append('revision', 'A')
          fd.append('isPrimary', 'false')
          await engineeringApi.uploadDrawing(fd)
        }
      } catch (e: any) {
        toast({ title: '3D model not attached', description: `${e?.response?.data?.message ?? e?.message ?? ''} — attach it in the Drawings tab`, variant: 'destructive' })
      }
    }
    if (castingFile && castingNo.trim()) {
      const forging = casting?.kind === 'FORGING' || getValues('stockShape') === 'FORGING'
      const fd = new FormData()
      fd.append('file', castingFile)
      fd.append('itemId', itemId)
      fd.append('drawingNo', castingNo.trim())
      fd.append('title', casting?.title || (forging ? 'Forging drawing' : 'Casting drawing'))
      fd.append('drawingType', 'CASTING')
      fd.append('revision', castingRev.trim() || 'A')
      fd.append('isPrimary', 'false')
      try {
        const c = await engineeringApi.uploadDrawing(fd)
        // Package link: the finish drawing's first revision is made from this casting revision
        const castingRevisionId = (c.revisions ?? []).find((r: any) => r.isCurrent)?.id
        if (revisionId && castingRevisionId) await engineeringApi.setRevisionCasting(revisionId, castingRevisionId)
      } catch (e: any) {
        toast({ title: 'Casting drawing not attached', description: `${e?.response?.data?.message ?? e?.message ?? ''} — add it in the Drawings tab`, variant: 'destructive' })
      }
    }
  }

  /** A material grade (EN8, ASTM A216 WCB, FG 260…) → the matching raw material of the material master. */
  async function matchMaterial(spec: string | null | undefined, force = false) {
    if (!spec?.trim() || (!force && getValues('rawMaterialId'))) return
    try {
      const best = await findRawMaterial(spec, getValues('itemType') === 'JOB_WORK' ? 'CUSTOMER' : 'OWN')
      if (best) {
        setValue('rawMaterialId', best.id, { shouldDirty: true })
        setMatchedMaterial(best)
        if (!getValues('materialSpec')) setValue('materialSpec', spec.trim())
        toast({ title: `Raw material matched: ${best.name}`, description: 'Check it in "Material & weight per piece".' })
      } else if (force) {
        toast({ title: `No raw material for "${spec}" in the material master`, description: 'Add it in Master → Materials, then pick it.', variant: 'destructive' })
      }
    } catch { /* matching is a convenience only */ }
  }

  async function matchCustomer(names: Array<string | null>) {
    if (getValues('customerId')) return
    const norm = (v: string) => v.toUpperCase().replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|INC|CO|COMPANY|THE)\b|[^A-Z0-9]/g, '')
    for (const name of names.filter((n): n is string => !!n?.trim())) {
      const key = norm(name)
      if (key.length < 3) continue
      try {
        const res: any = await masterApi.getCustomers({ search: name.split(/\s+/)[0], limit: 50 })
        const list: any[] = Array.isArray(res) ? res : res?.items ?? []
        const hit = list.find(c => norm(c.name) === key) ?? list.find(c => norm(c.name).includes(key) || key.includes(norm(c.name)))
        if (hit) {
          setValue('customerId', hit.id)
          toast({ title: `Customer matched: ${hit.name}` })
          return
        }
      } catch { /* matching is a convenience only */ }
    }
  }

  function onPickFile(file: File | undefined) {
    if (!file) return
    setDrawingFile(file)
    setAnalysis(null)
    analyzeMutation.mutate(file)
  }

  const x = analysis?.extraction
  const criticalCount = x?.dimensions.filter(d => d.markedSpecial).length ?? 0
  const sizeRows = x?.sizeTable?.isParametric ? x.sizeTable.rows : []
  const needsSize = sizeRows.length > 1 && !size

  return (
    <FormPage
      title="New Item"
      description="Parts and items master data"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Items', href: '/master/items' }, { label: 'New' }]}
      backTo="/master/items"
      onSubmit={handleSubmit((d) => {
        if (needsSize || analyzeMutation.isPending || castingMutation.isPending) return
        if (castingFile && !castingNo.trim()) { toast({ title: 'Enter the casting drawing number', description: 'A drawing keeps its own number — revisions change, the number never does.', variant: 'destructive' }); return }
        mutation.mutate(d)
      })}
      saving={mutation.isPending}
      submitLabel={analysis ? 'Create Item with Drawing' : 'Save'}
      card={false}
    >
          {/* ── Drawing first ───────────────────────────────────────── */}
          {(
            <div className="rounded-md border border-dashed p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-purple-600" /> Start from the drawing
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {aiReady
                      ? 'Upload the customer drawing (PDF or image). AI reads the title block and every dimension and fills this form.'
                      : 'Upload the drawing PDF to attach it and read its text. AI drawing reading is not part of your plan — ask SpindleIQ support to switch it on.'}
                  </p>
                </div>
                {drawingFile && !analyzeMutation.isPending && (
                  <Button variant="ghost" size="sm" onClick={() => { setDrawingFile(null); setAnalysis(null) }}>
                    <X className="h-3.5 w-3.5 mr-1" />Remove
                  </Button>
                )}
              </div>

              {!drawingFile && (
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md bg-muted/40 py-4 text-sm text-muted-foreground hover:bg-muted/70">
                  <FileUp className="h-4 w-4" /> Choose drawing file…
                  <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp"
                    onChange={e => onPickFile(e.target.files?.[0])} />
                </label>
              )}

              {analyzeMutation.isPending && (
                <AiProgress label={`Reading ${drawingFile?.name ?? 'drawing'}…`} elapsedSec={elapsed} />
              )}

              {x && (
                <div className="rounded-md bg-muted/30 p-3 text-sm space-y-2">
                  <p className="font-medium">
                    {PART_TYPE_LABEL[x.part.partType] ?? 'Part'} · {x.dimensions.length} dimensions
                    {criticalCount > 0 && <span className="ml-1 text-amber-600"><Star className="inline h-3 w-3 fill-current" /> {criticalCount} critical</span>}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">({analysis!.method === 'AI' ? 'read by AI' : 'text parser'})</span>
                  </p>
                  {x.part.description && <p className="text-xs text-muted-foreground">{x.part.description}</p>}
                  {x.part.stockSuggestion && <p className="text-xs"><span className="text-muted-foreground">Suggested stock:</span> {x.part.stockSuggestion}</p>}
                  {x.titleBlock.customer && <p className="text-xs"><span className="text-muted-foreground">Customer on drawing:</span> {x.titleBlock.customer}</p>}
                  {sizeRows.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 rounded border border-primary/30 bg-background px-2 py-1.5">
                      <span className="text-xs font-medium">Size-table drawing ({sizeRows.length} sizes) — this item is size</span>
                      <select value={size} onChange={e => chooseSize(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm font-semibold">
                        <option value="">— choose —</option>
                        {sizeRows.map(r => <option key={r.size} value={r.size}>{r.size}{r.itemCode ? `  (${r.itemCode})` : ''}</option>)}
                      </select>
                      {needsSize && <span className="text-xs text-amber-700">Choose the size to fill the item code and dimension values.</span>}
                    </div>
                  )}
                  {x.warnings.length > 0 && (
                    <ul className="space-y-0.5 text-xs text-amber-700">
                      {x.warnings.map((w, i) => <li key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{w}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Supporting files (optional): 3D model and casting / forging drawing ── */}
          <div className="grid gap-3 md:grid-cols-2">
            <FileSlot label="3D model (optional)" accept={MODEL_3D_ACCEPT} file={modelFile} onChange={setModelFile}
              hint={drawingFile
                ? `Kept with the drawing's revision (same number, Rev ${watch('revision') || 'A'}) — STEP, IGES, STL, Parasolid, SolidWorks…`
                : 'STEP, IGES, STL, Parasolid, SolidWorks… — kept with the drawing once you upload it, else as the item\'s 3D model'} />
            <FileSlot label="Casting / forging drawing (optional)" hint={aiReady ? 'PDF or image is read by AI: weight, material, number…' : 'PDF, image, DXF or DWG'}
              accept={DRAWING_ACCEPT} file={castingFile} onChange={onPickCasting}>
              {castingFile && (
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <FormField label="Casting drawing no" required className="col-span-2">
                    <Input value={castingNo} onChange={e => setCastingNo(e.target.value)} placeholder="As printed on the drawing" />
                  </FormField>
                  <FormField label="Revision"><Input value={castingRev} onChange={e => setCastingRev(e.target.value)} /></FormField>
                </div>
              )}
              {castingMutation.isPending && <div className="mt-2"><AiProgress label="Reading the casting drawing…" elapsedSec={castingElapsed} /></div>}
              {casting && casting.kind !== 'OTHER' && (
                <CastingReadingPanel r={casting}
                  onUseWeight={() => {
                    setValue('stockShape', casting.kind === 'FORGING' ? 'FORGING' : 'CASTING', { shouldDirty: true })
                    setValue('stockWeightKg', String(casting.castingWeightKg), { shouldDirty: true, shouldValidate: true })
                  }}
                  onUseMaterial={() => matchMaterial(casting.material, true)}
                  onUseRequirements={() => castingRequirementsToDescription(casting)} />
              )}
            </FileSlot>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Type (small, left) and Name share one row */}
            <div className="flex flex-col gap-4 md:col-span-2 md:flex-row">
              <FormField label="Item type" required error={errors.itemType?.message} className="md:w-44 md:shrink-0">
                <Controller
                  name="itemType"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value ?? ''} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="IN_HOUSE">In-house</SelectItem>
                        <SelectItem value="JOB_WORK">Job work</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
              <FormField label="Name" required error={errors.name?.message} className="md:flex-1">
                <Input {...register('name')} autoComplete="off" />
              </FormField>
            </div>
            {jobWork && customerField}
            <FormField label="Category" error={errors.category?.message}><Input {...register('category')} placeholder="MACHINED_PART" /></FormField>
            <FormField label="Unit" error={errors.unit?.message}><Input {...register('unit')} defaultValue="PCS" /></FormField>
            {analysis && (
              <FormField label="Drawing No" error={errors.drawingNo?.message}><Input {...register('drawingNo')} /></FormField>
            )}
            <FormField label="Material Spec" error={errors.materialSpec?.message}><Input {...register('materialSpec')} placeholder="EN8 / SS304 etc." /></FormField>
            {analysis && (
              <FormField label="Drawing Revision" error={errors.revision?.message}><Input {...register('revision')} placeholder="A" /></FormField>
            )}
            <ItemExtraFields register={register} watch={watch} setValue={setValue} showCost={canSeeCosts} jobWork={itemType === 'JOB_WORK'}
              rawMaterial={matchedMaterial} requireMaterial
              drawingWeights={analysis?.extraction.part.estimatedWeightKg ? [{ label: 'Drawing', weightKg: Math.round(analysis.extraction.part.estimatedWeightKg * 1000) / 1000 }] : []} />
            <DuplicateItemWarning customerPartNo={watch('customerPartNo')} excludeId={undefined} />
            {!jobWork && customerField}
            {(
              <FormField label="Description" error={errors.description?.message} className="md:col-span-2">
                <Input {...register('description')} placeholder="Brief description…" />
              </FormField>
            )}
          </div>
    </FormPage>
  )
}

/** One optional file picker: shows the chosen file with a remove button. */
function FileSlot({ label, hint, accept, file, onChange, disabled, children }: {
  label: string; hint: string; accept: string; file: File | null; onChange: (f: File | null) => void
  disabled?: boolean; children?: ReactNode
}) {
  return (
    <div className={`rounded-md border border-dashed p-3 ${disabled ? 'opacity-60' : ''}`}>
      <p className="text-sm font-medium">{label}</p>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      {file ? (
        <div className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1.5 text-sm">
          <span className="truncate">{file.name}</span>
          <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => onChange(null)}><X className="mr-1 h-3.5 w-3.5" />Remove</Button>
        </div>
      ) : (
        <label className={`flex items-center justify-center gap-2 rounded-md bg-muted/40 py-2.5 text-sm text-muted-foreground ${disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-muted/70'}`}>
          <FileUp className="h-4 w-4" /> Choose file…
          <input type="file" className="hidden" accept={accept} disabled={disabled} onChange={e => onChange(e.target.files?.[0] ?? null)} />
        </label>
      )}
      {children}
    </div>
  )
}

/** What the AI read from the casting / forging drawing, each with a button to use it on the item. */
function CastingReadingPanel({ r, onUseWeight, onUseMaterial, onUseRequirements }: {
  r: CastingReading; onUseWeight: () => void; onUseMaterial: () => void; onUseRequirements: () => void
}) {
  const size = [r.overallLengthMm, r.overallWidthMm, r.overallHeightMm].filter(v => v != null)
  const hasRequirements = !!r.heatTreatment || r.tests.length > 0 || r.notes.length > 0
  const row = (label: string, value: ReactNode, action?: ReactNode) => (
    <div className="flex items-start justify-between gap-2 py-1">
      <div className="min-w-0"><span className="text-muted-foreground">{label}: </span>{value}</div>
      {action}
    </div>
  )
  const use = (onClick: () => void, text = 'Use') => (
    <Button type="button" size="sm" variant="outline" className="h-6 shrink-0 px-2 text-2xs" onClick={onClick}>{text}</Button>
  )
  return (
    <div className="mt-2 divide-y rounded-md border bg-background px-2 text-xs">
      {row('Weight', r.castingWeightKg != null
        ? <><b>{r.castingWeightKg} kg</b> {r.weightPrinted ? <span className="text-muted-foreground">(printed)</span> : <span className="text-amber-700">(estimate — weigh one casting)</span>}</>
        : <span className="text-muted-foreground">not found</span>,
        r.castingWeightKg != null && use(onUseWeight, 'Use as input weight'))}
      {row('Material', r.material ? <b>{r.material}{r.materialStandard ? ` (${r.materialStandard})` : ''}</b> : <span className="text-muted-foreground">not found</span>,
        r.material && use(onUseMaterial, 'Find in material master'))}
      {(size.length > 0 || r.machiningAllowanceMm != null || r.patternNo) && row('Blank',
        <>{size.length ? `${size.join(' × ')} mm` : ''}{r.machiningAllowanceMm != null ? ` · allowance ${r.machiningAllowanceMm} mm` : ''}{r.patternNo ? ` · pattern ${r.patternNo}` : ''}</>)}
      {hasRequirements && row('Requirements',
        <span>{[r.heatTreatment && `HT: ${r.heatTreatment}`, ...r.tests.map(t => t.detail || t.test), ...r.notes].filter(Boolean).join(' · ')}</span>,
        use(onUseRequirements, 'Add to description'))}
    </div>
  )
}
