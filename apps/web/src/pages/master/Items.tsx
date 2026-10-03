import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal, FileUp, Sparkles, AlertTriangle, X, Star } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi, engineeringApi, runAiJob } from '@/lib/api'
import type { Item } from '@/types'
import { ItemExtraFields, DuplicateItemWarning, extraPayload } from './ItemExtraFields'

const schema = z.object({
  code: z.string().min(1, 'Required'),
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
})

type FormData = z.infer<typeof schema>

/** Result of POST /engineering/drawings/analyze (see ai.service drawingExtractionZ) */
type DrawingAnalysis = {
  fileName: string
  method: 'AI' | 'TEXT'
  /** v2 pipeline run (review flags, provider / prompt version) — sent back on create */
  runId?: string | null
  extraction: {
    titleBlock: { title: string | null; drawingNo: string | null; partNumber: string | null; revision: string | null; customer: string | null; company: string | null }
    part: { partType: string; description: string; material: string | null; stockSuggestion: string | null }
    sizeTable: { isParametric: boolean; columns: string[]; rows: Array<{ size: string; itemCode: string | null }> }
    dimensions: Array<{ markedSpecial: boolean; appliesToSizes: string[] }>
    warnings: string[]
  }
}

const PART_TYPE_LABEL: Record<string, string> = {
  TURNED: 'Turned part', PRISMATIC: 'Milled / prismatic part', TURN_MILL: 'Turn-mill part', CASTING: 'Machined casting', FORGING: 'Machined forging', SHEET_METAL: 'Sheet metal part', OTHER: 'Part',
}

export default function Items() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Item | null>(null)

  // Drawing-first item creation
  const [drawingFile, setDrawingFile] = useState<File | null>(null)
  const [analysis, setAnalysis] = useState<DrawingAnalysis | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [size, setSize] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['items', page, search],
    queryFn: () => masterApi.getItems({ page, limit: 20, search }),
  })

  const { data: aiStatus } = useQuery({ queryKey: ['ai-status'], queryFn: engineeringApi.getAiStatus, staleTime: 60_000 })
  const aiReady = (aiStatus as any)?.configured === true

  const { register, handleSubmit, reset, control, setValue, getValues, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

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
      fill('code', tb.partNumber ?? tb.drawingNo)
      fill('materialSpec', part.material)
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

  const mutation = useMutation({
    mutationFn: async (d: FormData) => {
      // items.drawing_no mirrors the item's primary drawing, so it is never saved on the item itself:
      // with a drawing upload it becomes that drawing's number; otherwise drawings are added in the Drawings tab
      const { revision, drawingNo, customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, ...rest } = d
      const item = { ...rest, ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg }) }
      if (editing) return masterApi.updateItem(editing.id, item)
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
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ['items'] })
      setModalOpen(false)
      if (!editing && analysis && res?.item?.id) {
        toast({ title: 'Item created from drawing', description: 'Review the dimensions, then plan the process.' })
        navigate(`/master/items/${res.item.id}?tab=drawings`)
      } else {
        toast({ title: 'Item saved' })
      }
      closeModal()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  /** Table drawings: the size row gives the item code (SAP / part no.) and completes the name. */
  function chooseSize(value: string, a: DrawingAnalysis | null = analysis) {
    setSize(value)
    const row = a?.extraction.sizeTable.rows.find(r => r.size === value)
    if (!row) return
    if (row.itemCode) setValue('code', row.itemCode, { shouldValidate: true })
    const title = a?.extraction.titleBlock.title
    if (title) setValue('name', `${title} ${row.size}`.slice(0, 255), { shouldValidate: true })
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

  function closeModal() {
    setModalOpen(false)
    setDrawingFile(null)
    setAnalysis(null)
    setSize('')
    reset()
  }

  function openNew() {
    setEditing(null)
    setDrawingFile(null)
    setAnalysis(null)
    reset({ unit: 'PCS' })
    setModalOpen(true)
  }

  async function openEdit(row: Item) {
    let item: Item = row
    try { item = await masterApi.getItem(row.id) } catch { /* fall back to the list row */ }
    const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
    setEditing(item)
    setAnalysis(null)
    reset({
      code: item.code,
      name: item.name,
      category: item.category,
      drawingNo: item.drawingNo,
      materialSpec: item.materialSpec,
      unit: item.unit,
      customerId: item.customerId,
      customerPartNo: s(item.customerPartNo),
      stockShape: s(item.stockShape),
      stockSizeMm: s(item.stockSizeMm),
      stockWidthMm: s(item.stockWidthMm),
      stockLengthMm: s(item.stockLengthMm),
      stockWeightKg: s(item.stockWeightKg),
    })
    setModalOpen(true)
  }

  function onPickFile(file: File | undefined) {
    if (!file) return
    setDrawingFile(file)
    setAnalysis(null)
    analyzeMutation.mutate(file)
  }

  const columns: ColumnDef<Item>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'drawingNo', header: 'Drawing No', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'materialSpec', header: 'Material Spec', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'customerPartNo', header: 'Customer Part No', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      accessorKey: 'status', header: 'Status',
      // Only RELEASED items can be quoted / produced
      cell: ({ getValue }) => <StatusBadge status={(getValue() as string) === 'RELEASED' ? 'RELEASED' : 'DRAFT'} />,
    },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || '-' },
    { accessorKey: 'isActive', header: 'Active', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/master/items/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openEdit(row.original)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  const x = analysis?.extraction
  const criticalCount = x?.dimensions.filter(d => d.markedSpecial).length ?? 0
  const sizeRows = x?.sizeTable?.isParametric ? x.sizeTable.rows : []
  const needsSize = !editing && sizeRows.length > 1 && !size

  return (
    <div>
      <PageHeader
        title="Items"
        description="Manage parts and items master data"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Items' }]}
        actions={<Button onClick={openNew}><Plus className="mr-2 h-4 w-4" />New Item</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search items..."
        onRowClick={(row) => navigate(`/master/items/${row.id}`)}
      />
      <Modal open={modalOpen} onOpenChange={(v) => { if (!v) closeModal() }} title={editing ? 'Edit Item' : 'New Item'} size="lg"
        footer={<>
          <Button variant="outline" onClick={closeModal}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending || analyzeMutation.isPending || needsSize}
            title={needsSize ? 'Choose the size first' : undefined}>
            {mutation.isPending ? 'Saving...' : analysis && !editing ? 'Create Item with Drawing' : 'Save'}
          </Button>
        </>}
      >
        <div className="space-y-4">
          {/* ── Drawing first ───────────────────────────────────────── */}
          {!editing && (
            <div className="rounded-md border border-dashed p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-purple-600" /> Start from the drawing
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {aiReady
                      ? 'Upload the customer drawing (PDF or image). AI reads the title block and every dimension and fills this form.'
                      : 'Upload the drawing PDF to attach it and read its text. Add ANTHROPIC_API_KEY on the server for full AI reading.'}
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

          <form className="grid grid-cols-2 gap-4">
            <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="ITEM-001" /></FormField>
            <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
            <FormField label="Category" error={errors.category?.message}><Input {...register('category')} placeholder="MACHINED_PART" /></FormField>
            <FormField label="Unit" error={errors.unit?.message}><Input {...register('unit')} defaultValue="PCS" /></FormField>
            {analysis && !editing && (
              <FormField label="Drawing No" error={errors.drawingNo?.message}><Input {...register('drawingNo')} /></FormField>
            )}
            <FormField label="Material Spec" error={errors.materialSpec?.message}><Input {...register('materialSpec')} placeholder="EN8 / SS304 etc." /></FormField>
            {analysis && !editing && (
              <FormField label="Drawing Revision" error={errors.revision?.message}><Input {...register('revision')} placeholder="A" /></FormField>
            )}
            <ItemExtraFields register={register} watch={watch} setValue={setValue} />
            <DuplicateItemWarning code={watch('code')} customerPartNo={watch('customerPartNo')} excludeId={editing?.id} />
            <FormField label="Customer" error={errors.customerId?.message} className={analysis && !editing ? '' : 'col-span-2'}>
              <Controller
                name="customerId"
                control={control}
                render={({ field }) => (
                  <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Link to customer (optional)..." />
                )}
              />
            </FormField>
            {!editing && (
              <FormField label="Description" error={errors.description?.message} className="col-span-2">
                <Input {...register('description')} placeholder="Brief description…" />
              </FormField>
            )}
          </form>
        </div>
      </Modal>
    </div>
  )
}
