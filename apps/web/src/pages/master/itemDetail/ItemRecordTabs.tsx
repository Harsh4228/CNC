// Item page tabs that only show records linked to the item: NC programs, PPAP documents, production history.
// Each loads its list when its tab is opened.
import { useQuery } from '@tanstack/react-query'
import { FileCode, ClipboardCheck, History, Download } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { masterApi, engineeringApi, productionApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

interface NcProgramRow {
  id: string; programNo: string; machine?: { name: string } | null; description?: string | null
  currentVersion?: { version: number; filePath?: string | null } | null; createdAt: string; isActive: boolean
}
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

export function ItemNcPrograms({ itemId }: { itemId: string }) {
  const { data: rows = [], error, refetch } = useQuery({
    queryKey: ['item-nc-programs', itemId],
    queryFn: () => engineeringApi.getNCPrograms({ itemId }),
    select: (d: unknown) => listOf<NcProgramRow>(d),
  })
  return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileCode className="h-5 w-5" />
            NC Programs
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <FileCode className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No NC programs linked to this item.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<NcProgramRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-item-detail-detail-1" data={rows} columns={[
                  {
                      id: 'programNo', header: "Program No.", accessorFn: (prog) => prog?.programNo, cell: ({ row }) => {
                          const prog = row.original;
                          return <div className="py-2 font-mono text-xs font-medium">{prog.programNo}</div>;
                      }
                  },
                  {
                      id: 'machine', header: "Machine", accessorFn: (prog) => prog?.machine?.name, cell: ({ row }) => {
                          const prog = row.original;
                          return <div className="py-2">{prog.machine?.name ?? '-'}</div>;
                      }
                  },
                  {
                      id: 'description', header: "Description", accessorFn: (prog) => prog?.description, cell: ({ row }) => {
                          const prog = row.original;
                          return <div className="py-2 max-w-xs truncate text-muted-foreground">{prog.description || '—'}</div>;
                      }
                  },
                  {
                      id: 'column3', header: "Current Version", accessorFn: (prog) => { const currentVersion = prog?.currentVersion; return `v${currentVersion?.version}`; }, cell: ({ row }) => {
                          const prog = row.original;
                          const currentVersion = prog.currentVersion;
                          const fileUrl = getFileUrl(currentVersion?.filePath);
                          return <div className="py-2 font-mono text-xs">{currentVersion ? `v${currentVersion.version}` : '—'}{fileUrl && (<a href={fileUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex text-primary hover:underline">
                                                <Download className="h-3.5 w-3.5"/>
                                              </a>)}</div>;
                      }
                  },
                  {
                      id: 'createdAt', header: "Created", accessorFn: (prog) => prog?.createdAt, cell: ({ row }) => {
                          const prog = row.original;
                          return <div className="py-2 text-muted-foreground">{formatDate(prog.createdAt)}</div>;
                      }
                  },
                  {
                      id: 'isActive', header: "Status", accessorFn: (prog) => prog?.isActive ? 'Active' : 'Inactive', cell: ({ row }) => {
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
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                <History className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm">No work orders found for this item.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <DataTable<WorkOrderRow, unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-master-item-detail-detail-3" data={rows} columns={[
                    {
                        id: 'woNo', header: "WO No.", accessorFn: (wo) => wo?.woNo, cell: ({ row }) => {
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
