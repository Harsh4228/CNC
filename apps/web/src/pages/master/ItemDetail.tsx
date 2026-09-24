import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Edit, Plus, FileCode, GitBranch, Boxes, ClipboardCheck, History, FileImage } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { masterApi, engineeringApi, productionApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { NewRoutingDialog } from './NewRoutingDialog'

export default function ItemDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const [newRoutingOpen, setNewRoutingOpen] = useState(false)

  const { data: item } = useQuery({
    queryKey: ['item', id],
    queryFn: () => masterApi.getItem(id!),
    enabled: !!id,
  })

  const { data: routings = [] } = useQuery({
    queryKey: ['item-routings', id],
    queryFn: () => masterApi.getItemRoutings(id!),
    enabled: !!id,
    // API returns the active routing (or null)
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? (d ? [d] : [])),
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={item?.name || ''}
        description={`Item Code: ${item?.code ?? ''}`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Items', href: '/master/items' },
          { label: item?.name || '' },
        ]}
        actions={<>
          <Button variant="outline" onClick={() => navigate('/master/items')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back
          </Button>
          <Button onClick={() => navigate(`/master/items/${id}/edit`)}>
            <Edit className="mr-2 h-4 w-4" />
            Edit
          </Button>
        </>}
      />

      <Tabs defaultValue="details">
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="routing">Routing</TabsTrigger>
          <TabsTrigger value="bom">BOM</TabsTrigger>
          <TabsTrigger value="drawings">Drawings</TabsTrigger>
          <TabsTrigger value="nc-programs">NC Programs</TabsTrigger>
          <TabsTrigger value="ppap">PPAP</TabsTrigger>
          <TabsTrigger value="history">Production History</TabsTrigger>
        </TabsList>

        {/* ── Details ────────────────────────────────────────── */}
        <TabsContent value="details" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Item Details</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-8 gap-y-4">
              <div>
                <p className="text-sm text-muted-foreground">Code</p>
                <p className="font-mono font-medium">{item?.code}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Name</p>
                <p className="font-medium">{item?.name}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Category</p>
                <p>{item?.category || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Unit</p>
                <p>{item?.unit}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Drawing No.</p>
                <p className="font-mono">{item?.drawingNo || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Material Spec</p>
                <p>{item?.materialSpec || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Weight (kg)</p>
                <p>{item?.weightKg ? Number(item.weightKg).toLocaleString() : '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Customer</p>
                <p>{item?.customer?.name || '-'}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <StatusBadge status={item?.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </div>
              {item?.description && (
                <div className="col-span-2">
                  <p className="text-sm text-muted-foreground">Description</p>
                  <p className="mt-1 text-sm">{item.description}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Routing ─────────────────────────────────────────── */}
        <TabsContent value="routing" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="flex items-center gap-2">
                <GitBranch className="h-5 w-5" />
                Manufacturing Routings
              </CardTitle>
              {canEdit('master/routings') && (
                <Button size="sm" variant="outline" onClick={() => setNewRoutingOpen(true)}>
                  <Plus className="mr-2 h-4 w-4" />New Routing
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {(routings as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <GitBranch className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No routings defined for this item.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {(routings as any[]).map((routing: any) => (
                    <div key={routing.id} className="rounded-md border">
                      <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
                        <span className="text-sm font-medium">
                          Revision {routing.revision}
                          {routing.isActive && (
                            <Badge variant="outline" className="ml-2 text-xs">Active</Badge>
                          )}
                        </span>
                        <div className="flex gap-4 text-xs text-muted-foreground">
                          {routing.approvedAt && (
                            <span>Approved: {formatDate(routing.approvedAt)}</span>
                          )}
                        </div>
                      </div>
                      {(routing.operations ?? []).length > 0 ? (
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b">
                              <th className="px-4 py-2 text-left font-medium text-muted-foreground">Seq.</th>
                              <th className="px-4 py-2 text-left font-medium text-muted-foreground">Operation</th>
                              <th className="px-4 py-2 text-left font-medium text-muted-foreground">Machine Type</th>
                              <th className="px-4 py-2 text-right font-medium text-muted-foreground">Setup (min)</th>
                              <th className="px-4 py-2 text-right font-medium text-muted-foreground">Cycle (min)</th>
                              <th className="px-4 py-2 text-left font-medium text-muted-foreground">External</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {(routing.operations as any[]).map((op: any) => (
                              <tr key={op.id}>
                                <td className="px-4 py-2 font-mono text-xs">{op.sequence}</td>
                                <td className="px-4 py-2 font-medium">{op.operation?.name ?? '-'}</td>
                                <td className="px-4 py-2 text-muted-foreground">{op.machineType || '-'}</td>
                                <td className="px-4 py-2 text-right">{op.setupTimeMin ?? '—'}</td>
                                <td className="px-4 py-2 text-right">{op.cycleTimeMin ?? '—'}</td>
                                <td className="px-4 py-2">
                                  {op.isExternal ? (
                                    <Badge variant="secondary">External — {op.vendor?.name ?? 'Vendor'}</Badge>
                                  ) : (
                                    <span className="text-muted-foreground">In-house</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <p className="px-4 py-3 text-sm text-muted-foreground">No operations defined in this routing.</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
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
              {(item?.bom ?? []).length === 0 ? (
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
                      {(item.bom as any[]).map((entry: any) => (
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

        {/* ── Drawings ─────────────────────────────────────────── */}
        <TabsContent value="drawings" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileImage className="h-5 w-5" />
                Drawings
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(drawings as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <FileImage className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No drawings linked to this item.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Drawing No</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Current Revision</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Last Updated</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Approved</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Change Notes</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">File</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(drawings as any[]).map((d: any) => {
                        const fileUrl = getFileUrl(d.currentRevisionData?.filePath)
                        return (
                          <tr key={d.id}>
                            <td className="py-2"><p className="font-mono font-medium">{d.drawingNo}{d.isPrimary && <span className="ml-1 text-amber-500" title="Primary drawing">★</span>}</p>{d.title && <p className="text-xs text-muted-foreground">{d.title}</p>}</td>
                            <td className="py-2 font-mono font-medium">{d.currentRevision || '—'}</td>
                            <td className="py-2 text-muted-foreground">{formatDate(d.currentRevisionData?.createdAt)}</td>
                            <td className="py-2">
                              {d.currentRevisionData?.approvedAt
                                ? <span className="text-green-600 text-xs">{formatDate(d.currentRevisionData.approvedAt)}</span>
                                : <span className="text-muted-foreground text-xs">Pending</span>
                              }
                            </td>
                            <td className="py-2 text-muted-foreground max-w-xs truncate">{d.currentRevisionData?.changeNotes || '—'}</td>
                            <td className="py-2">
                              {fileUrl ? (
                                <a href={fileUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline text-xs">
                                  Download
                                </a>
                              ) : '—'}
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
                        const currentVersion = (prog.versions ?? []).find((v: any) => v.isCurrent)
                        return (
                          <tr key={prog.id}>
                            <td className="py-2 font-mono text-xs font-medium">{prog.programNo}</td>
                            <td className="py-2">{prog.machine?.name ?? '-'}</td>
                            <td className="py-2 max-w-xs truncate text-muted-foreground">{prog.description || '—'}</td>
                            <td className="py-2 font-mono text-xs">
                              {currentVersion ? `v${currentVersion.version}` : '—'}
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
                          <td className="py-2">
                            <StatusBadge status={doc.status} />
                          </td>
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
              <Card>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">Total Work Orders</p>
                  <p className="mt-1 text-2xl font-bold">{analyticsSummary.total ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">Total Qty Ordered</p>
                  <p className="mt-1 text-2xl font-bold">{Number(analyticsSummary.totalQty ?? 0).toLocaleString()}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">Completed</p>
                  <p className="mt-1 text-2xl font-bold">{Number(analyticsSummary.totalCompleted ?? 0).toLocaleString()}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">Yield Rate</p>
                  <p className={`mt-1 text-2xl font-bold ${Number(analyticsSummary.yieldRate) < 90 ? 'text-destructive' : 'text-green-600'}`}>
                    {analyticsSummary.yieldRate != null ? `${Number(analyticsSummary.yieldRate).toFixed(1)}%` : '—'}
                  </p>
                </CardContent>
              </Card>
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
                          <td className="py-2">
                            <StatusBadge status={wo.priority} />
                          </td>
                          <td className="py-2 text-muted-foreground">{formatDate(wo.dueDate)}</td>
                          <td className="py-2">
                            <StatusBadge status={wo.status} />
                          </td>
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
      <NewRoutingDialog open={newRoutingOpen} onOpenChange={setNewRoutingOpen} itemId={id} />
    </div>
  )
}
