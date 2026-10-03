import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ArrowLeft, CheckCircle, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { RoutingProcessEditor } from './RoutingProcessEditor'

export default function RoutingDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [dirty, setDirty] = useState(false)

  const { data: routing, isLoading } = useQuery({
    queryKey: ['routing', id],
    queryFn: () => masterApi.getRouting(id!),
    enabled: !!id,
  })

  const approveMutation = useMutation({
    mutationFn: () => masterApi.approveRouting(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      toast({ title: 'Routing approved' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const reviewMutation = useMutation({
    mutationFn: () => masterApi.markRoutingReviewed(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      toast({ title: 'Routing marked as reviewed', description: 'It now points at the latest drawing revision. Approve it again when ready.' })
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>
  if (!routing) return <div className="p-8 text-center text-muted-foreground">Routing not found</div>

  // Only an old routing (kept for job-card history) is read-only; an approved one can be edited — saving puts it back to Draft
  const readOnly = !routing.isActive
  const opCount = routing.operations?.length ?? 0

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Routing: ${routing.item?.name || ''}`}
        description={`${routing.item?.code ?? ''} ${routing.item?.drawingNo ? '| Dwg: ' + routing.item.drawingNo : ''}`}
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings', href: '/master/routings' }, { label: 'Detail' }]}
        actions={
          <div className="flex gap-2">
            {routing.status === 'DRAFT' && !dirty && !routing.needsReview && (
              <Button variant="outline" onClick={() => approveMutation.mutate()} disabled={approveMutation.isPending}>
                <CheckCircle className="mr-2 h-4 w-4" />
                {approveMutation.isPending ? 'Approving...' : 'Approve Routing'}
              </Button>
            )}
            <Button variant="outline" onClick={() => navigate('/master/routings')}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
          </div>
        }
      />

      {/* Drawing changed since this routing was built */}
      {routing.needsReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Drawing <b className="font-mono">{routing.latestDrawing?.drawingNo}</b> is now <b>Rev {routing.latestDrawing?.revision}</b>
              {routing.builtFor ? <> but this routing was built for <b>Rev {routing.builtFor.revision}</b></> : null}. Review the process:
              update the steps below if it changes, or mark it reviewed if it doesn't.
            </span>
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => reviewMutation.mutate()} disabled={reviewMutation.isPending}>
              {reviewMutation.isPending ? 'Saving...' : 'No process change — Mark Reviewed'}
            </Button>
          </div>
        </div>
      )}

      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-6 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
        <div className="flex items-center gap-2"><span className="text-muted-foreground">Status:</span><StatusBadge status={routing.status || 'DRAFT'} /></div>
        {!routing.isActive && <Badge variant="outline">Old routing — read only</Badge>}
        {routing.approvedAt && <span className="text-muted-foreground">Approved: {formatDate(routing.approvedAt)}</span>}
        <span className="text-muted-foreground">{opCount} operation{opCount !== 1 ? 's' : ''}</span>
        <span className="text-muted-foreground">
          Built for: {routing.builtFor
            ? <span className="font-mono text-foreground">{routing.builtFor.drawingNo} Rev {routing.builtFor.revision}{routing.builtFor.approvedAt ? '' : ' (drawing not approved)'}</span>
            : routing.latestDrawing
              ? <span className="text-foreground">{routing.latestDrawing.drawingNo} Rev {routing.latestDrawing.revision} (set on approval)</span>
              : <span className="text-destructive">no drawing on the item</span>}
        </span>
      </div>

      <RoutingProcessEditor routing={routing} readOnly={readOnly} onDirtyChange={setDirty} />
    </div>
  )
}
