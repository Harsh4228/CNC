import { useState } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  ArrowLeft, FileCode, Boxes, ClipboardCheck, History, Edit, Download,
  FileUp, Ruler, GitBranch, Cpu, CheckCircle2, Circle, ChevronRight,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Modal } from '@/components/shared/Modal'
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
import { EditModeProvider, EditModeToggle, EditModeBanner, useEditMode, EDIT_ACTION } from '@/components/shared/EditMode'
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

/** Item page: opens in VIEW mode; "Edit" (with a confirm) unlocks every tab, "Done editing" locks it again. */
export default function ItemDetail() {
  return (
    <EditModeProvider label="this item">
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
    setSearchParams(next, { replace: true })
  }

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

  // ── Item edit modal ───────────────────────────────────────────────────────

  const [itemModalOpen, setItemModalOpen] = useState(false)

  const {
    register: regItem,
    handleSubmit: handleItem,
    reset: resetItem,
    control: ctrlItem,
    watch: watchItem,
    setValue: setItemValue,
    formState: { errors: itemErrors },
  } = useForm<ItemFormData>({ resolver: zodResolver(itemSchema) })

  function openItemEdit() {
    if (!item) return
    resetItem({
      code: (item as any).code ?? '',
      name: (item as any).name ?? '',
      category: (item as any).category ?? '',
      materialSpec: (item as any).materialSpec ?? '',
      weightKg: (item as any).weightKg != null ? String((item as any).weightKg) : '',
      unit: (item as any).unit ?? 'PCS',
      customerId: (item as any).customerId ?? '',
      description: (item as any).description ?? '',
      isActive: (item as any).isActive ?? true,
      customerPartNo: (item as any).customerPartNo ?? '',
      stockShape: (item as any).stockShape ?? '',
      stockSizeMm: (item as any).stockSizeMm ?? '',
      stockWidthMm: (item as any).stockWidthMm ?? '',
      stockLengthMm: (item as any).stockLengthMm ?? '',
      stockWeightKg: (item as any).stockWeightKg ?? '',
    })
    setItemModalOpen(true)
  }

  const updateItemMutation = useMutation({
    mutationFn: ({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg, ...d }: ItemFormData) => masterApi.updateItem(id!, {
      ...d,
      weightKg: d.weightKg ? Number(d.weightKg) : undefined,
      ...extraPayload({ customerPartNo, stockShape, stockSizeMm, stockWidthMm, stockLengthMm, stockWeightKg }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item', id] })
      toast({ title: 'Item updated' })
      setItemModalOpen(false)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      <PageHeader
        title={(item as any)?.name || ''}
        description={`Item Code: ${(item as any)?.code ?? ''}`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Items', href: '/master/items' },
          { label: (item as any)?.name || '' },
        ]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/master/items')}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
            <EditModeToggle />
          </div>
        }
      />

      <EditModeBanner />

      {item && <ItemReleaseBar item={item as any} />}


      <Tabs value={tab} onValueChange={setTab}>
        {/* Same order as the engineering flow: drawing → dimensions → material → routing → NC programs */}
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="drawings">Drawings</TabsTrigger>
          <TabsTrigger value="dimensions">Dimensions</TabsTrigger>
          <TabsTrigger value="bom">BOM</TabsTrigger>
          <TabsTrigger value="routing">Routing</TabsTrigger>
          <TabsTrigger value="nc-programs">NC Programs</TabsTrigger>
          <TabsTrigger value="ppap">PPAP</TabsTrigger>
          <TabsTrigger value="history">Production History</TabsTrigger>
        </TabsList>

        {/* ── Details ────────────────────────────────────────── */}
        <TabsContent value="details" className="mt-4 space-y-4">
          {id && <DrawingConflictsCard itemId={id} />}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Item Details</CardTitle>
              {editing && (
                <Button size="sm" variant="outline" className={EDIT_ACTION} onClick={openItemEdit}>
                  <Edit className="mr-2 h-4 w-4" />
                  Edit details
                </Button>
              )}
            </CardHeader>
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
          </Card>
        </TabsContent>

        {/* ── Routing ─────────────────────────────────────────── */}
        <TabsContent value="routing" className="mt-4">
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

      {/* ── Edit Item Modal ─────────────────────────────────────────────────── */}
      <Modal
        open={itemModalOpen}
        onOpenChange={setItemModalOpen}
        title="Edit Item"
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setItemModalOpen(false)}>Cancel</Button>
            <Button
              onClick={handleItem(d => updateItemMutation.mutate(d))}
              disabled={updateItemMutation.isPending}
            >
              {updateItemMutation.isPending ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={itemErrors.code?.message}>
            <Input {...regItem('code')} placeholder="ITEM-001" />
          </FormField>
          <FormField label="Name" required error={itemErrors.name?.message}>
            <Input {...regItem('name')} />
          </FormField>
          <FormField label="Category" error={itemErrors.category?.message}>
            <Input {...regItem('category')} placeholder="MACHINED_PART" />
          </FormField>
          <FormField label="Unit" error={itemErrors.unit?.message}>
            <Input {...regItem('unit')} />
          </FormField>
          <FormField label="Material Spec" error={itemErrors.materialSpec?.message}>
            <Input {...regItem('materialSpec')} placeholder="EN8 / SS304…" />
          </FormField>
          <FormField label="Weight (kg)" error={itemErrors.weightKg?.message}>
            <Input {...regItem('weightKg')} type="number" step="0.001" placeholder="0.000" />
          </FormField>
          <FormField label="Status" error={itemErrors.isActive?.message}>
            <Controller
              name="isActive"
              control={ctrlItem}
              render={({ field }) => (
                <Select value={field.value ? 'true' : 'false'} onValueChange={v => field.onChange(v === 'true')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">Active</SelectItem>
                    <SelectItem value="false">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Customer" error={itemErrors.customerId?.message} className="col-span-2">
            <Controller
              name="customerId"
              control={ctrlItem}
              render={({ field }) => (
                <CustomerCombobox value={field.value} onChange={field.onChange} placeholder="Link to customer (optional)…" />
              )}
            />
          </FormField>
          <FormField label="Description" error={itemErrors.description?.message} className="col-span-2">
            <Input {...regItem('description')} placeholder="Brief description…" />
          </FormField>
          <ItemExtraFields register={regItem} watch={watchItem} setValue={setItemValue} />
          <DuplicateItemWarning code={watchItem('code')} customerPartNo={watchItem('customerPartNo')} excludeId={id} />
        </form>
      </Modal>
    </div>
  )
}
