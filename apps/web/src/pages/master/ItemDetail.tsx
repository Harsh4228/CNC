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
import { ItemDrawings } from './ItemDrawings'
import { ItemRoutingPanel } from './ItemRoutingPanel'

// ── Item edit schema ──────────────────────────────────────────────────────────

const itemSchema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  category: z.string().optional(),
  drawingNo: z.string().optional(),
  materialSpec: z.string().optional(),
  weightKg: z.string().optional(),
  unit: z.string().default('PCS'),
  customerId: z.string().optional(),
  description: z.string().optional(),
  isActive: z.boolean().default(true),
})
type ItemFormData = z.infer<typeof itemSchema>

// ── Engineering flow strip: drawing → dimensions → routing → NC ──────────────

function FlowStep({ done, active, icon: Icon, title, detail, onClick }: {
  done: boolean; active: boolean; icon: typeof FileUp; title: string; detail: string; onClick: () => void
}) {
  return (
    <button type="button" onClick={onClick}
      className={`flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/40 ${active ? 'border-primary bg-primary/5' : ''}`}>
      {done
        ? <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
        : active ? <Icon className="h-5 w-5 shrink-0 text-primary" /> : <Circle className="h-5 w-5 shrink-0 text-muted-foreground/40" />}
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  )
}

function EngineeringFlow({ status, onGo }: { status: any; onGo: (tab: string) => void }) {
  if (!status) return null
  const { drawing, extraction, routing, nc } = status
  const s1 = !!drawing?.hasFile
  const s2 = !!extraction && extraction.dimensionCount > 0
  const s3 = !!routing && routing.operationCount > 0
  const s4 = s3 && nc.machiningOps > 0 && nc.withProgram >= nc.machiningOps
  const next = !s1 ? 1 : !s2 ? 2 : !s3 ? 3 : !s4 ? 4 : 0
  const sep = <ChevronRight className="hidden h-4 w-4 shrink-0 self-center text-muted-foreground sm:block" />
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <FlowStep done={s1} active={next === 1} icon={FileUp} title="1. Drawing" onClick={() => onGo('drawings')}
        detail={s1 ? `${drawing.drawingNo ?? ''} Rev ${drawing.revision}${drawing.approved ? ' · approved' : ' · pending approval'}`.trim() : 'Upload the customer drawing'} />
      {sep}
      <FlowStep done={s2} active={next === 2} icon={Ruler} title="2. Dimensions" onClick={() => onGo('drawings')}
        detail={s2 ? `${extraction.dimensionCount} dims · ${extraction.criticalCount} critical` : 'Read the drawing'} />
      {sep}
      <FlowStep done={s3} active={next === 3} icon={GitBranch} title="3. Operations" onClick={() => onGo(s3 ? 'routing' : 'drawings')}
        detail={s3 ? `${routing.operationCount} ops · ${extraction?.assignedCount ?? 0}/${extraction?.dimensionCount ?? 0} dims linked` : 'Plan the process'} />
      {sep}
      <FlowStep done={s4} active={next === 4} icon={Cpu} title="4. NC Programs" onClick={() => onGo('routing')}
        detail={s3 ? `${nc.withProgram}/${nc.machiningOps} machining ops programmed` : 'After the routing'} />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────

export default function ItemDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') ?? 'details'
  const setTab = (t: string) => {
    const next = new URLSearchParams(searchParams)
    if (t === 'details') next.delete('tab'); else next.set('tab', t)
    setSearchParams(next, { replace: true })
  }

  const { data: flowStatus } = useQuery({
    queryKey: ['item-flow-status', id],
    queryFn: () => engineeringApi.getItemFlowStatus(id!),
    enabled: !!id,
  })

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
    formState: { errors: itemErrors },
  } = useForm<ItemFormData>({ resolver: zodResolver(itemSchema) })

  function openItemEdit() {
    if (!item) return
    resetItem({
      code: (item as any).code ?? '',
      name: (item as any).name ?? '',
      category: (item as any).category ?? '',
      drawingNo: (item as any).drawingNo ?? '',
      materialSpec: (item as any).materialSpec ?? '',
      weightKg: (item as any).weightKg != null ? String((item as any).weightKg) : '',
      unit: (item as any).unit ?? 'PCS',
      customerId: (item as any).customerId ?? '',
      description: (item as any).description ?? '',
      isActive: (item as any).isActive ?? true,
    })
    setItemModalOpen(true)
  }

  const updateItemMutation = useMutation({
    mutationFn: (d: ItemFormData) => masterApi.updateItem(id!, {
      ...d,
      weightKg: d.weightKg ? Number(d.weightKg) : undefined,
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
          <Button variant="outline" onClick={() => navigate('/master/items')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back
          </Button>
        }
      />

      <EngineeringFlow status={flowStatus} onGo={setTab} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="routing">Routing</TabsTrigger>
          <TabsTrigger value="bom">BOM</TabsTrigger>
          <TabsTrigger value="drawings">Drawings & Dimensions</TabsTrigger>
          <TabsTrigger value="nc-programs">NC Programs</TabsTrigger>
          <TabsTrigger value="ppap">PPAP</TabsTrigger>
          <TabsTrigger value="history">Production History</TabsTrigger>
        </TabsList>

        {/* ── Details ────────────────────────────────────────── */}
        <TabsContent value="details" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Item Details</CardTitle>
              <Button size="sm" variant="outline" onClick={openItemEdit}>
                <Edit className="mr-2 h-4 w-4" />
                Edit
              </Button>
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
        <TabsContent value="bom" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Boxes className="h-5 w-5" />
                Bill of Materials
              </CardTitle>
            </CardHeader>
            <CardContent>
              {((item as any)?.bom ?? []).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <Boxes className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No BOM entries defined for this item.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Material Code</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Material Name</th>
                        <th className="pb-2 text-right font-medium text-muted-foreground">Qty / Piece</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Unit</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {((item as any).bom as any[]).map((entry: any) => (
                        <tr key={entry.id}>
                          <td className="py-2 font-mono text-xs">{entry.material?.code ?? '-'}</td>
                          <td className="py-2 font-medium">{entry.material?.name ?? '-'}</td>
                          <td className="py-2 text-right">{entry.quantityPerPiece}</td>
                          <td className="py-2 text-muted-foreground">{entry.unit}</td>
                          <td className="py-2 text-muted-foreground">{entry.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Drawings & dimensions (one item can have several drawings) ── */}
        <TabsContent value="drawings" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              {id && <ItemDrawings itemId={id} onOpenRouting={() => setTab('routing')} />}
            </CardContent>
          </Card>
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
          <FormField label="Drawing No." error={itemErrors.drawingNo?.message}>
            <Input {...regItem('drawingNo')} />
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
        </form>
      </Modal>
    </div>
  )
}
