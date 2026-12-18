import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  
  
} from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ITEM_UNITS } from './ItemForm'
import { masterApi, engineeringApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { ItemRoutingPanel } from './ItemRoutingPanel'
import { ItemReadiness } from '@/components/engineering/ItemReadiness'
import { ItemDrawingFiles } from './ItemDrawingFiles'
import { ItemDimensionsPanel } from './ItemDimensionsPanel'
import { ItemBomPanel } from './ItemBomPanel'
import { ItemPieceCost } from './ItemPieceCost'
import { usePermissions } from '@/hooks/usePermissions'
import { useEditMode, useEditSection, EDITABLE } from '@/components/shared/EditMode'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
import { ItemExtraFields, DuplicateItemWarning, extraPayload, STOCK_SHAPE_LABEL, ScrapSummary, type DrawingWeight } from './ItemExtraFields'
import { ItemReleaseBar, DrawingConflictsCard } from './ItemQualityCards'
import { ItemPhotoPanel } from '@/components/master/ItemPhotos'
import { ItemManufacturing } from './itemDetail/ItemManufacturing'
import { showsInline } from '@/lib/itemWorkspace'
import { ItemNcPrograms, ItemPpapDocuments, ItemProductionHistory } from './itemDetail/ItemRecordTabs'

// ── Item edit schema ──────────────────────────────────────────────────────────

const itemSchema = z.object({
  name: z.string().min(1, 'Required'),
  category: z.string().optional(),
  materialSpec: z.string().optional(),
  weightKg: z.string().optional(),
  unit: z.string().default('PCS'),
  customerId: z.string().optional(),
  description: z.string().optional(),
  isActive: z.boolean().default(true),
  customerPartNo: z.string().optional(),
  drawingNo: z.string().optional(),
  stockShape: z.string().optional(),
  stockSizeMm: z.string().optional(),
  stockWidthMm: z.string().optional(),
  stockLengthMm: z.string().optional(),
  stockWeightKg: z.string().optional(),
  rawMaterialId: z.string().optional(),
  handlingCharge: z.string().optional(),
  hsnCode: z.string().optional(),
  startFrom: z.string().optional(),
  boughtPricePerPiece: z.string().optional(),
})
type ItemFormData = z.infer<typeof itemSchema>

/**
 * Item page: opens in VIEW mode. The sticky top bar (name, code, status, tabs, Edit ↔ View, Save) stays visible
 * while scrolling; "Edit" unlocks every tab, the one "Save" saves all changed tabs.
 */
export default function ItemDetail() {
  return (
    <DetailPage>
      <ItemDetailPage />
    </DetailPage>
  )
}

function ItemDetailPage() {
  // Piece cost shows prices and rates: only for roles that may see costs
  const perms = usePermissions()
  const canSeeCosts = perms.can('costing.view')
  const { id = '' } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const { editing } = useEditMode()
  const tab = searchParams.get('tab') ?? 'details'
  // The Manufacturing workspace holds the routing / dimensions editors inline: this page then leaves out its own
  // hidden copy of the same editor, so one editor is never mounted twice
  const rawStep = searchParams.get('step')
  const inlineRouting = showsInline(tab, rawStep, 'routing')
  const inlineDims = showsInline(tab, rawStep, 'drawing')
  const setTab = (t: string) => {
    const next = new URLSearchParams(searchParams)
    if (t === 'details') next.delete('tab'); else next.set('tab', t)
    setSearchParams(next, { replace: true })
  }

  const { data: item, isLoading } = useQuery({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id),
    enabled: !!id,
  })

  // Part weights read from the item's drawings (offered next to the input / finish weight)
  const drawingWeights: DrawingWeight[] = ((item as any)?.drawings ?? [])
    .filter((d: any) => Number(d.weightKg) > 0)
    .map((d: any) => ({ label: `Drawing ${d.drawingNo}`, weightKg: Math.round(Number(d.weightKg) * 1000) / 1000 }))

  // ── Details: edited in place (edit mode), saved with the page's Save ─────

  const {
    register: regItem,
    handleSubmit: handleItem,
    reset: resetItem,
    control: ctrlItem,
    watch: watchItem,
    setValue: setItemValue,
    formState: { errors: itemErrors, isDirty: detailsDirty },
  } = useForm<ItemFormData>({ resolver: zodResolver(itemSchema) })

  const hasPrimaryDrawing = !!(item as any)?.drawings?.some((d: any) => d.isPrimary)
  const itemValues = (it: any): ItemFormData => ({
    name: it.name ?? '',
    category: it.category ?? '',
    materialSpec: it.materialSpec ?? '',
    weightKg: it.weightKg != null ? String(Number(it.weightKg)) : '',
    unit: it.unit ?? 'PCS',
    customerId: it.customerId ?? '',
    description: it.description ?? '',
    isActive: it.isActive ?? true,
    customerPartNo: it.customerPartNo ?? '',
    drawingNo: it.drawingNo ?? '',
    stockShape: it.stockShape ?? '',
    stockSizeMm: it.stockSizeMm ?? '',
    stockWidthMm: it.stockWidthMm ?? '',
    stockLengthMm: it.stockLengthMm ?? '',
    stockWeightKg: it.stockWeightKg != null ? String(Number(it.stockWeightKg)) : '',
    rawMaterialId: it.rawMaterialId ?? it.rawMaterial?.id ?? '',
    handlingCharge: it.handlingCharge != null ? String(Number(it.handlingCharge)) : '',
    hsnCode: it.hsnCode ?? '',
    startFrom: it.startFrom ?? '',
    boughtPricePerPiece: it.boughtPricePerPiece != null ? String(Number(it.boughtPricePerPiece)) : (it.boughtPricePerPiece === null ? '' : undefined),
  })
  // The form follows the saved item; fields you changed and haven't saved are kept (e.g. after taking a value
  // over from "Drawing vs Item", the other fields update without losing your edits)
  useEffect(() => {
    if (item) resetItem(itemValues(item), detailsDirty ? { keepDirtyValues: true } : undefined)
  }, [item, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateItemMutation = useMutation({
    mutationFn: ({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece, drawingNo, ...d }: ItemFormData) => masterApi.updateItem(id, {
      ...d,
      // With a primary drawing the Drawing ID is that drawing's number (Drawings tab)
      ...(hasPrimaryDrawing ? {} : { drawingNo: drawingNo?.trim() || null }),
      ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item', id] })
      qc.invalidateQueries({ queryKey: ['items'] })
    },
  })

  useEditSection('details', detailsDirty, {
    save: () => new Promise<void>((resolve, reject) => {
      handleItem(
        async d => {
          try { await updateItemMutation.mutateAsync(d); resetItem(d); resolve() } catch (e) { reject(e) }
        },
        () => { setTab('details'); reject(new Error('Check the highlighted fields on the Details tab')) },
      )()
    }),
    discard: () => { if (item) resetItem(itemValues(item)) },
  })

  // ─────────────────────────────────────────────────────────────────────────

  if (isLoading) return <MachineLoader label="Loading item..." />

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[{ label: 'Master Data' }, { label: 'Items', href: '/master/items' }, { label: (item as any)?.name ?? '' }]}
          // The codes the shop talks in, each with a small label above it; the part name under them
          title={<span className="flex flex-wrap items-end gap-x-6 gap-y-1">
            {([['Part code', (item as any)?.code], ['Customer part code', (item as any)?.customerPartNo], ['Drawing no.', (item as any)?.drawingNo]] as const)
              .filter(([, v]) => v)
              .map(([label, v]) => (
                <span key={label} className="flex flex-col leading-tight">
                  <span className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
                  <span className="font-mono text-lg font-bold">{v}</span>
                </span>
              ))}
          </span>}
          badges={<>
            {/* Make this part ready: a small ring (5/7) — click for the steps */}
            {id && <ItemReadiness itemId={id} onOpenTab={setTab} />}
            {(item as any)?.itemType && (
              <Badge variant={(item as any).itemType === 'JOB_WORK' ? 'info' : 'outline'} className="text-xs">
                {(item as any).itemType === 'JOB_WORK' ? 'Job work' : 'In-house'}
              </Badge>
            )}
            {(item as any)?.status && (
              <Badge variant={(item as any).status === 'RELEASED' ? 'success' : 'warning'} className="text-xs">
                {(item as any).status === 'RELEASED' ? 'Released' : 'Draft'}
              </Badge>
            )}
          </>}
          subtitle={<span className="text-sm text-muted-foreground">{(item as any)?.name ?? ''}</span>}
          backTo="/master/items"
          // Same order as the engineering flow: drawing → dimensions → material → routing → NC programs
          tabs={[
            { value: 'details', label: 'Details' }, { value: 'make', label: 'Manufacturing' }, { value: 'drawings', label: 'Drawings' },
            { value: 'dimensions', label: 'Dimensions' }, { value: 'bom', label: 'BOM' },
            { value: 'routing', label: 'Routing' },
            ...(canSeeCosts ? [{ value: 'cost', label: 'Piece Cost' }] : []),
            { value: 'nc-programs', label: 'NC Programs' },
            { value: 'ppap', label: 'PPAP' }, { value: 'history', label: 'Production History' },
          ]}
        />

        {item && <div className="mt-4"><ItemReleaseBar item={item as any} /></div>}

        {/* ── Details: read-only in view mode, the fields themselves in edit mode ── */}
        {/* Kept mounted (hidden) so unsaved changes survive switching tabs */}
        <TabsContent value="details" forceMount className="mt-4 space-y-4 data-[state=inactive]:hidden">
          {id && <DrawingConflictsCard itemId={id} />}
          {/* Details beside the part's photos (large; added, made main and removed here) */}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Item Details</CardTitle>
              {editing && <span className="text-xs text-indigo-700">Edit the fields below · saved with <b>Save</b> at the top</span>}
            </CardHeader>
            {editing ? (
              <CardContent>
                <form className="grid grid-cols-2 gap-4" onSubmit={e => e.preventDefault()}>
                  <FormField label="Item type">
                    <Input value={(item as any)?.itemType === 'JOB_WORK' ? 'Job work' : 'In-house'} disabled readOnly />
                  </FormField>
                  <FormField label="Product name" required error={itemErrors.name?.message}>
                    <Input {...regItem('name')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Part code" hint="Fixed once the item is created">
                    <Input value={(item as any)?.code ?? ''} disabled readOnly className="font-mono" />
                  </FormField>
                  <FormField label="Customer part code" hint="The customer's own part number" error={itemErrors.customerPartNo?.message}>
                    <Input {...regItem('customerPartNo')} placeholder="Customer's own number" className={EDITABLE} />
                  </FormField>
                  <FormField label="Drawing no." hint={hasPrimaryDrawing ? 'From the primary drawing — change it in the Drawings tab' : undefined} error={itemErrors.drawingNo?.message}>
                    {hasPrimaryDrawing
                      ? <Input value={(item as any)?.drawingNo ?? ''} disabled readOnly className="font-mono" />
                      : <Input {...regItem('drawingNo')} placeholder="Drawing number" className={`font-mono ${EDITABLE}`} />}
                  </FormField>
                  <FormField label="Customer" required={(item as any)?.itemType === 'JOB_WORK'} error={itemErrors.customerId?.message}>
                    <Controller
                      name="customerId"
                      control={ctrlItem}
                      render={({ field }) => (
                        <CustomerCombobox addNew value={field.value} onChange={field.onChange} placeholder={(item as any)?.itemType === 'JOB_WORK' ? 'Select the customer…' : 'Link to customer (optional)…'} />
                      )}
                    />
                  </FormField>
                  <FormField label="Unit" error={itemErrors.unit?.message}>
                    <Select value={watchItem('unit') || 'PCS'} onValueChange={(v) => setItemValue('unit', v, { shouldDirty: true })}>
                      <SelectTrigger aria-label="Unit" className={EDITABLE}><SelectValue /></SelectTrigger>
                      <SelectContent>{ITEM_UNITS.map((u) => <SelectItem key={u.code} value={u.code}>{u.code} — {u.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Material Spec" error={itemErrors.materialSpec?.message}>
                    <Input {...regItem('materialSpec')} placeholder="EN8 / SS304…" className={EDITABLE} />
                  </FormField>
                  <FormField label="Status" error={itemErrors.isActive?.message}>
                    <Controller
                      name="isActive"
                      control={ctrlItem}
                      render={({ field }) => (
                        <Select value={field.value ? 'true' : 'false'} onValueChange={v => field.onChange(v === 'true')}>
                          <SelectTrigger className={EDITABLE}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="true">Active</SelectItem>
                            <SelectItem value="false">Inactive</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </FormField>
                  <FormField label="Description" error={itemErrors.description?.message} className="col-span-2">
                    <Input {...regItem('description')} placeholder="Brief description…" className={EDITABLE} />
                  </FormField>
                  <ItemExtraFields register={regItem} watch={watchItem} setValue={setItemValue}
                    rawMaterial={(item as any)?.rawMaterial} drawingWeights={drawingWeights} showCost={canSeeCosts}
                    jobWork={(item as any)?.itemType === 'JOB_WORK'} />
                  <DuplicateItemWarning customerPartNo={watchItem('customerPartNo')} excludeId={id} />
                  <FormField label="Category" hint="Optional grouping, e.g. Shafts" error={itemErrors.category?.message}>
                    <Input {...regItem('category')} placeholder="MACHINED_PART" className={EDITABLE} />
                  </FormField>
                </form>
              </CardContent>
            ) : (
            <CardContent className="grid grid-cols-2 gap-x-8 gap-y-4">
              <div>
                <p className="text-sm text-muted-foreground">Product name</p>
                <p className="font-medium">{(item as any)?.name}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Item type</p>
                <p className="font-medium">{(item as any)?.itemType === 'JOB_WORK' ? 'Job work (customer-supplied material)' : 'In-house'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Part code</p>
                <p className="font-mono font-medium">{(item as any)?.code}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer part code</p>
                <p className="font-mono font-medium">{(item as any)?.customerPartNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Drawing no.</p>
                <p className="font-mono font-medium">{(item as any)?.drawingNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer</p>
                <p className="font-medium">{(item as any)?.customer?.name || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Material Spec</p>
                <p>{(item as any)?.materialSpec || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Unit</p>
                <p>{(item as any)?.unit}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Starts from</p>
                <p>
                  {{ BAR: 'Bar (cut in-house)', BOUGHT: 'We buy the item (from a vendor)', CUSTOMER: 'Customer sends the item' }[(item as any)?.startFrom as 'BAR'] ?? 'Not set'}
                  {(item as any)?.startFrom === 'BOUGHT' && canSeeCosts && (
                    <span className="text-muted-foreground"> · {(item as any)?.boughtPricePerPiece != null ? `₹${Number((item as any).boughtPricePerPiece).toFixed(2)} / pc` : 'no purchase price yet'}</span>
                  )}
                </p>
              </div>
              {(item as any)?.itemType === 'JOB_WORK' && canSeeCosts && (
                <div>
                  <p className="text-sm text-muted-foreground">Handling charge</p>
                  <p>{(item as any)?.handlingCharge != null ? `₹${Number((item as any).handlingCharge).toFixed(2)} / pc` : '-'}</p>
                </div>
              )}
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <StatusBadge status={(item as any)?.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </div>
              <div className="col-span-2 grid grid-cols-2 gap-x-8 gap-y-3 rounded-md border bg-muted/20 p-3 md:grid-cols-4">
                <div>
                  <p className="text-sm text-muted-foreground">{(item as any)?.startFrom === 'BAR' || !(item as any)?.startFrom ? 'Raw material' : 'Material grade'}</p>
                  <p>{(item as any)?.rawMaterial ? `${(item as any).rawMaterial.name} (${(item as any).rawMaterial.code})` : '-'}</p>
                  {(item as any)?.stockShape && (
                    <p className="text-xs text-muted-foreground">
                      {STOCK_SHAPE_LABEL[(item as any).stockShape as keyof typeof STOCK_SHAPE_LABEL] ?? (item as any).stockShape}
                      {(item as any).stockSizeMm ? ` ${Number((item as any).stockSizeMm)}${(item as any).stockWidthMm ? ` × ${Number((item as any).stockWidthMm)}` : ''}` : ''}
                      {(item as any).stockLengthMm ? ` × ${Number((item as any).stockLengthMm)} mm` : ''}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Input weight</p>
                  <p>{(item as any)?.stockWeightKg ? `${Number((item as any).stockWeightKg)} kg/pc` : '-'}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Finish weight</p>
                  <p>{(item as any)?.weightKg ? `${Number((item as any).weightKg)} kg/pc` : '-'}</p>
                </div>
                <div className="col-span-2 md:col-span-4">
                  <ScrapSummary input={(item as any)?.stockWeightKg} finish={(item as any)?.weightKg}
                    material={(item as any)?.rawMaterial} showValue={canSeeCosts} />
                </div>
              </div>
              {(item as any)?.description && (
                <div className="col-span-2">
                  <p className="text-sm text-muted-foreground">Description</p>
                  <p className="mt-1 text-sm">{(item as any).description}</p>
                </div>
              )}
              {(item as any)?.category && (
                <div>
                  <p className="text-sm text-muted-foreground">Category</p>
                  <p>{(item as any).category}</p>
                </div>
              )}
            </CardContent>
            )}
          </Card>
          {id && <ItemPhotoPanel itemId={id} canEdit={perms.can('items.edit')} className="lg:sticky lg:top-20" />}
          </div>
        </TabsContent>

        {/* Manufacturing: the part's way from 3D model to release */}
        <TabsContent value="make" className="mt-4">
          {id && <ItemManufacturing itemId={id} itemCode={(item as any)?.code ?? 'ITEM'} onOpenTab={setTab} />}
        </TabsContent>

        {/* ── Routing (kept mounted so unsaved step changes survive switching tabs) ── */}
        <TabsContent value="routing" forceMount className="mt-4 data-[state=inactive]:hidden">
          {id && !inlineRouting && <ItemRoutingPanel itemId={id} itemCode={(item as any)?.code ?? 'ITEM'} />}
        </TabsContent>

        {/* ── BOM ─────────────────────────────────────────────── */}
        {/* Kept mounted (hidden) so unsaved BOM / dimension edits survive switching tabs */}
        {/* ── Piece cost: routing time × rates + material + tooling + outsourcing → cost and suggested price ── */}
        {canSeeCosts && (
          <TabsContent value="cost" className="mt-4">
            {id && <ItemPieceCost itemId={id} onGoToTab={setTab} />}
          </TabsContent>
        )}

        <TabsContent value="bom" forceMount className="mt-4 data-[state=inactive]:hidden">
          {item && <ItemBomPanel item={item as any} />}
        </TabsContent>

        {/* ── Drawings: every drawing and revision (files, primary, approval) ── */}
        <TabsContent value="drawings" className="mt-4">
          {id && <ItemDrawingFiles itemId={id} />}
        </TabsContent>

        {/* ── Dimensions: the primary drawing on top, all its dimensions below ── */}
        <TabsContent value="dimensions" forceMount className="mt-4 data-[state=inactive]:hidden">
          {id && !inlineDims && <ItemDimensionsPanel itemId={id} onGoToDrawings={() => setTab('drawings')} />}
        </TabsContent>

        {/* ── NC Programs ─────────────────────────────────────── */}
        <TabsContent value="nc-programs" className="mt-4">
          {id && <ItemNcPrograms itemId={id} />}
        </TabsContent>

        {/* ── PPAP ────────────────────────────────────────────── */}
        <TabsContent value="ppap" className="mt-4">
          {id && <ItemPpapDocuments itemId={id} />}
        </TabsContent>

        {/* ── Production History ──────────────────────────────── */}
        <TabsContent value="history" className="mt-4">
          {id && <ItemProductionHistory itemId={id} />}
        </TabsContent>
      </Tabs>

    </div>
  )
}
