// Item page tabs that only show records linked to the item: NC programs, PPAP documents, production history.
// Each loads its list when its tab is opened.
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { FileCode, ClipboardCheck, History, Download, Eye, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { masterApi, engineeringApi, productionApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

interface NcProgramRow {
  id: string; programNo: string; machine?: { name: string } | null; description?: string | null
  currentVersion?: { id?: string; version: number; filePath?: string | null } | null; createdAt: string; isActive: boolean
  routingOperationId?: string | null
}
interface RoutingStep { id: string; sequence: number; isExternal?: boolean; machineType?: string | null; operation?: { name?: string } | null }
interface PpapRow {
  id: string; docType: string; customer?: { name: string } | null; submittedAt?: string | null; approvedAt?: string | null
  status: string; notes?: string | null
}
interface WorkOrderRow {
  id: string; woNo: string; salesOrder?: { soNo: string } | null; soId?: string | null
  qty: string | number; qtyCompleted: string | number; qtyRejected: string | number
  priority: string; dueDate?: string | null; status: string
}
interface ProductionSummary { total?: number; totalQty?: number | string; totalCompleted?: number | string; yieldRate?: number | string | null }

/** Lists come back as an array or as a page ({ items }) */
const listOf = <T,>(d: unknown): T[] => (Array.isArray(d) ? d : ((d as { items?: T[] } | null)?.items ?? []))

/** NC programs of the item, setup by setup: each setup of the routing with its programs (released version to view /
 * download) and an Upload button that opens the upload with the item and that setup already picked. */
export function ItemNcPrograms({ itemId }: { itemId: string }) {
  const { data: rows = [], error, refetch, isLoading } = useQuery({
    queryKey: ['item-nc-programs', itemId],
    queryFn: () => engineeringApi.getNCPrograms({ itemId, pageSize: 200 }),
    select: (d: unknown) => listOf<NcProgramRow>(d),
  })
  const { data: steps = [] } = useQuery({
    queryKey: ['item-routing-ops', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
    select: (d: any) => ((d?.operations ?? []) as RoutingStep[]).filter(o => !o.isExternal).sort((a, b) => a.sequence - b.sequence),
  })
  const onStep = (id: string | null) => rows.filter(r => (r.routingOperationId ?? null) === id)
  const loose = rows.filter(r => !r.routingOperationId || !steps.some(s => s.id === r.routingOperationId))
  const uploadTo = (stepId?: string) => `/engineering/nc-programs/new?itemId=${itemId}${stepId ? `&step=${stepId}` : ''}`
  const programLine = (prog: NcProgramRow) => {
    const v = prog.currentVersion
    const fileUrl = getFileUrl(v?.filePath)
    return (
      <div key={prog.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0">
        <span className="font-mono font-semibold">{prog.programNo}</span>
        <span className="text-muted-foreground">{prog.description || '—'}</span>
        <span className="text-xs text-muted-foreground">{prog.machine?.name ?? 'Any machine'}</span>
        {v ? <Badge variant="outline">Released v{v.version}</Badge> : <Badge variant="secondary">No released version yet</Badge>}
        {!prog.isActive && <Badge variant="secondary">Inactive</Badge>}
        <div className="ml-auto flex gap-2">
          {v?.id && <Button asChild size="sm" variant="outline" className="h-7"><Link to={`/engineering/nc-programs/${prog.id}/versions/${v.id}`}><Eye className="mr-1 h-3.5 w-3.5" />View</Link></Button>}
          {fileUrl && <Button asChild size="sm" variant="outline" className="h-7"><a href={fileUrl} download target="_blank" rel="noreferrer"><Download className="mr-1 h-3.5 w-3.5" />Download</a></Button>}
          {!v && <Button asChild size="sm" variant="outline" className="h-7"><Link to="/engineering/nc-programs">Versions</Link></Button>}
        </div>
      </div>
    )
  }
  return (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <FileCode className="h-5 w-5" />
            NC Programs — setup wise
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {error ? (
            <div className="text-sm text-destructive">Could not load the NC programs. <button className="underline" onClick={() => { void refetch() }}>Try again</button></div>
          ) : isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !steps.length && !rows.length ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <FileCode className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No machining setups in the routing yet — add the setups on the Routing tab, then upload each one&apos;s program here.</p>
            </div>
          ) : (
            <>
              {steps.map(s => {
                const progs = onStep(s.id)
                return (
                  <div key={s.id} className="rounded-lg border">
                    <div className="flex flex-wrap items-center gap-2 bg-muted/40 px-3 py-2">
                      <span className="font-semibold">Setup {s.sequence}</span>
                      <span>{s.operation?.name ?? ''}</span>
                      {s.machineType && <span className="text-xs text-muted-foreground">({s.machineType})</span>}
                      <span className="text-xs text-muted-foreground">{progs.length ? `${progs.length} program${progs.length > 1 ? 's' : ''}` : 'no program yet'}</span>
                      <Button asChild size="sm" className="ml-auto h-7"><Link to={uploadTo(s.id)}><Upload className="mr-1 h-3.5 w-3.5" />Upload program</Link></Button>
                    </div>
                    {progs.length ? progs.map(programLine) : <p className="px-3 py-2 text-sm text-muted-foreground">Upload this setup&apos;s program with the button above.</p>}
                  </div>
                )
              })}
              {loose.length > 0 && (
                <div className="rounded-lg border">
                  <div className="bg-muted/40 px-3 py-2 font-semibold">Not on a current setup</div>
                  {loose.map(programLine)}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
  )
}

export function ItemPpapDocuments({ itemId }: { itemId: string }) {
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['item-ppap', itemId],
    queryFn: () => engineeringApi.getPPAPDocuments({ itemId }),
    select: (d: unknown) => listOf<PpapRow>(d),
  })
  return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5" />
            PPAP Documents
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <ClipboardCheck className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No PPAP documents on file for this item.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<PpapRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-item-detail-detail-2" data={rows} columns={[
                  {
                      id: 'docType', header: "Document Type", accessorFn: (doc) => doc?.docType, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2 font-medium">{doc.docType}</div>;
                      }
                  },
                  {
                      id: 'customer', header: "Customer", accessorFn: (doc) => doc?.customer?.name, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2 text-muted-foreground">{doc.customer?.name ?? '-'}</div>;
                      }
                  },
                  {
                      id: 'submittedAt', header: "Submitted", accessorFn: (doc) => doc?.submittedAt, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2 text-muted-foreground">{formatDate(doc.submittedAt) || '—'}</div>;
                      }
                  },
                  {
                      id: 'approvedAt', header: "Approved", accessorFn: (doc) => doc?.approvedAt, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2 text-muted-foreground">{formatDate(doc.approvedAt) || '—'}</div>;
                      }
                  },
                  {
                      id: 'status', header: "Status", accessorFn: (doc) => doc?.status, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2"><StatusBadge status={doc.status}/></div>;
                      }
                  },
                  {
                      id: 'notes', header: "Notes", accessorFn: (doc) => doc?.notes, cell: ({ row }) => {
                          const doc = row.original;
                          return <div className="py-2 max-w-xs truncate text-muted-foreground">{doc.notes || '—'}</div>;
                      }
                  }
              ]} />
            </div>
          )}
        </CardContent>
      </Card>
  )
}

export function ItemProductionHistory({ itemId }: { itemId: string }) {
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['item-work-orders', itemId],
    queryFn: () => productionApi.getWorkOrders({ itemId }),
    select: (d: unknown) => listOf<WorkOrderRow>(d),
  })
  const { data: analytics } = useQuery({
    queryKey: ['item-production-analytics', itemId],
    queryFn: () => masterApi.getItemProductionAnalytics(itemId),
  })
  const analyticsSummary = (analytics as { summary?: ProductionSummary } | undefined)?.summary
  return (
    <>
        {analyticsSummary && (
          <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card><CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">Total Batches</p>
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
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                <History className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm">No batches found for this item.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <DataTable<WorkOrderRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-item-detail-detail-3" data={rows} columns={[
                    {
                        id: 'woNo', header: "Batch no.", accessorFn: (wo) => wo?.woNo, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 font-mono text-xs font-medium">{wo.woNo}</div>;
                        }
                    },
                    {
                        id: 'salesOrder', header: "Sales Order", accessorFn: (wo) => wo?.salesOrder?.soNo ?? (wo?.soId ? wo?.soId?.slice(0, 8) + '…' : '—'), cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 font-mono text-xs text-muted-foreground">{wo.salesOrder?.soNo ?? (wo.soId ? wo.soId.slice(0, 8) + '…' : '—')}</div>;
                        }
                    },
                    {
                        id: 'qty', header: "Qty Ordered", accessorFn: (wo) => Number(wo?.qty), meta: { filterType: 'number' }, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 text-right">{Number(wo.qty).toLocaleString()}</div>;
                        }
                    },
                    {
                        id: 'qtyCompleted', header: "Qty Completed", accessorFn: (wo) => Number(wo?.qtyCompleted), meta: { filterType: 'number' }, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 text-right">{Number(wo.qtyCompleted).toLocaleString()}</div>;
                        }
                    },
                    {
                        id: 'qtyRejected', header: "Qty Rejected", accessorFn: (wo) => Number(wo?.qtyRejected), meta: { filterType: 'number' }, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 text-right text-destructive">{Number(wo.qtyRejected) > 0 ? Number(wo.qtyRejected).toLocaleString() : '—'}</div>;
                        }
                    },
                    {
                        id: 'priority', header: "Priority", accessorFn: (wo) => wo?.priority, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2"><StatusBadge status={wo.priority}/></div>;
                        }
                    },
                    {
                        id: 'dueDate', header: "Due Date", accessorFn: (wo) => wo?.dueDate, meta: { filterType: 'date' }, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2 text-muted-foreground">{formatDate(wo.dueDate)}</div>;
                        }
                    },
                    {
                        id: 'status', header: "Status", accessorFn: (wo) => wo?.status, cell: ({ row }) => {
                            const wo = row.original;
                            return <div className="py-2"><StatusBadge status={wo.status}/></div>;
                        }
                    }
                ]} />
              </div>
            )}
          </CardContent>
        </Card>
    </>
  )
}
