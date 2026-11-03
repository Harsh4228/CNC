// Operator → Material: ask stores for material for a job and follow what happened to each request.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow, format } from 'date-fns'
import { Package, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { LoadError } from '@/components/shopfloor/LoadError'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { storesApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { errMsg } from '@/components/shopfloor/task/taskUi'
import { RequestMaterialDialog } from '@/components/stores/RequestMaterialDialog'
import { RequestStatusPill, STATUS_UI, qtyText } from '@/components/stores/materialRequestUi'
import { reasonLabel, type MaterialRequest, type MaterialRequestStatus } from '@/types/materialRequests'

type Filter = 'PENDING' | 'ISSUED' | 'REJECTED' | 'ALL'
const FILTERS: { key: Filter; label: string; tone: string }[] = [
  { key: 'PENDING', label: 'Waiting', tone: 'text-amber-700' },
  { key: 'ISSUED', label: 'Issued', tone: 'text-emerald-700' },
  { key: 'REJECTED', label: 'Rejected', tone: 'text-red-700' },
  { key: 'ALL', label: 'All', tone: 'text-slate-700' },
]

export default function OperatorMaterial() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('PENDING')
  const [requestOpen, setRequestOpen] = useState(false)

  const { data: summary } = useQuery({
    queryKey: ['material-request-summary', 'mine'],
    queryFn: () => storesApi.getMaterialRequestSummary(true),
    refetchInterval: 30_000,
  })
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['material-requests', 'mine', filter],
    queryFn: () => storesApi.getMaterialRequests({ mine: true, status: filter === 'ALL' ? undefined : filter, pageSize: 100 }),
    refetchInterval: 30_000,
  })
  const rows = data?.items ?? []
  const count = (f: Filter) => !summary ? 0 : f === 'ALL' ? Object.values(summary).reduce((a, b) => a + b, 0) : summary[f as MaterialRequestStatus]

  const cancel = useMutation({
    mutationFn: (id: string) => storesApi.cancelMaterialRequest(id),
    onSuccess: (r) => {
      toast({ title: `${r.requestNo} cancelled` })
      void qc.invalidateQueries({ queryKey: ['material-requests'] })
      void qc.invalidateQueries({ queryKey: ['material-request-summary'] })
    },
    onError: (e) => toast({ title: 'Could not cancel', description: errMsg(e), variant: 'destructive' }),
  })

  const emptyTitle = filter === 'PENDING' ? 'Nothing waiting' : filter === 'ISSUED' ? 'Nothing issued yet' : filter === 'REJECTED' ? 'No rejected requests' : 'No requests yet'

  return (
    <div className="operator-page">
      <div className="space-y-3">
        {!user?.employeeId && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Your login is not linked to an employee — ask the admin to link it before requesting material.
          </p>
        )}

        {/* One full-width panel: title + Request button, status tabs, then the requests */}
        <section className="flex min-h-[calc(100dvh-14rem)] min-w-0 flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5 sm:py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Package className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold leading-tight sm:text-xl">Material</h1>
                <p className="text-sm text-muted-foreground">Ask stores for material for your jobs and follow each request</p>
              </div>
            </div>
            <Button className="h-11 shrink-0 rounded-xl px-4 text-base sm:h-12 sm:px-5" onClick={() => setRequestOpen(true)} disabled={!user?.employeeId}>
              <Plus className="mr-1.5 h-5 w-5" />Request material
            </Button>
          </header>

          {/* Status tabs with counts */}
          <div className="grid grid-cols-4 border-b">
            {FILTERS.map((f) => {
              const on = filter === f.key
              return (
                <button key={f.key} type="button" onClick={() => setFilter(f.key)}
                  aria-pressed={on}
                  className={cn('operator-choice flex h-14 items-center justify-center gap-2 border-b-[3px] text-sm font-semibold sm:text-base',
                    on ? 'border-primary bg-primary/5 text-primary' : 'border-transparent text-muted-foreground hover:bg-slate-50 hover:text-foreground')}>
                  <span>{f.label}</span>
                  <span className={cn('min-w-[1.75rem] rounded-full px-2 text-sm font-bold leading-6 tabular-nums', on ? 'bg-primary text-primary-foreground' : cn('bg-slate-100', f.tone))}>
                    {count(f.key)}
                  </span>
                </button>
              )
            })}
          </div>

          <div key={filter} className="app-panel-enter flex flex-1 flex-col bg-muted/30 p-3 sm:p-4">
            {isLoading ? <div className="m-auto w-full py-8"><MachineLoader label="Loading your requests..." size="sm" /></div>
              : isError && !data ? <LoadError what="material requests" onRetry={() => void refetch()} retrying={isFetching} />
              : rows.length === 0 ? (
                <div className="m-auto max-w-sm py-12 text-center">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100">
                    <Package className="h-8 w-8 text-slate-400" />
                  </div>
                  <p className="text-lg font-semibold">{emptyTitle}</p>
                  <p className="mt-1 text-sm text-muted-foreground">Need material for a job? Press <b>Request material</b> at the top.</p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {rows.map((r) => <RequestCard key={r.id} r={r} onCancel={() => cancel.mutate(r.id)} cancelling={cancel.isPending && cancel.variables === r.id} />)}
                </div>
              )}
          </div>
        </section>
      </div>

      <RequestMaterialDialog open={requestOpen} onOpenChange={setRequestOpen} />
    </div>
  )
}

function RequestCard({ r, onCancel, cancelling }: { r: MaterialRequest; onCancel: () => void; cancelling: boolean }) {
  const issuedOther = r.issuedMaterial && r.issuedMaterial.id !== r.material.id
  const unit = r.issuedMaterial?.unit ?? r.material.unit
  return (
    <div className={cn('flex flex-col rounded-xl border border-l-4 bg-white p-4 shadow-sm', STATUS_UI[r.status].bar)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-base font-bold">{r.material.name}</p>
          <p className="font-mono text-xs text-muted-foreground">{r.material.code} · {r.requestNo}</p>
        </div>
        <RequestStatusPill status={r.status} />
      </div>

      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-bold tabular-nums">{qtyText(r.qtyRequested, r.material.unit)}</span>
        <span className="text-sm text-muted-foreground">asked · {reasonLabel(r.reason)}</span>
      </div>

      <p className="mt-1 truncate text-sm text-slate-600">
        <span className="font-mono font-semibold">{r.woNo}</span> · {r.itemName ?? r.itemCode} · Op {r.sequence} {r.operationName ?? ''}
      </p>
      {r.notes && <p className="mt-1 text-sm italic text-slate-500">“{r.notes}”</p>}

      {r.status === 'ISSUED' && (
        <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <b>{qtyText(r.qtyIssued, unit)}</b> issued{issuedOther ? <> as <b>{r.issuedMaterial!.name}</b></> : ''}{r.lotNo ? <> · lot <span className="font-mono">{r.lotNo}</span></> : ''} — collect it from stores.
          {r.decisionNote && <span className="block text-emerald-800">Stores: {r.decisionNote}</span>}
        </div>
      )}
      {r.status === 'REJECTED' && (
        <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">Stores: {r.decisionNote ?? 'rejected'}</div>
      )}

      <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground">
        <span title={format(new Date(r.requestedAt), 'dd MMM yyyy HH:mm')}>
          Asked {formatDistanceToNow(new Date(r.requestedAt), { addSuffix: true })}
          {r.decidedAt && r.status !== 'PENDING' && <> · {r.status.toLowerCase()} {formatDistanceToNow(new Date(r.decidedAt), { addSuffix: true })}</>}
        </span>
        {r.status === 'PENDING' && (
          <Button variant="outline" size="sm" className="h-9" disabled={cancelling} onClick={onCancel}>
            {cancelling ? 'Cancelling…' : 'Cancel request'}
          </Button>
        )}
      </div>
    </div>
  )
}
