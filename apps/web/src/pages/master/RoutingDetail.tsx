import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { CheckCircle, AlertTriangle, History } from 'lucide-react'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { RoutingProcessEditor } from './RoutingProcessEditor'
import { RoutingHistoryDialog } from './RoutingHistoryDialog'
import { apiMessage } from '@/lib/errors'

export default function RoutingDetail() {
  return (
    <DetailPage>
      <RoutingDetailPage />
    </DetailPage>
  )
}

function RoutingDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const { canEdit } = usePermissions()
  // Unsaved changes in the process sheet: approve / mark reviewed wait until they are saved or discarded
  const [dirty, setDirty] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const { data: routing, isLoading } = useQuery({
    queryKey: ['routing', id],
    queryFn: () => masterApi.getRouting(id),
    enabled: !!id,
  })

  const approveMutation = useMutation({
    mutationFn: () => masterApi.approveRouting(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      toast({ title: 'Routing approved' })
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  const reviewMutation = useMutation({
    mutationFn: () => masterApi.markRoutingReviewed(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      toast({ title: 'Routing marked as reviewed', description: 'It now points at the latest drawing revision. Approve it again when ready.' })
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  // Admin only: Approved → Draft (reason in the audit log)
  const revertMutation = useMutation({
    mutationFn: (reason: string) => masterApi.revertRoutingApproval(id, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing', id] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      toast({ title: 'Approval reverted — the routing is a draft again' })
    },
    onError: (err: unknown) => toast({ title: 'Error', description: apiMessage(err), variant: 'destructive' }),
  })

  // View mode makes the editor read-only, which drops its unsaved changes
  useEffect(() => { if (!editing) setDirty(false) }, [editing])

  if (isLoading) return <MachineLoader label="Loading routing..." />
  if (!routing) return <div className="p-8 text-center text-muted-foreground">Routing not found</div>

  // Only an old routing (kept for job-card history) is read-only; an approved one can be edited — saving puts it back to Draft
  const readOnly = !routing.isActive || !editing
  const opCount = routing.operations?.length ?? 0
  const itemName = routing.item?.name || ''

  return (
    <div className="space-y-6">
      <DetailHeader
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings', href: '/master/routings' }, { label: itemName }]}
        title={`Routing: ${itemName}`}
        badges={<>
          {routing.isActive && (routing.needsReview
            ? <Badge variant="warning" className="text-xs">Needs review</Badge>
            : routing.approvedAt
              ? <Badge variant="success" className="text-xs">Approved</Badge>
              : <Badge variant="secondary" className="text-xs">Draft</Badge>)}
          {!routing.isActive && <Badge variant="outline" className="text-xs">Old routing — read only</Badge>}
        </>}
        subtitle={<>
          Item code <span className="font-mono text-foreground">{routing.item?.code ?? ''}</span>
          {routing.item?.drawingNo && <> · Drawing <span className="font-mono text-foreground">{routing.item.drawingNo}</span></>}
          {routing.builtFor && <> · built for <span className="font-mono text-foreground">{routing.builtFor.drawingNo} Rev {routing.builtFor.revision}</span></>}
        </>}
        backTo="/master/routings"
        // Old routings stay read-only
        canEdit={routing.isActive && canEdit('master/routings')}
        actions={<>
          {editing && routing.isActive && routing.status === 'DRAFT' && !dirty && !routing.needsReview && (
            <Button variant="outline" className="border-green-300 text-green-600 hover:bg-green-50"
              onClick={() => approveMutation.mutate()} disabled={approveMutation.isPending}>
              <CheckCircle className="mr-2 h-4 w-4" />
              {approveMutation.isPending ? 'Approving...' : 'Approve Routing'}
            </Button>
          )}
          {routing.isActive && routing.approvedAt && !dirty && (
            <RevertButton what="routing approval" permission="routings.revert" size="default" isPending={revertMutation.isPending}
              consequence="The routing goes back to Draft (its steps stay as they are; the approval stays in History). Quotes from it can't be sent until it is approved again."
              onRevert={(reason) => revertMutation.mutate(reason)} />
          )}
          {/* Approved versions (read-only snapshots taken at each approval) */}
          <Button variant="outline" onClick={() => setHistoryOpen(true)}>
            <History className="mr-2 h-4 w-4" />History
          </Button>
        </>}
      />

      {/* Drawing changed since this routing was built */}
      {routing.needsReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Drawing <b className="font-mono">{routing.latestDrawing?.drawingNo}</b> is now <b>Rev {routing.latestDrawing?.revision}</b>
              {routing.builtFor ? <> but this routing was built for <b>Rev {routing.builtFor.revision}</b></> : null}. Review the process:
              {editing
                ? ' update the steps below if it changes, or mark it reviewed if it doesn\'t.'
                : ' click Edit to update the steps, or to mark it reviewed if the process stays the same.'}
            </span>
          </p>
          {editing && routing.isActive && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => reviewMutation.mutate()} disabled={reviewMutation.isPending || dirty}
                title={dirty ? 'Save or discard the changes first' : undefined}>
                {reviewMutation.isPending ? 'Saving...' : 'No process change — Mark Reviewed'}
              </Button>
            </div>
          )}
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

      {/* View mode: read-only; Edit mode: editable, saved by the page's Save */}
      <RoutingProcessEditor routing={routing} readOnly={readOnly} onDirtyChange={setDirty} />

      <RoutingHistoryDialog routingId={routing.id} open={historyOpen} onOpenChange={setHistoryOpen} />
    </div>
  )
}
