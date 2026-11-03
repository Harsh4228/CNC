import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ClipboardCheck, Clock, Ruler, RefreshCw, ShieldAlert, XCircle, Inbox } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatDateTime } from '@/lib/utils'
import { waitingFor } from '@/components/quality/first-off/badges'
import { FirstOffDecisionDialog, type FirstOffDecision } from '@/components/quality/first-off/FirstOffDecisionDialog'
import type { FirstOffRequest } from '@/types/production'

const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not load the first-off requests'

/** Minutes since the request — drives the colour of the waiting time */
const minutesSince = (iso: string | null, now: number) => (iso ? (now - new Date(iso).getTime()) / 60_000 : 0)

/** Re-render every `ms` so "waiting for" keeps counting between refreshes */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/**
 * Quality → First-off requests. Operators ask for a first-off with the first piece of a setup; the task is
 * blocked (no piece can be recorded OK) until QC approves it here. Rejecting needs a note so the operator
 * knows what to correct. Supervisors may override. Refreshes every 10 s.
 */
export default function FirstOffRequests() {
  const qc = useQueryClient()
  const { canAny, can } = usePermissions()
  const mayDecide = canAny('quality.edit', 'production.edit')
  const mayOverride = can('production.edit')
  const now = useNow(30_000)

  const { data = [], isLoading, isFetching, error, dataUpdatedAt, refetch } = useQuery<FirstOffRequest[]>({
    queryKey: ['first-off-requests'],
    queryFn: productionApi.getFirstOffRequests,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  })

  const [active, setActive] = useState<{ request: FirstOffRequest; decision: FirstOffDecision } | null>(null)
  const open = (request: FirstOffRequest, decision: FirstOffDecision) => setActive({ request, decision })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['first-off-requests'] }) }

  return (
    <div className="space-y-6">
      <PageHeader
        title="First-off requests"
        description="First pieces waiting for QC. The machine cannot record good pieces until the first-off is approved."
        breadcrumbs={[{ label: 'Quality' }, { label: 'First-off requests' }]}
        actions={
          <div className="flex items-center gap-3">
            {dataUpdatedAt > 0 && <span className="hidden text-xs text-muted-foreground sm:inline">Updated {new Date(dataUpdatedAt).toLocaleTimeString()}</span>}
            <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={cn('mr-2 h-4 w-4', isFetching && 'animate-spin')} />Refresh
            </Button>
          </div>
        }
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            Waiting for a decision
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', data.length ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-600')}>
              {data.length}
            </span>
          </CardTitle>
          <CardDescription>Oldest request first. Check the piece against the drawing dimensions, then approve or reject.</CardDescription>
          {!mayDecide && (
            <p className="text-xs text-amber-800">You can see the queue, but deciding needs the quality edit (or production edit) permission.</p>
          )}
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <MachineLoader label="Loading first-off requests..." size="sm" />
          ) : error ? (
            <p className="py-10 text-center text-sm text-destructive">{errMsg(error)}</p>
          ) : data.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <Inbox className="h-10 w-10 text-muted-foreground/60" />
              <p className="font-medium">No first pieces waiting</p>
              <p className="text-sm text-muted-foreground">New requests from the shop floor appear here automatically.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable<NonNullable<typeof data>[number], unknown> error={error ? String(error) : undefined} onRetry={() => { void refetch() }} tableId="pages-quality-first-off-requests-detail-1" data={data ?? []} columns={[
                  {
                      id: 'requestedAt', header: "Waiting", accessorFn: (r, index) => [waitingFor(r?.requestedAt, now), r?.requestedAt]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          const mins = minutesSince(r.requestedAt, now);
                          return <div className="whitespace-nowrap"><span className={cn('inline-flex items-center gap-1 font-semibold', mins >= 30 ? 'text-red-700' : mins >= 15 ? 'text-amber-700' : 'text-foreground')}>
                                          <Clock className="h-3.5 w-3.5"/>{waitingFor(r.requestedAt, now)}
                                        </span><span className="block text-xs text-muted-foreground">{r.requestedAt ? formatDateTime(r.requestedAt) : '—'}</span></div>;
                      }
                  },
                  {
                      id: 'itemCode', header: "Item", accessorFn: (r, index) => [r?.itemCode, r?.itemName, ` · Dwg ${r?.drawingNo}`]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          return <div><span className="font-mono text-sm font-medium">{r.itemCode ?? '—'}</span><span className="block text-xs text-muted-foreground">{r.itemName ?? ''}{r.drawingNo ? ` · Dwg ${r.drawingNo}` : ''}</span></div>;
                      }
                  },
                  {
                      id: 'woId', header: "Work order", accessorFn: (r, index) => [r?.woNo, r?.taskNo, ` · ${r?.lotNo}`]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          return <div className="whitespace-nowrap"><Link to={`/production/work-orders/${r.woId}`} className="font-mono text-sm font-medium text-primary hover:underline">{r.woNo}</Link><span className="block text-xs text-muted-foreground">{r.taskNo}{r.lotNo ? ` · ${r.lotNo}` : ''}</span></div>;
                      }
                  },
                  {
                      id: 'operationId', header: "Operation", accessorFn: (r, index) => [r?.sequence, ` ${r?.operationName}`, r?.jcNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          return <div><Link to={`/production/job-cards/${r.operationId}`} className="text-sm font-medium text-primary hover:underline">
                                          Op {r.sequence}{r.operationName ? ` ${r.operationName}` : ''}
                                        </Link><span className="block font-mono text-xs text-muted-foreground">{r.jcNo}</span></div>;
                      }
                  },
                  {
                      id: 'machine', header: "Machine", accessorFn: (r, index) => [r?.machine?.code ?? r?.machine?.name, r?.machine?.name]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          return <div className="text-sm">{r.machine ? (<>
                                            <span className="font-medium">{r.machine.code ?? r.machine.name}</span>
                                            {r.machine.code && r.machine.name && <span className="block text-xs text-muted-foreground">{r.machine.name}</span>}
                                          </>) : <span className="text-muted-foreground">—</span>}</div>;
                      }
                  },
                  {
                      id: 'operator', header: "Operator", accessorFn: (r) => r?.operator, cell: ({ row }) => {
                          const r = row.original;
                          return <div className="text-sm">{r.operator?.name ?? <span className="text-muted-foreground">—</span>}</div>;
                      }
                  },
                  {
                      id: 'piece', header: "First piece", accessorFn: (r, index) => [r?.piece?.serialNo, `Open report ${r?.approvalNo ?? ''}`.trim(), r?.trialQty]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                          const r = row.original;
                          return <div className="whitespace-nowrap">{r.piece?.serialNo ? (<Link to={`/quality/pieces?serial=${encodeURIComponent(r.piece.serialNo)}`} className="font-mono text-sm text-primary hover:underline">
                                            {r.piece.serialNo}
                                          </Link>) : <span className="text-muted-foreground">—</span>}<div className="mt-1 flex flex-col gap-0.5 text-xs">
                                          <Link to={r.settingApprovalId ? `/quality/setting-approval?open=${r.settingApprovalId}` : `/quality/setting-approval?jobCardId=${r.operationId}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                                            <ClipboardCheck className="h-3 w-3"/>{r.settingApprovalId ? `Open report ${r.approvalNo ?? ''}`.trim() : 'Open setting approval'}
                                          </Link>
                                          {(r.trialQty ?? 0) > 0 && <span className="text-muted-foreground">First {r.trialQty} pieces</span>}
                                          {r.itemId && (<Link to={`/master/items/${r.itemId}?tab=dimensions`} className="inline-flex items-center gap-1 text-primary hover:underline">
                                              <Ruler className="h-3 w-3"/>Drawing dimensions
                                            </Link>)}
                                        </div></div>;
                      }
                  },
                  {
                      id: 'settingApprovalId7', header: "Decision", accessorFn: (r) => r?.settingApprovalId, cell: ({ row }) => {
                          const r = row.original;
                          return <div className="text-right"><div className="flex flex-wrap justify-end gap-2">
                                          {r.settingApprovalId && (r.trialQty ?? 0) > 0 ? (<Button size="sm" asChild><Link to={`/quality/setting-approval?open=${r.settingApprovalId}`}><ClipboardCheck className="mr-1 h-4 w-4"/>Open report</Link></Button>) : <>
                                          <Button size="sm" className="bg-green-600 hover:bg-green-700" disabled={!mayDecide} onClick={() => open(r, 'approve')}>
                                            <CheckCircle2 className="mr-1 h-4 w-4"/>Approve
                                          </Button>
                                          <Button size="sm" variant="destructive" disabled={!mayDecide} onClick={() => open(r, 'reject')}>
                                            <XCircle className="mr-1 h-4 w-4"/>Reject
                                          </Button>
                                          </>}
                                          {mayOverride && (<Button size="sm" variant="ghost" title="Supervisor: clear without QC" onClick={() => open(r, 'override')}>
                                              <ShieldAlert className="mr-1 h-4 w-4"/>Override
                                            </Button>)}
                                        </div></div>;
                      }
                  }
              ]} />
            </div>
          )}
        </CardContent>
      </Card>

      <FirstOffDecisionDialog
        request={active?.request ?? null}
        decision={active?.decision ?? null}
        onOpenChange={(o) => { if (!o) setActive(null) }}
        onDone={refresh}
      />
    </div>
  )
}
