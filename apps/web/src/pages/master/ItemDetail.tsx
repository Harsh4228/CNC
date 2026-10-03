import { useEffect } from 'react'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  ArrowLeft, FileCode, Boxes, ClipboardCheck, History, Download, ChevronRight as Crumb,
  FileUp, Ruler, GitBranch, Cpu, CheckCircle2, Circle, ChevronRight,
} from 'lucide-react'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi, engineeringApi, productionApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { ItemRoutingPanel } from './ItemRoutingPanel'
import { ItemDrawingFiles } from './ItemDrawingFiles'
import { ItemDimensionsPanel } from './ItemDimensionsPanel'
import { ItemBomPanel } from './ItemBomPanel'
import { EditModeProvider, EditModeActions, EditingPill, useEditMode, useEditSection, EDITABLE } from '@/components/shared/EditMode'
import { ItemExtraFields, DuplicateItemWarning, extraPayload, STOCK_SHAPE_LABEL } from './ItemExtraFields'
import { ItemReleaseBar, DrawingConflictsCard } from './ItemQualityCards'

// ── Item edit schema ──────────────────────────────────────────────────────────

const itemSchema = z.object({
  code: z.string().min(1, 'Required'),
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
})
type ItemFormData = z.infer<typeof itemSchema>

/**
 * Item page: opens in VIEW mode. The sticky top bar (name, code, status, tabs, Edit ↔ View, Save) stays visible
 * while scrolling; "Edit" unlocks every tab, the one "Save" saves all changed tabs.
 */
export default function ItemDetail() {
  // "Edit" in the item list opens the page with ?mode=edit
  const [params] = useSearchParams()
  return (
    <EditModeProvider initialEditing={params.get('mode') === 'edit'}>
      <ItemDetailPage />
    </EditModeProvider>
  )
}

function ItemDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const { editing } = useEditMode()
  const tab = searchParams.get('tab') ?? 'details'
  const setTab = (t: string) => {
    const next = new URLSearchParams(searchParams)
    if (t === 'details') next.delete('tab'); else next.set('tab', t)
    next.delete('mode')
    setSearchParams(next, { replace: true })
  }
  // ?mode=edit is only the way in: once the page is open, the Edit / View button decides
  useEffect(() => {
    if (!searchParams.has('mode')) return
    const next = new URLSearchParams(searchParams)
    next.delete('mode')
    setSearchParams(next, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: item } = useQuery({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id!),
    enabled: !!id,
  })

  const { data: ncPrograms = [] } = useQuery({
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

  const { data: ppapDocs = [] } = useQuery({
    queryKey: ['item-ppap', id],
    queryFn: () => engineeringApi.getPPAPDocuments({ itemId: id }),
    enabled: !!id,
    select: (d: any) => Array.isArray(d) ? d : d?.items ?? [],
  })

  const { data: workOrders = [] } = useQuery({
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
    code: it.code ?? '',
    name: it.name ?? '',
    category: it.category ?? '',
    materialSpec: it.materialSpec ?? '',
    weightKg: it.weightKg != null ? String(it.weightKg) : '',
    unit: it.unit ?? 'PCS',
    customerId: it.customerId ?? '',
    description: it.description ?? '',
    isActive: it.isActive ?? true,
    customerPartNo: it.customerPartNo ?? '',
    stockShape: it.stockShape ?? '',
    stockSizeMm: it.stockSizeMm ?? '',
    stockWidthMm: it.stockWidthMm ?? '',
    stockLengthMm: it.stockLengthMm ?? '',
    stockWeightKg: it.stockWeightKg ?? '',
  })
  // The form follows the saved item; fields you changed and haven't saved are kept (e.g. after taking a value
  // over from "Drawing vs Item", the other fields update without losing your edits)
  useEffect(() => {
    if (item) resetItem(itemValues(item), detailsDirty ? { keepDirtyValues: true } : undefined)
  }, [item, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateItemMutation = useMutation({
    mutationFn: ({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, ...d }: ItemFormData) => masterApi.updateItem(id!, {
      ...d,
      weightKg: d.weightKg ? Number(d.weightKg) : undefined,
      ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg }),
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

  return (
    <div className="space-y-4">
      <nav className="flex items-center gap-1 text-sm text-muted-foreground">
        <span>Master Data</span><Crumb className="h-3.5 w-3.5" />
        <Link to="/master/items" className="hover:text-foreground">Items</Link><Crumb className="h-3.5 w-3.5" />
        <span className="truncate text-foreground">{(item as any)?.name ?? ''}</span>
      </nav>

      <Tabs value={tab} onValueChange={setTab}>
        {/* Sticky under the app's top bar: who / what, the tabs and Edit ↔ View + Save stay in reach while scrolling */}
        {/* Same white bar in both modes; edit mode = indigo line underneath + "Edit mode" badge */}
        <div className={`sticky top-16 z-20 -mx-6 bg-background/95 px-6 pb-2 pt-3 backdrop-blur ${editing ? 'border-b-2 border-indigo-500 shadow-sm' : 'border-b'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-bold">{(item as any)?.name ?? ''}</h1>
                {(item as any)?.status && (
                  <Badge variant={(item as any).status === 'RELEASED' ? 'success' : 'warning'} className="text-xs">
                    {(item as any).status === 'RELEASED' ? 'Released' : 'Draft'}
                  </Badge>
                )}
                <EditingPill />
              </div>
              <p className="text-xs text-muted-foreground">
                Item code <span className="font-mono text-foreground">{(item as any)?.code ?? ''}</span>
                {(item as any)?.customerPartNo && <> · Customer part <span className="font-mono text-foreground">{(item as any).customerPartNo}</span></>}
                {(item as any)?.drawingNo && <> · Drawing <span className="font-mono text-foreground">{(item as any).drawingNo}</span></>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => navigate('/master/items')}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back
              </Button>
              <EditModeActions />
            </div>
          </div>
          {/* Same order as the engineering flow: drawing → dimensions → material → routing → NC programs */}
          <TabsList className="mt-2">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="drawings">Drawings</TabsTrigger>
          <TabsTrigger value="dimensions">Dimensions</TabsTrigger>
          <TabsTrigger value="bom">BOM</TabsTrigger>
          <TabsTrigger value="routing">Routing</TabsTrigger>
          <TabsTrigger value="nc-programs">NC Programs</TabsTrigger>
          <TabsTrigger value="ppap">PPAP</TabsTrigger>
          <TabsTrigger value="history">Production History</TabsTrigger>
          </TabsList>
        </div>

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
                  <FormField label="Code" required error={itemErrors.code?.message}>
                    <Input {...regItem('code')} placeholder="ITEM-001" className={EDITABLE} />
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
                  <FormField label="Weight (kg)" error={itemErrors.weightKg?.message}>
                    <Input {...regItem('weightKg')} type="number" step="0.001" placeholder="0.000" className={EDITABLE} />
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
                  <FormField label="Customer" error={itemErrors.customerId?.message}>
                    <Controller
                      name="customerId"
                      control={ctrlItem}
                      render={({ field }) => (
                        <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Link to customer (optional)…" />
                      )}
                    />
                  </FormField>
                  <FormField label="Description" error={itemErrors.description?.message} className="col-span-2">
                    <Input {...regItem('description')} placeholder="Brief description…" className={EDITABLE} />
                  </FormField>
                  <ItemExtraFields register={regItem} watch={watchItem} setValue={setItemValue} />
                  <DuplicateItemWarning code={watchItem('code')} customerPartNo={watchItem('customerPartNo')} excludeId={id} />
                </form>
              </CardContent>
            ) : (
            <CardContent className="grid grid-cols-2 gap-x-8 gap-y-4">
              <div>
                <p className="text-sm text-muted-foreground">Code</p>
                <p className="font-mono font-medium">{(item as any)?.code}</p>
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
                <p className="text-sm text-muted-foreground">Weight (kg)</p>
                <p>{(item as any)?.weightKg ? Number((item as any).weightKg).toLocaleString() : '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer</p>
                <p>{(item as any)?.customer?.name || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer Part No.</p>
                <p className="font-mono">{(item as any)?.customerPartNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Raw Stock</p>
                <p>
                  {(item as any)?.stockShape
                    ? <>
                      {STOCK_SHAPE_LABEL[(item as any).stockShape as keyof typeof STOCK_SHAPE_LABEL] ?? (item as any).stockShape}
                      {(item as any).stockSizeMm ? ` ${Number((item as any).stockSizeMm)}${(item as any).stockWidthMm ? ` × ${Number((item as any).stockWidthMm)}` : ''}` : ''}
                      {(item as any).stockLengthMm ? ` × ${Number((item as any).stockLengthMm)} mm` : ''}
                      {(item as any).stockWeightKg ? <span className="text-muted-foreground"> · {Number((item as any).stockWeightKg)} kg/pc</span> : null}
                    </>
                    : '-'}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <StatusBadge status={(item as any)?.isActive ? 'ACTIVE' : 'INACTIVE'} />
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
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Program No.</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Machine</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Description</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Current Version</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Created</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(ncPrograms as any[]).map((prog: any) => {
                        const currentVersion = prog.currentVersion
                        const fileUrl = getFileUrl(currentVersion?.filePath)
                        return (
                          <tr key={prog.id}>
                            <td className="py-2 font-mono text-xs font-medium">{prog.programNo}</td>
                            <td className="py-2">{prog.machine?.name ?? '-'}</td>
                            <td className="py-2 max-w-xs truncate text-muted-foreground">{prog.description || '—'}</td>
                            <td className="py-2 font-mono text-xs">
                              {currentVersion ? `v${currentVersion.version}` : '—'}
                              {fileUrl && (
                                <a href={fileUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex text-primary hover:underline">
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </td>
                            <td className="py-2 text-muted-foreground">{formatDate(prog.createdAt)}</td>
                            <td className="py-2">
                              <Badge variant={prog.isActive ? 'outline' : 'secondary'}>
                                {prog.isActive ? 'Active' : 'Inactive'}
                              </Badge>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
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
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Document Type</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Customer</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Submitted</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Approved</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(ppapDocs as any[]).map((doc: any) => (
                        <tr key={doc.id}>
                          <td className="py-2 font-medium">{doc.docType}</td>
                          <td className="py-2 text-muted-foreground">{doc.customer?.name ?? '-'}</td>
                          <td className="py-2 text-muted-foreground">{formatDate(doc.submittedAt) || '—'}</td>
                          <td className="py-2 text-muted-foreground">{formatDate(doc.approvedAt) || '—'}</td>
                          <td className="py-2"><StatusBadge status={doc.status} /></td>
                          <td className="py-2 max-w-xs truncate text-muted-foreground">{doc.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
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
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">WO No.</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Sales Order</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Qty Ordered</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Qty Completed</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Qty Rejected</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Priority</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Due Date</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(workOrders as any[]).map((wo: any) => (
                        <tr key={wo.id}>
                          <td className="py-2 font-mono text-xs font-medium">{wo.woNo}</td>
                          <td className="py-2 font-mono text-xs text-muted-foreground">
                            {wo.salesOrder?.soNo ?? (wo.soId ? wo.soId.slice(0, 8) + '…' : '—')}
                          </td>
                          <td className="py-2 text-right">{Number(wo.qty).toLocaleString()}</td>
                          <td className="py-2 text-right">{Number(wo.qtyCompleted).toLocaleString()}</td>
                          <td className="py-2 text-right text-destructive">
                            {Number(wo.qtyRejected) > 0 ? Number(wo.qtyRejected).toLocaleString() : '—'}
                          </td>
                          <td className="py-2"><StatusBadge status={wo.priority} /></td>
                          <td className="py-2 text-muted-foreground">{formatDate(wo.dueDate)}</td>
                          <td className="py-2"><StatusBadge status={wo.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

    </div>
  )
}
