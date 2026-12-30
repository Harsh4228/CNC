/**
 * ItemRoutingPanel — full manufacturing routing view for the Item Detail page.
 *
 * For each routing operation it shows (read-only accordion):
 *   • Summary bar:  setup/cycle time · fixture · QC method
 *   • Machining parameters: cutting speed, feed, depth, RPM, coolant, surface finish
 *   • Work instructions (free text)
 *   • Drawing dimensions linked to this operation (from drawing_dimensions.routing_operation_id)
 *   • Cutting tools list
 *   • Inspection gauges list
 *   • NC program reference
 *
 * Edit flow (page in Edit mode):
 *   • The full process sheet (RoutingProcessEditor): steps, parameters, tooling, quality checks, instructions
 *   • Save changes → PUT /routings/:id/operations; existing steps keep their ids (dimension / NC links stay)
 *   • One routing per item — edited in place; saving puts an approved routing back to Draft
 *   • Approve → POST /routings/:id/approve; Mark reviewed when the drawing changed
 *   • Import from NX (NxImportButton): an NX CAM part's setups, tools and times → review → replaces the steps
 */
import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, GitBranch, History } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { RoutingHistoryDialog } from './RoutingHistoryDialog'
import { PlanWithAiButton, DimensionLinksCard, useLinksPlace } from './RoutingPlanAndLinks'
import { NxImportButton } from './NxImportButton'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { useEditAction } from '@/components/shared/editModeContext'
import { usePermissions } from '@/hooks/usePermissions'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { RoutingProcessEditor } from './RoutingProcessEditor'
import { formatDate } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { OperationCard } from './routing/OperationCard'
import { confirmAction } from '@/lib/confirmAction'

// ── Main panel ────────────────────────────────────────────────────────────────

export function ItemRoutingPanel({ itemId, itemCode }: { itemId: string; itemCode: string }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  // Action buttons show to everyone who may change the routing; in View mode a click switches to Edit mode first
  const canEditRouting = usePermissions().can('engineering.edit')
  const withEdit = useEditAction()

  // The item's one routing (created empty as Draft the first time) with its dimensions per operation.
  // Query key starts with 'routing-full-bulk' so NC / drawing screens refresh it when they change steps.
  const { data, isLoading } = useQuery({
    queryKey: ['routing-full-bulk', 'item', itemId],
    queryFn: async () => {
      const routing = await masterApi.getItemRouting(itemId)
      const dims = await masterApi.getRoutingDimensions(routing.id)
      const dimMap = new Map<string, any[]>()
      ;(dims?.byOperation ?? []).forEach((group: any) => dimMap.set(group.routingOperationId, group.dimensions ?? []))
      return { routing, dimMap }
    },
    staleTime: 30_000,
  })
  const routing: any = data?.routing
  const ops: any[] = routing?.operations ?? []
  const dimMap = data?.dimMap ?? new Map<string, any[]>()

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['item', itemId] })  // release blockers depend on the routing
    qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
    qc.invalidateQueries({ queryKey: ['item-routing-ops', itemId] })
    qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
    qc.invalidateQueries({ queryKey: ['revision-routings'] })
  }

  const [historyOpen, setHistoryOpen] = useState(false)
  const [linksPlace, setLinksPlace] = useLinksPlace()
  // The setup the dimensions window was opened from: picked in it to start with
  const [linksStep, setLinksStep] = useState<{ id: string; at: number } | null>(null)
  // Unsaved changes in the process sheet: approve / AI planning wait until they are saved or discarded
  const [opsDirty, setOpsDirty] = useState(false)

  const approveMutation = useMutation({
    mutationFn: () => masterApi.approveRouting(routing.id),
    onSuccess: () => { refresh(); toast({ title: 'Routing approved' }) },
    onError: (e: unknown) => toast({ title: 'Cannot approve', description: apiMessage(e), variant: 'destructive' }),
  })

  // Admin only: Approved → Draft (reason in the audit log)
  const revertMutation = useMutation({
    mutationFn: (reason: string) => masterApi.revertRoutingApproval(routing.id, reason),
    onSuccess: () => { refresh(); toast({ title: 'Approval reverted — the routing is a draft again' }) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const reviewedMutation = useMutation({
    mutationFn: () => masterApi.markRoutingReviewed(routing.id),
    onSuccess: () => { refresh(); toast({ title: 'Marked as reviewed', description: 'Approve the routing again for the new drawing revision.' }) },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  // Leaving edit mode unmounts the editor (its unsaved changes are dropped)
  useEffect(() => { if (!editing) setOpsDirty(false) }, [editing])

  // ─────────────────────────────────────────────────────────────────────────

  if (isLoading) return <MachineLoader label="Loading routing..." size="sm" />
  if (!routing) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-10 text-muted-foreground">
          <GitBranch className="mb-2 h-8 w-8 opacity-40" />
          <p role="alert" className="text-sm text-destructive">Unable to load routing. Reload the page to try again.</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {/* Which operation makes / checks each dimension: always there, also with unsaved routing edits (the editor
          keeps the checks it adds when it saves). Setups not saved yet are offered after Save. */}
      <DimensionLinksCard itemId={itemId} ops={ops} place={linksPlace} onPlace={setLinksPlace} focusStep={linksStep} />
      {routing.needsReview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">
          <span>
            {routing.builtFor && routing.latestDrawing && routing.builtFor.revision === routing.latestDrawing.revision
              ? <>New drawing revision Rev {routing.builtFor.revision}: this routing started as a copy of the previous revision&apos;s routing (that one is kept for its own revision).</>
              : <>The drawing changed{routing.latestDrawing ? ` (now ${routing.latestDrawing.drawingNo ?? ''} Rev ${routing.latestDrawing.revision})` : ''}
                {routing.builtFor ? ` — this routing was made for Rev ${routing.builtFor.revision}` : ''}.</>}
            {' '}Update the steps, or mark it reviewed if the process stays the same. Quotes can&apos;t be costed until then.
          </span>
          {canEditRouting && (
            <Button size="sm" variant="outline" disabled={reviewedMutation.isPending || opsDirty}
              onClick={() => void confirmAction('Keep the steps as they are for the new drawing revision? The routing then needs approving again.').then((ok) => ok && withEdit(() => reviewedMutation.mutate())())}>
              Mark reviewed
            </Button>
          )}
        </div>
      )}

      <Card>
        {/* ── Routing header ────────────────────────────────────────── */}
        <CardHeader className="space-y-3 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground" aria-hidden>
                <GitBranch className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold leading-tight">Routing</h3>
                  {routing.needsReview
                    ? <Badge variant="warning" className="h-6 px-2 text-xs">Needs review</Badge>
                    : routing.approvedAt
                      ? <Badge variant="success" className="h-6 px-2 text-xs"><Check className="mr-1 h-3 w-3" />Approved</Badge>
                      : <Badge variant="secondary" className="h-6 px-2 text-xs">Draft</Badge>}
                </div>
                {/* What the routing is, once: drawing · steps · approved / changed */}
                <dl className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <div className="flex items-baseline gap-1.5">
                    <dt>Drawing</dt>
                    <dd className="font-medium text-foreground">
                      {routing.builtFor
                        ? <><span className="font-mono">{routing.builtFor.drawingNo ?? ''}</span> Rev {routing.builtFor.revision}</>
                        : 'Not linked'}
                    </dd>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <dt>Steps</dt>
                    <dd className="font-medium tabular-nums text-foreground">{ops.length}</dd>
                  </div>
                  {routing.approvedAt && !routing.needsReview && (
                    <div className="flex items-baseline gap-1.5">
                      <dt>Approved</dt>
                      <dd className="font-medium text-foreground">{formatDate(routing.approvedAt)}</dd>
                    </div>
                  )}
                  <div className="flex items-baseline gap-1.5">
                    <dt>Last changed</dt>
                    <dd className="font-medium text-foreground">{routing.updatedAt ? formatDate(routing.updatedAt) : '—'}</dd>
                  </div>
                </dl>
                {/* Other revisions keep their own routing: "Make current" on that revision (Drawings tab) brings it back */}
                {(routing.keptForRevisions ?? []).length > 0 && (
                  <span className="mt-1 block text-xs text-muted-foreground" title="Make that revision current in the Drawings tab to use its routing again">
                    Kept for {(routing.keptForRevisions as { drawingNo: string | null; revision: string; approved: boolean }[])
                      .map(k => `Rev ${k.revision}${k.approved ? '' : ' (draft)'}`).join(', ')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {canEditRouting && !opsDirty && <PlanWithAiButton itemId={itemId} hasOps={ops.length > 0} />}
              {canEditRouting && !opsDirty && <NxImportButton itemId={itemId} />}

              {canEditRouting && !routing.approvedAt && !opsDirty && ops.length > 0 && (
                <Button size="sm" variant="outline"
                  className="text-green-600 border-green-300 hover:bg-green-50"
                  onClick={() => void confirmAction('Approve the routing? Quotes and production then use these steps.').then((ok) => ok && withEdit(() => approveMutation.mutate())())}
                  disabled={approveMutation.isPending || routing.needsReview}
                  title={routing.needsReview ? 'Review the routing first' : undefined}>
                  <Check className="mr-1 h-3 w-3" /> Approve
                </Button>
              )}

              {routing.approvedAt && !opsDirty && (
                <RevertButton what="routing approval" permission="routings.revert" isPending={revertMutation.isPending}
                  consequence="The routing goes back to Draft (its steps stay as they are; the approval stays in History). Quotes from it can't be sent until it is approved again."
                  onRevert={(reason) => revertMutation.mutate(reason)} />
              )}

              {/* Approved versions (read-only snapshots taken at each approval) */}
              <Button size="sm" variant="outline" onClick={() => setHistoryOpen(true)}>
                <History className="mr-1 h-3 w-3" /> History
              </Button>
            </div>
          </div>
          {editing && (
            <p className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Pick a step on the left to set its machine, timing, tools, dimensions and work instruction. <b>Save</b> at the top saves every change.
            </p>
          )}
        </CardHeader>
        <div className="border-t" />

        <CardContent className="p-0 mt-3">
          {editing ? (
            // ── Edit mode: the full process sheet (same editor as Master → Routings) ──
            <div className="px-4 pb-4">
              <RoutingProcessEditor routing={routing} readOnly={false} onSaved={refresh} onDirtyChange={setOpsDirty} itemCode={itemCode} onOpenDimensions={(stepId) => { if (stepId) setLinksStep({ id: stepId, at: Date.now() }); setLinksPlace('window') }} />
            </div>
          ) : ops.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">
              No operations yet. Click &quot;Edit&quot; at the top to add them — by hand or with AI.
            </p>
          ) : (
            // ── View mode: read-only operations with their dimensions, tools, gauges and NC ──
            <div className="divide-y border-t">
              {ops.map((op: any) => (
                <OperationCard
                  key={op.id}
                  op={op}
                  dimensions={dimMap.get(op.id) ?? []}
                  itemCode={itemCode}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <RoutingHistoryDialog routingId={routing.id} open={historyOpen} onOpenChange={setHistoryOpen} />
    </div>
  )
}
