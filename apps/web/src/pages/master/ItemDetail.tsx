import { DataTable } from '@/components/shared/DataTable'
import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  FileCode, Boxes, ClipboardCheck, History, Download,
  FileUp, Ruler, GitBranch, Cpu, CheckCircle2, Circle, ChevronRight,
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
import { toast } from '@/components/ui/use-toast'
import { masterApi, engineeringApi, productionApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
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
  const canSeeCosts = usePermissions().can('costing.view')
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const { editing } = useEditMode()
  const tab = searchParams.get('tab') ?? 'details'
  const setTab = (t: string) => {
    const next = new URLSearchParams(searchParams)
    if (t === 'details') next.delete('tab'); else next.set('tab', t)
    setSearchParams(next, { replace: true })
  }

  const { data: item, isLoading } = useQuery({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id!),
    enabled: !!id,
  })

  const { data: ncPrograms = [] , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['item-nc-programs', id],
    queryFn: () => engineeringApi.getNCPrograms({ itemId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: drawings = [] } = useQuery({
    queryKey: ['item-drawings', id],
    queryFn: () => engineeringApi.getDrawings({ itemId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: ppapDocs = [] , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['item-ppap', id],
    queryFn: () => engineeringApi.getPPAPDocuments({ itemId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: workOrders = [] , error: tableReadError2, refetch: retryReadTable2 } = useQuery({
    queryKey: ['item-work-orders', id],
    queryFn: () => productionApi.getWorkOrders({ itemId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: productionAnalytics } = useQuery({
    queryKey: ['item-production-analytics', id],
    queryFn: () => masterApi.getItemProductionAnalytics(id!),
    enabled: !!id,
  })
  const analyticsSummary = (productionAnalytics as any)?.summary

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
    mutationFn: ({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, weightKg, rawMaterialId, handlingCharge, hsnCode, startFrom, boughtPricePerPiece, ...d }: ItemFormData) => masterApi.updateItem(id!, {
      ...d,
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
      {/* Make this part ready: drawing → details → dimensions → approvals → routing → NC → released */}
      {id && <ItemReadiness itemId={id} onOpenTab={setTab} />}
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[{ label: 'Master Data' }, { label: 'Items', href: '/master/items' }, { label: (item as any)?.name ?? '' }]}
          title={(item as any)?.name ?? ''}
          badges={<>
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
          subtitle={<>
            Item code <span className="font-mono text-foreground">{(item as any)?.code ?? ''}</span>
            {(item as any)?.customerPartNo && <> · Customer part <span className="font-mono text-foreground">{(item as any).customerPartNo}</span></>}
            {(item as any)?.drawingNo && <> · Drawing <span className="font-mono text-foreground">{(item as any).drawingNo}</span></>}
          </>}
          backTo="/master/items"
          // Same order as the engineering flow: drawing → dimensions → material → routing → NC programs
          tabs={[
            { value: 'details', label: 'Details' }, { value: 'drawings', label: 'Drawings' },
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
                  <FormField label="Code">
                    <Input value={(item as any)?.code ?? ''} disabled readOnly className="font-mono" />
                  </FormField>
                  <FormField label="Name" required error={itemErrors.name?.message}>
                    <Input {...regItem('name')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Category" error={itemErrors.category?.message}>
                    <Input {...regItem('category')} placeholder="MACHINED_PART" className={EDITABLE} />
                  </FormField>
                  <FormField label="Unit" error={itemErrors.unit?.message}>
                    <Input {...regItem('unit')} className={EDITABLE} />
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
                  <FormField label="Customer" required={(item as any)?.itemType === 'JOB_WORK'} error={itemErrors.customerId?.message}>
                    <Controller
                      name="customerId"
                      control={ctrlItem}
                      render={({ field }) => (
                        <CustomerCombobox addNew value={field.value} onChange={field.onChange} placeholder={(item as any)?.itemType === 'JOB_WORK' ? 'Select the customer…' : 'Link to customer (optional)…'} />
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
                </form>
              </CardContent>
            ) : (
            <CardContent className="grid grid-cols-2 gap-x-8 gap-y-4">
              <div>
                <p className="text-sm text-muted-foreground">Code</p>
                <p className="font-mono font-medium">{(item as any)?.code}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Item type</p>
                <p className="font-medium">{(item as any)?.itemType === 'JOB_WORK' ? 'Job work (customer-supplied material)' : 'In-house'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Name</p>
                <p className="font-medium">{(item as any)?.name}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Category</p>
                <p>{(item as any)?.category || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Unit</p>
                <p>{(item as any)?.unit}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Drawing No.</p>
                <p className="font-mono">{(item as any)?.drawingNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Material Spec</p>
                <p>{(item as any)?.materialSpec || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer</p>
                <p>{(item as any)?.customer?.name || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Starts from</p>
                <p>
                  {{ BAR: 'Bar (cut in-house)', BOUGHT: 'Casting / bought part', CUSTOMER: "Customer's part" }[(item as any)?.startFrom as 'BAR'] ?? 'Not set'}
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
                <p className="text-sm text-muted-foreground">HSN code</p>
                <p className="font-mono">{(item as any)?.hsnCode || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer Part No.</p>
                <p className="font-mono">{(item as any)?.customerPartNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <StatusBadge status={(item as any)?.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </div>
              <div className="col-span-2 grid grid-cols-2 gap-x-8 gap-y-3 rounded-md border bg-muted/20 p-3 md:grid-cols-4">
                <div>
                  <p className="text-sm text-muted-foreground">Raw material</p>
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
            </CardContent>
            )}
          </Card>
        </TabsContent>

        {/* ── Routing (kept mounted so unsaved step changes survive switching tabs) ── */}
        <TabsContent value="routing" forceMount className="mt-4 data-[state=inactive]:hidden">
          {id && <ItemRoutingPanel itemId={id} itemCode={(item as any)?.code ?? 'ITEM'} />}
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
          {id && <ItemDimensionsPanel itemId={id} onGoToDrawings={() => setTab('drawings')} />}
        </TabsContent>

        {/* ── NC Programs ─────────────────────────────────────── */}
        <TabsContent value="nc-programs" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCode className="h-5 w-5" />
                NC Programs
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(ncPrograms as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <FileCode className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No NC programs linked to this item.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-item-detail-detail-1" data={(ncPrograms as any[]) ?? []} columns={[
                      {
                          id: 'programNo', header: "Program No.", accessorFn: (prog, index) => prog?.programNo, cell: ({ row }) => {
                              const prog = row.original;
                              return <div className="py-2 font-mono text-xs font-medium">{prog.programNo}</div>;
                          }
                      },
                      {
                          id: 'machine', header: "Machine", accessorFn: (prog, index) => prog?.machine?.name, cell: ({ row }) => {
                              const prog = row.original;
                              return <div className="py-2">{prog.machine?.name ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'description', header: "Description", accessorFn: (prog, index) => prog?.description, cell: ({ row }) => {
                              const prog = row.original;
                              return <div className="py-2 max-w-xs truncate text-muted-foreground">{prog.description || '—'}</div>;
                          }
                      },
                      {
                          id: 'column3', header: "Current Version", accessorFn: (prog, index) => { const currentVersion = prog?.currentVersion; return `v${currentVersion?.version}`; }, cell: ({ row }) => {
                              const prog = row.original;
                              const currentVersion = prog.currentVersion;
                              const fileUrl = getFileUrl(currentVersion?.filePath);
                              return <div className="py-2 font-mono text-xs">{currentVersion ? `v${currentVersion.version}` : '—'}{fileUrl && (<a href={fileUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex text-primary hover:underline">
                                                    <Download className="h-3.5 w-3.5"/>
                                                  </a>)}</div>;
                          }
                      },
                      {
                          id: 'createdAt', header: "Created", accessorFn: (prog, index) => prog?.createdAt, cell: ({ row }) => {
                              const prog = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(prog.createdAt)}</div>;
                          }
                      },
                      {
                          id: 'isActive', header: "Status", accessorFn: (prog, index) => prog?.isActive ? 'Active' : 'Inactive', cell: ({ row }) => {
                              const prog = row.original;
                              return <div className="py-2"><Badge variant={prog.isActive ? 'outline' : 'secondary'}>
                                                  {prog.isActive ? 'Active' : 'Inactive'}
                                                </Badge></div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── PPAP ────────────────────────────────────────────── */}
        <TabsContent value="ppap" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardCheck className="h-5 w-5" />
                PPAP Documents
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(ppapDocs as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <ClipboardCheck className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No PPAP documents on file for this item.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-master-item-detail-detail-2" data={(ppapDocs as any[]) ?? []} columns={[
                      {
                          id: 'docType', header: "Document Type", accessorFn: (doc, index) => doc?.docType, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2 font-medium">{doc.docType}</div>;
                          }
                      },
                      {
                          id: 'customer', header: "Customer", accessorFn: (doc, index) => doc?.customer?.name, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2 text-muted-foreground">{doc.customer?.name ?? '-'}</div>;
                          }
                      },
                      {
                          id: 'submittedAt', header: "Submitted", accessorFn: (doc, index) => doc?.submittedAt, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(doc.submittedAt) || '—'}</div>;
                          }
                      },
                      {
                          id: 'approvedAt', header: "Approved", accessorFn: (doc, index) => doc?.approvedAt, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(doc.approvedAt) || '—'}</div>;
                          }
                      },
                      {
                          id: 'status', header: "Status", accessorFn: (doc, index) => doc?.status, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2"><StatusBadge status={doc.status}/></div>;
                          }
                      },
                      {
                          id: 'notes', header: "Notes", accessorFn: (doc, index) => doc?.notes, cell: ({ row }) => {
                              const doc = row.original;
                              return <div className="py-2 max-w-xs truncate text-muted-foreground">{doc.notes || '—'}</div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Production History ──────────────────────────────── */}
        <TabsContent value="history" className="mt-4">
          {analyticsSummary && (
            <div className="mb-4 grid gap-4 sm:grid-cols-4">
              <Card><CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Total Work Orders</p>
                <p className="mt-1 text-2xl font-bold">{analyticsSummary.total ?? 0}</p>
              </CardContent></Card>
              <Card><CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Total Qty Ordered</p>
                <p className="mt-1 text-2xl font-bold">{Number(analyticsSummary.totalQty ?? 0).toLocaleString()}</p>
              </CardContent></Card>
              <Card><CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Completed</p>
                <p className="mt-1 text-2xl font-bold">{Number(analyticsSummary.totalCompleted ?? 0).toLocaleString()}</p>
              </CardContent></Card>
              <Card><CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Yield Rate</p>
                <p className={`mt-1 text-2xl font-bold ${Number(analyticsSummary.yieldRate) < 90 ? 'text-destructive' : 'text-green-600'}`}>
                  {analyticsSummary.yieldRate != null ? `${Number(analyticsSummary.yieldRate).toFixed(1)}%` : '—'}
                </p>
              </CardContent></Card>
            </div>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="h-5 w-5" />
                Production History
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(workOrders as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <History className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No work orders found for this item.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError2 ? String(tableReadError2) : undefined} onRetry={() => { void retryReadTable2() }} tableId="pages-master-item-detail-detail-3" data={(workOrders as any[]) ?? []} columns={[
                      {
                          id: 'woNo', header: "WO No.", accessorFn: (wo, index) => wo?.woNo, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 font-mono text-xs font-medium">{wo.woNo}</div>;
                          }
                      },
                      {
                          id: 'salesOrder', header: "Sales Order", accessorFn: (wo, index) => wo?.salesOrder?.soNo ?? (wo?.soId ? wo?.soId?.slice(0, 8) + '…' : '—'), cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 font-mono text-xs text-muted-foreground">{wo.salesOrder?.soNo ?? (wo.soId ? wo.soId.slice(0, 8) + '…' : '—')}</div>;
                          }
                      },
                      {
                          id: 'qty', header: "Qty Ordered", accessorFn: (wo, index) => Number(wo?.qty), meta: { filterType: 'number' }, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 text-right">{Number(wo.qty).toLocaleString()}</div>;
                          }
                      },
                      {
                          id: 'qtyCompleted', header: "Qty Completed", accessorFn: (wo, index) => Number(wo?.qtyCompleted), meta: { filterType: 'number' }, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 text-right">{Number(wo.qtyCompleted).toLocaleString()}</div>;
                          }
                      },
                      {
                          id: 'qtyRejected', header: "Qty Rejected", accessorFn: (wo, index) => Number(wo?.qtyRejected), meta: { filterType: 'number' }, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 text-right text-destructive">{Number(wo.qtyRejected) > 0 ? Number(wo.qtyRejected).toLocaleString() : '—'}</div>;
                          }
                      },
                      {
                          id: 'priority', header: "Priority", accessorFn: (wo, index) => wo?.priority, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2"><StatusBadge status={wo.priority}/></div>;
                          }
                      },
                      {
                          id: 'dueDate', header: "Due Date", accessorFn: (wo, index) => wo?.dueDate, meta: { filterType: 'date' }, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(wo.dueDate)}</div>;
                          }
                      },
                      {
                          id: 'status', header: "Status", accessorFn: (wo, index) => wo?.status, cell: ({ row }) => {
                              const wo = row.original;
                              return <div className="py-2"><StatusBadge status={wo.status}/></div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

    </div>
  )
}
