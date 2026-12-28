import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CircleDot, FileUp, Sparkles, AlertTriangle, X, Star } from 'lucide-react'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { FormPage } from '@/components/shared/FormPage'
import { FormSection } from './ui/FormSection'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi, engineeringApi, ballooningApi, runAiJob, type ModelGeometry } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { ItemExtraFields, DuplicateItemWarning, extraPayload } from './ItemExtraFields'
import { MODEL_3D_ACCEPT, DRAWING_ACCEPT } from '@/components/shared/UploadDrawingDialog'
import { BalloonedChip, BalloonedDrawingPicker, useCanUseBallooned, type BalloonedPick } from '@/components/shared/BalloonedDrawingPicker'
import type { CastingReading } from '@/types'
import { findRawMaterial } from '@/lib/materialMatch'
import { apiMessage } from '@/lib/errors'
import { CastingReadingPanel, FileSlot } from './itemForm/ItemFormParts'
import { itemCommercialSchema, itemCoreSchema, itemMaterialSchema } from './itemDetail/itemSchema'

// New item: the shared groups (itemDetail/itemSchema.ts) plus what only exists at creation — the type, an optional code
// and the drawing revision. A new item is always active, so the core group's isActive is left out.
const schema = itemCoreSchema.omit({ isActive: true }).merge(itemMaterialSchema).merge(itemCommercialSchema).extend({
  itemType: z.enum(['IN_HOUSE', 'JOB_WORK'], { errorMap: () => ({ message: 'Choose In-house or Job work' }) }),
  revision: z.string().optional(),
  // Our part code: typed, or empty → numbered automatically (GJ-101… job work, GJ-1001… in-house)
  code: z.string().max(50, 'At most 50 characters').regex(/^$|^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/, 'Use letters, digits, space, - _ . /').optional(),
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

const errText = (e: any): string => e?.response?.data?.message ?? e?.message ?? 'Unknown error'

const PART_TYPE_LABEL: Record<string, string> = {
  TURNED: 'Turned part', PRISMATIC: 'Milled / prismatic part', TURN_MILL: 'Turn-mill part', CASTING: 'Machined casting', FORGING: 'Machined forging', SHEET_METAL: 'Sheet metal part', OTHER: 'Part',
}

/** New item (drawing-first). An existing item is edited on its own page (ItemDetail, ?mode=edit). */
const AUTO_READ_KEY = 'item-auto-read'

/** Units an item is counted in (picked, not typed) */
export const ITEM_UNITS = [
  { code: 'PCS', label: 'pieces' }, { code: 'NOS', label: 'numbers' }, { code: 'SET', label: 'sets' }, { code: 'PAIR', label: 'pairs' },
  { code: 'KG', label: 'kilograms' }, { code: 'G', label: 'grams' }, { code: 'MTR', label: 'metres' }, { code: 'MM', label: 'millimetres' },
  { code: 'LTR', label: 'litres' }, { code: 'BOX', label: 'boxes' },
]

export default function ItemForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  // Drawing-first item creation
  const [drawingFile, setDrawingFile] = useState<File | null>(null)
  const [analysis, setAnalysis] = useState<DrawingAnalysis | null>(null)
  // A drawing from the Ballooning module used instead of a file: its file, dimensions and balloons come over as they are
  const canBallooned = useCanUseBallooned()
  const [ballooned, setBallooned] = useState<BalloonedPick | null>(null)
  const [picking, setPicking] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [size, setSize] = useState('')
  // Read the drawing as soon as it is chosen — the person can switch that off; remembered
  const [autoRead, setAutoRead] = useState(() => localStorage.getItem(AUTO_READ_KEY) !== 'off')
  // The supporting files the last reading used: others added since are offered to be read with it
  const [readWith, setReadWith] = useState<{ casting: File | null; model: File | null }>({ casting: null, model: null })
  // Supporting files attached to the new item (not read by AI, never its primary drawing)
  const [modelFile, setModelFile] = useState<File | null>(null)
  const [castingFile, setCastingFile] = useState<File | null>(null)
  // Casting drawing: its own number + revision (never made up) and what the AI read from it
  const [castingNo, setCastingNo] = useState('')
  const [castingRev, setCastingRev] = useState('A')
  const [casting, setCasting] = useState<CastingReading | null>(null)
  // What the 3D model measures (read together with the drawing)
  const [modelGeom, setModelGeom] = useState<ModelGeometry | null>(null)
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
  // The code the item will get is shown filled in (not a grey hint): the user sees it is made for them, or types their own
  const suggested = useQuery({ queryKey: ['next-item-code', itemType], enabled: !!itemType, staleTime: 0, queryFn: () => masterApi.getNextItemCode(itemType as 'IN_HOUSE' | 'JOB_WORK') })
  const codeNow = watch('code') ?? ''
  const [codeTouched, setCodeTouched] = useState(false)
  const autoCode = suggested.data?.code ?? ''
  const isAutoCode = !!autoCode && (!codeTouched || codeNow === autoCode)
  useEffect(() => { if (autoCode && !codeTouched) setValue('code', autoCode) }, [autoCode, codeTouched, setValue])
  // Cleared by the user: back to the automatic code
  useEffect(() => { if (codeTouched && !codeNow.trim()) setCodeTouched(false) }, [codeTouched, codeNow])
  const customerField = (
    <FormField label="Customer" required={jobWork} error={errors.customerId?.message}>
      <Controller
        name="customerId"
        control={control}
        render={({ field }) => (
          <CustomerCombobox value={field.value} onChange={field.onChange} placeholder={jobWork ? 'Select the customer…' : 'Select customer (optional)'} addNew />
        )}
      />
    </FormField>
  )

  /**
   * "Read with AI": first what the supporting files say (casting drawing by AI, 3D model measured — side by side),
   * then the drawing, read with that as supporting data. Nothing is read until the user asks.
   */
  const analyzeMutation = useMutation({
    mutationFn: async (file: File) => {
      setElapsed(0)
      const used = { casting: castingFile, model: modelFile }
      const castingReadable = !!castingFile && /\.(pdf|png|jpe?g|gif|webp)$/i.test(castingFile.name)
      // Every model is sent to be measured: one that cannot be read comes back with what to export instead
      const modelReadable = !!modelFile && !/\.zip$/i.test(modelFile.name)
      const [castingRes, modelRes] = await Promise.allSettled([
        castingReadable ? runAiJob<{ fileName: string; reading: CastingReading }>(() => engineeringApi.readCastingDrawing(castingFile!), () => {}) : Promise.resolve(null),
        modelReadable ? engineeringApi.readModel(modelFile!) : Promise.resolve(null),
      ])
      const reading = castingRes.status === 'fulfilled' ? castingRes.value?.reading ?? null : null
      const geom = modelRes.status === 'fulfilled' ? modelRes.value : null
      if (castingRes.status === 'rejected') toast({ title: 'Casting drawing not read', description: errText(castingRes.reason), variant: 'destructive' })
      if (modelRes.status === 'rejected') toast({ title: '3D model not read', description: errText(modelRes.reason), variant: 'destructive' })
      if (reading) applyCasting(reading)
      setModelGeom(geom)
      const support = {
        casting: reading && reading.kind !== 'OTHER' ? {
          kind: reading.kind, drawingNo: reading.drawingNo, material: reading.material, materialStandard: reading.materialStandard,
          castingWeightKg: reading.castingWeightKg, overallLengthMm: reading.overallLengthMm, overallWidthMm: reading.overallWidthMm,
          overallHeightMm: reading.overallHeightMm, machiningAllowanceMm: reading.machiningAllowanceMm, heatTreatment: reading.heatTreatment,
        } : null,
        model: geom,
      }
      const result = await runAiJob<DrawingAnalysis>(() => engineeringApi.analyzeDrawing(file, support), setElapsed)
      setReadWith(used)
      return result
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
      toast({ title: 'Drawing read', description: `${result.extraction.dimensions.length} dimensions found. Check the fields and save.` })
    },
    onError: (e: any) => {
      // The drawing stays attached: read it again, or fill the form by hand and save
      toast({ title: 'Could not read the drawing', description: `${errText(e)} — the drawing stays attached; try again or fill the fields yourself.`, variant: 'destructive' })
    },
  })

  /** What the AI read from the casting / forging drawing: its number and revision; the values are offered below */
  function applyCasting(reading: CastingReading) {
    setCasting(reading)
    if (reading.drawingNo && !castingNo) setCastingNo(reading.drawingNo)
    if (reading.revision) setCastingRev(reading.revision)
    if (reading.kind === 'OTHER') toast({ title: 'The casting file does not look like a casting / forging drawing', description: 'Check the file.', variant: 'destructive' })
  }

  function onPickCasting(file: File | null) {
    setCastingFile(file)
    setCasting(null)
    if (!file) { setCastingNo(''); setCastingRev('A') }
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

  /** The drawing number the new item's drawing will be saved under, and the item that already has it (if any) */
  async function takenDrawingNo(): Promise<string | null> {
    if (!drawingFile) return null
    const no = (getValues('drawingNo')?.trim() || getValues('customerPartNo')?.trim() || '').toLowerCase()
    if (!no) return null
    const found = await engineeringApi.getDrawings({ search: no, pageSize: 20 }).catch(() => null)
    const rows: { drawingNo?: string; item?: { code?: string; name?: string } | null; itemCode?: string; itemName?: string }[] = Array.isArray(found) ? found : found?.items ?? []
    const hit = rows.find(r => (r.drawingNo ?? '').toLowerCase() === no)
    if (!hit) return null
    const owner = hit.item?.code ?? hit.itemCode
    return `Drawing ${hit.drawingNo} already belongs to ${owner ? `${owner} ${hit.item?.name ?? hit.itemName ?? ''}`.trim() : 'another item'}. Give this drawing its own number (for example ${hit.drawingNo}-B), or add the file as a new revision on that item.`
  }

  /** The ballooned drawing chosen: the form starts with what its title block says (only fields not typed yet) */
  const pickBallooned = async (d: BalloonedPick) => {
    setBallooned(d)
    setSize('')
    const fill = (field: keyof FormData, value: string | null | undefined) => {
      if (value && !getValues(field)) setValue(field, value, { shouldValidate: true })
    }
    fill('drawingNo', d.drawingNo)
    fill('name', d.title)
    if (!getValues('revision')) setValue('revision', d.revision || 'A')
    try {
      const { reading } = await ballooningApi.open(d.revId)
      if (!reading) return
      fill('name', reading.title)
      fill('materialSpec', reading.material)
      matchMaterial(reading.material)
      fill('description', reading.description)
      fill('category', reading.partType === 'OTHER' ? null : reading.partType)
      matchCustomer([reading.company])
    } catch { /* the drawing is still used; the fields are filled by hand */ }
  }

  const mutation = useMutation({
    mutationFn: async (d: FormData) => {
      // Checked before anything is saved: a taken number would leave an item without its drawing
      const taken = await takenDrawingNo()
      if (taken) throw new Error(taken)
      // With a drawing upload the Drawing ID becomes that drawing's number (items.drawing_no mirrors the primary
      // drawing); without one it is kept on the item until a drawing is added in the Drawings tab
      const { revision, drawingNo, customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece, ...rest } = d
      // The shown automatic code is not "typed": the server numbers it (normally the same number)
      rest.code = rest.code?.trim() && rest.code.trim() !== autoCode ? rest.code.trim() : undefined
      const item = { ...rest, ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece }) }
      if (ballooned) {
        return engineeringApi.createItemFromBallooned({ item, revisionId: ballooned.revId, drawingNo: drawingNo?.trim() || null, revision: revision?.trim() || null })
      }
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
      // No drawing uploaded: the Drawing ID typed here is kept on the item
      return masterApi.createItem({ ...item, drawingNo: drawingNo?.trim() || null })
    },
    onSuccess: async (res: any) => {
      qc.invalidateQueries({ queryKey: ['items'] })
      const created = res?.item ?? res
      // Drawing not read by AI: it is still the item's primary drawing (dimensions are then entered by hand)
      const revisionId = !analysis && drawingFile && created?.id ? await attachDrawing(created.id, created.code) : res?.revisionId
      if (created?.id) await attachFiles(created.id, revisionId, created.code)
      if (ballooned && res?.item?.id) {
        qc.invalidateQueries({ queryKey: ['ballooning-list'] })
        toast({ title: 'Item created from the ballooned drawing', description: 'Its dimensions and balloons are on the item. Check them, then plan the process.' })
        navigate(`/master/items/${res.item.id}?tab=dimensions`)
      } else if (analysis && res?.item?.id) {
        toast({ title: 'Item created from drawing', description: 'Check the dimensions, then plan the process.' })
        navigate(`/master/items/${res.item.id}?tab=dimensions`)
      } else if (drawingFile && revisionId && created?.id) {
        toast({ title: 'Item saved with its drawing', description: 'Add the dimensions here — by hand or from Excel.' })
        navigate(`/master/items/${created.id}?tab=dimensions`)
      } else {
        toast({ title: 'Item saved' })
        navigate('/master/items')
      }
    },
    onError: (error: unknown) => toast({ title: 'Not saved', description: apiMessage(error) ?? (error as Error)?.message, variant: 'destructive' }),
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
  /** The drawing as the item's primary drawing (no AI reading) → its revision id, or undefined if it failed. */
  async function attachDrawing(itemId: string, itemCode?: string): Promise<string | undefined> {
    const fd = new FormData()
    fd.append('file', drawingFile!)
    fd.append('itemId', itemId)
    fd.append('drawingNo', (getValues('drawingNo')?.trim() || getValues('customerPartNo')?.trim() || itemCode || 'DRAWING').slice(0, 100))
    fd.append('title', (getValues('name') || 'Drawing').slice(0, 300))
    fd.append('drawingType', 'PART')
    fd.append('revision', getValues('revision')?.trim() || 'A')
    fd.append('isPrimary', 'true')
    try {
      const d = await engineeringApi.uploadDrawing(fd)
      return (d.revisions ?? []).find((r: any) => r.isCurrent)?.id
    } catch (e: any) {
      toast({ title: 'Drawing not attached', description: `${errText(e)} — add it in the Drawings tab`, variant: 'destructive' })
      return undefined
    }
  }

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
    if (autoRead && aiReady) analyzeMutation.mutate(file)
  }
  function onToggleAutoRead(on: boolean) {
    setAutoRead(on)
    localStorage.setItem(AUTO_READ_KEY, on ? 'on' : 'off')
  }
  const newFiles = !!analysis && ((!!castingFile && castingFile !== readWith.casting) || (!!modelFile && modelFile !== readWith.model))
  const readSources = ['drawing', castingFile && 'casting drawing', modelFile && '3D model'].filter(Boolean) as string[]
  const sourcesText = readSources.length > 1 ? `${readSources.slice(0, -1).join(', ')} and ${readSources.at(-1)}` : readSources[0]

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
        if (analyzeMutation.isPending) { toast({ title: 'The drawing is still being read', description: 'Save when it has finished.' }); return }
        if (needsSize) return
        if (castingFile && !castingNo.trim()) { toast({ title: 'Enter the casting drawing number', description: 'A drawing keeps its own number — revisions change, the number never does.', variant: 'destructive' }); return }
        mutation.mutate(d)
      })}
      saving={mutation.isPending}
      submitLabel={analysis ? 'Create Item with Drawing' : 'Save'}
      card={false}
    >
          <FormSection title="Item details" hint="Pick the type first: the part code is made for you. Only the type and the name are needed.">
            {/* Type (small, left) and Product name share one row */}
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
              <FormField label="Product name" required error={errors.name?.message} className="md:flex-1">
                <Input {...register('name')} autoComplete="off" placeholder="e.g. Pump shaft" />
              </FormField>
            </div>
            {/* The fields that identify the part, then whose part it is */}
            <FormField label="Part code" hint={!itemType ? 'Choose the item type first — the code is made for you.'
              : isAutoCode ? 'Made for you — this is the code the item gets. Type your own code instead if you have one. It cannot be changed later.'
                : 'Your own code. Clear it to get the automatic one back. It cannot be changed later.'} error={errors.code?.message}>
              <div className="flex items-center gap-2">
                <Input {...register('code', { onChange: () => setCodeTouched(true) })} autoComplete="off" placeholder="Choose the item type first" className="font-mono font-semibold" />
                {isAutoCode && <span className="shrink-0 rounded bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800">Automatic</span>}
              </div>
            </FormField>
            <FormField label="Customer part code" hint="The customer's own part number" error={errors.customerPartNo?.message}>
              <Input {...register('customerPartNo')} placeholder="Customer's own number" />
            </FormField>
            <FormField label="Drawing no." hint="Carried to its drawing when you upload one" error={errors.drawingNo?.message}><Input {...register('drawingNo')} placeholder="Drawing number" /></FormField>
            {customerField}
            {(drawingFile || ballooned)
              ? <FormField label="Drawing Revision" error={errors.revision?.message}><Input {...register('revision')} placeholder="A" /></FormField>
              : <FormField label="Material Spec" error={errors.materialSpec?.message}><Input {...register('materialSpec')} placeholder="EN8 / SS304 etc." /></FormField>}
            {(drawingFile || ballooned) && <FormField label="Material Spec" error={errors.materialSpec?.message}><Input {...register('materialSpec')} placeholder="EN8 / SS304 etc." /></FormField>}
            <FormField label="Unit" error={errors.unit?.message}>
              <Select value={watch('unit') || 'PCS'} onValueChange={(v) => setValue('unit', v, { shouldDirty: true })}>
                <SelectTrigger aria-label="Unit"><SelectValue /></SelectTrigger>
                <SelectContent>{ITEM_UNITS.map((u) => <SelectItem key={u.code} value={u.code}>{u.code} — {u.label}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <ItemExtraFields register={register} watch={watch} setValue={setValue} showCost={canSeeCosts} jobWork={itemType === 'JOB_WORK'}
              rawMaterial={matchedMaterial} requireMaterial
              drawingWeights={analysis?.extraction.part.estimatedWeightKg ? [{ label: 'Drawing', weightKg: Math.round(analysis.extraction.part.estimatedWeightKg * 1000) / 1000 }] : []} />
            <DuplicateItemWarning customerPartNo={watch('customerPartNo')} excludeId={undefined} />
            <FormField label="Description" error={errors.description?.message} className="md:col-span-2">
              <Input {...register('description')} placeholder="Brief description…" />
            </FormField>
            <FormField label="Category" hint="Optional grouping, e.g. Shafts" error={errors.category?.message}><Input {...register('category')} placeholder="e.g. Shafts" /></FormField>
          </FormSection>

          <FormSection columns={1} title="Drawing and files" hint="Optional. Attach the customer drawing and, if you have them, the 3D model and casting drawing. Everything is saved with the item.">

          {/* ── Drawing and supporting files, below the fields ───────────── */}
          {(
            <div className="rounded-md border border-dashed p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <FileUp className="h-4 w-4 text-primary" /> Customer drawing
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {aiReady
                      ? 'Attach the drawing (PDF or image). Its dimensions come onto the item; balloon it later only if you need to. If you have a 3D model or casting drawing, attach them below first — they are read together.'
                      : 'Attach the drawing — it is saved with the item. AI drawing reading is not part of your plan; ask SpindleIQ support to switch it on.'}
                  </p>
                </div>
                {drawingFile && !analyzeMutation.isPending && (
                  <Button variant="ghost" size="sm" onClick={() => { setDrawingFile(null); setAnalysis(null); setModelGeom(null) }}>
                    <X className="h-3.5 w-3.5 mr-1" />Remove
                  </Button>
                )}
              </div>

              {drawingFile && <p className="text-sm font-medium">{drawingFile.name}</p>}
              {ballooned && <BalloonedChip drawing={ballooned} onRemove={() => setBallooned(null)} />}
              {aiReady && !drawingFile && !ballooned && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={autoRead} onChange={e => onToggleAutoRead(e.target.checked)} />
                  Read its dimensions with AI as soon as I choose it
                </label>
              )}
              {drawingFile && newFiles && !analyzeMutation.isPending && (
                <Button type="button" variant="outline" size="sm" onClick={() => analyzeMutation.mutate(drawingFile)}>
                  <Sparkles className="mr-1.5 h-4 w-4" />Read again with the new files
                </Button>
              )}
              {analysis && analyzeMutation.isPending && <AiProgress label={`Reading the ${sourcesText}…`} elapsedSec={elapsed} />}

              {!drawingFile && !ballooned && canBallooned && (
                <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
                  <CircleDot className="mr-1.5 h-4 w-4 text-red-600" />Use a ballooned drawing — already read and ballooned, nothing to upload
                </Button>
              )}
              <BalloonedDrawingPicker open={picking} onOpenChange={setPicking} onPick={d => { void pickBallooned(d) }} />
              {!drawingFile && !ballooned && (
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md bg-muted/40 py-4 text-sm text-muted-foreground hover:bg-muted/70">
                  <FileUp className="h-4 w-4" /> Choose drawing file…
                  <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp"
                    onChange={e => onPickFile(e.target.files?.[0])} />
                </label>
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
                  {modelGeom && (
                    <p className="text-xs">
                      <span className="text-muted-foreground">3D model:</span> {modelGeom.sizeMm.x} × {modelGeom.sizeMm.y} × {modelGeom.sizeMm.z} mm
                      {modelGeom.volumeCm3 ? ` · volume ${modelGeom.volumeCm3} cm³` : ''}
                      {modelGeom.diameters.length ? ` · round faces ${modelGeom.diameters.slice(0, 8).map(d => `Ø${d.mm}`).join(', ')}${modelGeom.diameters.length > 8 ? '…' : ''}` : ''}
                    </p>
                  )}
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
            <FileSlot label="3D model (optional)" accept={MODEL_3D_ACCEPT} file={modelFile} onChange={(f) => { setModelFile(f); setModelGeom(null) }}
              hint={aiReady
                ? 'STEP, IGES, Parasolid, NX .prt, SolidWorks .sldprt, Solid Edge, STL or OBJ is measured (size, volume, round faces) when you read with AI, and plans the setups. Creo / Inventor / CATIA: save as STEP first.'
                : 'STEP, IGES, Parasolid, NX .prt, SolidWorks .sldprt, Solid Edge, STL… — kept with the drawing'} />
            <FileSlot label="Casting / forging drawing (optional)" hint={aiReady ? 'PDF or image: read with the drawing — weight, material, number…' : 'PDF, image, DXF or DWG'}
              accept={DRAWING_ACCEPT} file={castingFile} onChange={onPickCasting}>
              {castingFile && (
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <FormField label="Casting drawing no" required className="col-span-2">
                    <Input value={castingNo} onChange={e => setCastingNo(e.target.value)} placeholder="As printed on the drawing" />
                  </FormField>
                  <FormField label="Revision"><Input value={castingRev} onChange={e => setCastingRev(e.target.value)} /></FormField>
                </div>
              )}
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

          {/* ── The choice: read the files with AI, or fill the form by hand (the drawing is saved either way) ── */}
          {drawingFile && !analysis && (
            analyzeMutation.isPending ? (
              <AiProgress label={`Reading the ${sourcesText}…`} elapsedSec={elapsed} />
            ) : (
              <div className="flex flex-col gap-3 rounded-md border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  {aiReady ? (
                    <>
                      <p className="text-sm font-medium">How do you want to fill this item?</p>
                      <p className="text-xs text-muted-foreground">
                        <b>Read with AI</b> uses the {sourcesText} together, for more accurate values. Or fill the fields yourself and press Save —
                        the drawing is kept, and you add its dimensions on the item's Dimensions tab.
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">The drawing is saved with the item. After saving, add its dimensions on the item's Dimensions tab.</p>
                  )}
                </div>
                {aiReady && (
                  <Button type="button" className="shrink-0" onClick={() => analyzeMutation.mutate(drawingFile)}>
                    <Sparkles className="mr-1.5 h-4 w-4" />Read with AI
                  </Button>
                )}
              </div>
            )
          )}

          </FormSection>
    </FormPage>
  )
}
