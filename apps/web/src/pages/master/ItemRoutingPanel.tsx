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
 */
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown, ChevronRight, X, Check,
  GitBranch, Wrench, Gauge, BookOpen, Star, History,
  Cpu, Ruler, Sparkles, FileCode, ClipboardCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { NcProgramDialog } from './NcProgramDialog'
import { RoutingHistoryDialog } from './RoutingHistoryDialog'
import { PlanWithAiButton, DimensionLinksCard } from './RoutingPlanAndLinks'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { RoutingProcessEditor } from './RoutingProcessEditor'
import { formatDate } from '@/lib/utils'


// ── Helpers ───────────────────────────────────────────────────────────────────

function computeLimits(nominal: string | null, plus: string | null, minus: string | null) {
  const n = parseFloat(nominal ?? '')
  const p = parseFloat(plus ?? '')
  const m = parseFloat(minus ?? '')
  if (isNaN(n)) return { ul: null, ll: null }
  return {
    ul: isNaN(p) ? null : (n + Math.abs(p)).toFixed(4),
    ll: isNaN(m) ? null : (n - Math.abs(m)).toFixed(4),
  }
}

function InfoPill({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium">{value}</span>
    </span>
  )
}

// ── Operation accordion card (read-only) ──────────────────────────────────────

function OperationCard({
  op,
  dimensions,
  itemCode,
}: {
  op: any
  dimensions: any[]
  itemCode: string
}) {
  const [open, setOpen] = useState(false)
  const [ncOpen, setNcOpen] = useState(false)
  const navigate = useNavigate()
  // New Setting Approval Report (F-QA-11) filled from this step: tooling + linked dimensions
  const settingApproval = () => navigate(`/quality/setting-approval?routingOperationId=${op.id}`)

  const hasMachining = op.cuttingSpeedMmin || op.feedMmRev || op.depthOfCutMm || op.spindleRpm || op.coolantType || op.surfaceFinishRa
  const hasTools = (op.tools ?? []).length > 0
  const hasGauges = (op.gauges ?? []).length > 0
  const hasDims = dimensions.length > 0

  return (
    <div className={`rounded-md border ${open ? 'shadow-sm' : ''}`}>
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
      >
        {open
          ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        }
        <span className="flex items-center gap-2 flex-1 min-w-0">
          <span className="font-mono text-sm font-bold text-primary">
            Op {op.sequence}
          </span>
          <span className="font-medium truncate">{op.operation?.name ?? 'Unknown Operation'}</span>
          {op.machineType && (
            <Badge variant="outline" className="hidden sm:inline-flex text-xs shrink-0">
              {op.machineType}
            </Badge>
          )}
          {op.isExternal && (
            <Badge variant="secondary" className="text-xs shrink-0">External</Badge>
          )}
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
          {op.setupTimeMin && <span>Setup: {op.setupTimeMin} min</span>}
          {op.cycleTimeMin && <span>Cycle: {op.cycleTimeMin} min</span>}
          {hasDims && (
            <Badge variant="outline" className="text-xs">
              <Ruler className="mr-1 h-3 w-3" />
              {dimensions.length} dim{dimensions.length !== 1 ? 's' : ''}
            </Badge>
          )}
          {hasTools && (
            <Badge variant="outline" className="text-xs">
              <Wrench className="mr-1 h-3 w-3" />
              {op.tools.length}
            </Badge>
          )}
          {op.ncProgramRef && (
            <Badge variant="outline" className="text-xs font-mono">
              <FileCode className="mr-1 h-3 w-3" />{op.ncProgramRef}
            </Badge>
          )}
          {!op.isExternal && (
            <span
              role="button"
              tabIndex={0}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 text-xs text-purple-700 hover:bg-purple-100"
              onClick={(e) => { e.stopPropagation(); setNcOpen(true) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setNcOpen(true) } }}
            >
              <Sparkles className="h-3 w-3" />
              {op.ncProgramRef ? 'New NC Version' : 'NC Program'}
            </span>
          )}
          {!op.isExternal && op.settingApprovalRequired !== false && (
            <span
              role="button"
              tabIndex={0}
              title="New setting approval report for this step, filled with its tooling and dimensions"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 text-xs text-teal-800 hover:bg-teal-100"
              onClick={(e) => { e.stopPropagation(); settingApproval() }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); settingApproval() } }}
            >
              <ClipboardCheck className="h-3 w-3" />
              Setting approval
            </span>
          )}
        </span>
      </button>

      {/* ── Expanded body ──────────────────────────────────────────────── */}
      {open && (
        <div className="border-t divide-y">

          {/* Summary bar */}
          <div className="flex flex-wrap gap-2 px-4 py-3 bg-muted/20">
            <InfoPill label="Setup" value={op.setupTimeMin ? `${op.setupTimeMin} min` : null} />
            <InfoPill label="Cycle" value={op.cycleTimeMin ? `${op.cycleTimeMin} min` : null} />
            <InfoPill label="Machine" value={op.machineType} />
            <InfoPill label="Fixture" value={op.fixtureCode} />
            <InfoPill label="QC" value={
              op.qualityCheckType
                ? op.inspectionFrequency
                  ? `${op.qualityCheckType} — every ${op.inspectionFrequency} pcs`
                  : op.qualityCheckType
                : null
            } />
            <InfoPill label="NC Prog" value={op.ncProgramRef} />
            {!op.isExternal && op.settingApprovalRequired !== false && (
              <InfoPill label="Setting approval" value="first 5 pcs" />
            )}
            {op.isExternal && <InfoPill label="Vendor" value={op.vendor?.name} />}
          </div>

          {/* Machining parameters */}
          {hasMachining && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <Cpu className="h-3 w-3" /> Machining Parameters
              </p>
              <div className="flex flex-wrap gap-2">
                <InfoPill label="Speed" value={op.cuttingSpeedMmin ? `${op.cuttingSpeedMmin} m/min` : null} />
                <InfoPill label="Feed" value={op.feedMmRev ? `${op.feedMmRev} mm/rev` : null} />
                <InfoPill label="Depth of cut" value={op.depthOfCutMm ? `${op.depthOfCutMm} mm` : null} />
                <InfoPill label="Spindle" value={op.spindleRpm ? `${op.spindleRpm} RPM` : null} />
                <InfoPill label="Coolant" value={op.coolantType} />
                <InfoPill label="Surface finish Ra" value={op.surfaceFinishRa ? `${op.surfaceFinishRa} µm` : null} />
              </div>
            </div>
          )}

          {/* Work instructions */}
          {op.workInstructions && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <BookOpen className="h-3 w-3" /> Work Instructions
              </p>
              <p className="whitespace-pre-wrap text-sm">{op.workInstructions}</p>
            </div>
          )}

          {/* Tools + planning notes from the process plan */}
          {op.notes && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</p>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">{op.notes}</p>
            </div>
          )}

          {/* Drawing dimensions */}
          {hasDims && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <Ruler className="h-3 w-3" /> Drawing Dimensions ({dimensions.length})
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b">
                      <th className="pb-1 text-left font-medium text-muted-foreground w-8">#</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Feature</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Qty</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Type</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Nominal</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">+Tol</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">−Tol</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground text-green-700">UL</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground text-red-700">LL</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Unit</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Instrument</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {dimensions.map((dim: any) => {
                      const ul = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MIN' ? null : dim.upperLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ul
                      const ll = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MAX' ? null : dim.lowerLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ll
                      return (
                        <tr
                          key={dim.id}
                          className={dim.isCritical ? 'bg-amber-50/60' : 'hover:bg-muted/20'}
                        >
                          <td className="py-1 font-mono">
                            {dim.isCritical && <Star className="inline h-3 w-3 fill-amber-400 text-amber-400 mr-0.5" />}
                            {dim.balloonNo ?? '—'}
                          </td>
                          <td className="py-1 font-medium">{dim.dimensionName}</td>
                          <td className="py-1 text-right font-mono">{dim.quantity > 1 ? `${dim.quantity}X` : '1'}</td>
                          <td className="py-1">
                            <Badge variant="outline" className="text-[10px] px-1 py-0">{dim.dimensionType}</Badge>
                          </td>
                          <td className="py-1 text-right font-mono">{dim.nominalValue ?? '—'}</td>
                          <td className="py-1 text-right font-mono text-muted-foreground">{dim.toleranceText ?? dim.tolerancePlus ?? '—'}</td>
                          <td className="py-1 text-right font-mono text-muted-foreground">{dim.limitType && dim.limitType !== 'BILATERAL' && dim.limitType !== 'NONE' ? dim.limitType : dim.toleranceMinus ?? '—'}</td>
                          <td className="py-1 text-right font-mono text-green-700">{ul ?? '—'}</td>
                          <td className="py-1 text-right font-mono text-red-700">{ll ?? '—'}</td>
                          <td className="py-1 text-muted-foreground">{dim.unit ?? '—'}</td>
                          <td className="py-1 text-muted-foreground">{dim.measuringInstrument ?? '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tools */}
          {hasTools && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <Wrench className="h-3 w-3" /> Cutting Tools ({op.tools.length})
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b">
                      <th className="pb-1 text-left font-medium text-muted-foreground">Pos.</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Tool</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Type</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Insert Grade</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Qty</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Life (pcs)</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Speed (m/min)</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Feed (mm/rev)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {op.tools.map((t: any) => (
                      <tr key={t.id} className="hover:bg-muted/20">
                        <td className="py-1 font-mono">{t.toolPosition ?? '—'}</td>
                        <td className="py-1 font-medium">{t.tool?.name ?? '—'}</td>
                        <td className="py-1 text-muted-foreground">{t.tool?.type ?? '—'}</td>
                        <td className="py-1">{t.insertGrade ?? '—'}</td>
                        <td className="py-1 text-right">{t.quantity}</td>
                        <td className="py-1 text-right">{t.expectedLifePieces ?? '—'}</td>
                        <td className="py-1 text-right">{t.cuttingSpeedMmin ?? '—'}</td>
                        <td className="py-1 text-right">{t.feedMmRev ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Gauges */}
          {hasGauges && (
            <div className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <Gauge className="h-3 w-3" /> Inspection Gauges ({op.gauges.length})
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b">
                      <th className="pb-1 text-left font-medium text-muted-foreground">Gauge</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Parameter</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">Nominal (mm)</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">+Tol</th>
                      <th className="pb-1 text-right font-medium text-muted-foreground">−Tol</th>
                      <th className="pb-1 text-left font-medium text-muted-foreground">Check Freq.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {op.gauges.map((g: any) => (
                      <tr key={g.id} className="hover:bg-muted/20">
                        <td className="py-1 font-medium">{g.gauge?.name ?? '—'}</td>
                        <td className="py-1">{g.parameter ?? '—'}</td>
                        <td className="py-1 text-right font-mono">{g.nominalMm ?? '—'}</td>
                        <td className="py-1 text-right font-mono text-green-700">{g.tolerancePlusMm != null ? `+${g.tolerancePlusMm}` : '—'}</td>
                        <td className="py-1 text-right font-mono text-red-700">{g.toleranceMinusMm != null ? `-${g.toleranceMinusMm}` : '—'}</td>
                        <td className="py-1">{g.checkFrequency ? `Every ${g.checkFrequency} pcs` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Empty state */}
          {!hasMachining && !op.workInstructions && !hasDims && !hasTools && !hasGauges && (
            <div className="px-4 py-3 text-sm text-muted-foreground italic">
              No additional details defined for this operation. Click Edit Operations to add machining parameters, work instructions, tools and gauges.
            </div>
          )}
        </div>
      )}

      <NcProgramDialog op={op} itemCode={itemCode} open={ncOpen} onOpenChange={setNcOpen} />
    </div>
  )
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function ItemRoutingPanel({ itemId, itemCode }: { itemId: string; itemCode: string }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()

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
  // Unsaved changes in the process sheet: approve / AI planning wait until they are saved or discarded
  const [opsDirty, setOpsDirty] = useState(false)

  const approveMutation = useMutation({
    mutationFn: () => masterApi.approveRouting(routing.id),
    onSuccess: () => { refresh(); toast({ title: 'Routing approved' }) },
    onError: (e: any) => toast({ title: 'Cannot approve', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // Admin only: Approved → Draft (reason in the audit log)
  const revertMutation = useMutation({
    mutationFn: (reason: string) => masterApi.revertRoutingApproval(routing.id, reason),
    onSuccess: () => { refresh(); toast({ title: 'Approval reverted — the routing is a draft again' }) },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const reviewedMutation = useMutation({
    mutationFn: () => masterApi.markRoutingReviewed(routing.id),
    onSuccess: () => { refresh(); toast({ title: 'Marked as reviewed', description: 'Approve the routing again for the new drawing revision.' }) },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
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
      {routing.needsReview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm text-yellow-900">
          <span>
            The drawing changed{routing.latestDrawing ? ` (now ${routing.latestDrawing.drawingNo ?? ''} Rev ${routing.latestDrawing.revision})` : ''}
            {routing.builtFor ? ` — this routing was made for Rev ${routing.builtFor.revision}` : ''}.
            Update the steps, or mark it reviewed if the process stays the same. Quotes can&apos;t be costed until then.
          </span>
          {editing && (
            <Button size="sm" variant="outline" disabled={reviewedMutation.isPending || opsDirty}
              onClick={() => window.confirm('Keep the steps as they are for the new drawing revision? The routing then needs approving again.') && reviewedMutation.mutate()}>
              Mark reviewed
            </Button>
          )}
        </div>
      )}

      <Card>
        {/* ── Routing header ────────────────────────────────────────── */}
        <CardHeader className="pb-0">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <GitBranch className="h-4 w-4 text-muted-foreground" />
              <span className="font-semibold">Routing</span>
              {routing.needsReview
                ? <Badge variant="warning" className="text-xs">Needs review</Badge>
                : routing.approvedAt ? (
                  <Badge className="text-xs bg-green-100 text-green-700 border-green-200">
                    <Check className="mr-1 h-3 w-3" />
                    Approved {formatDate(routing.approvedAt)}
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="text-xs">Draft</Badge>
                )}
              {routing.builtFor && (
                <Badge variant="outline" className="text-xs font-normal">
                  for drawing {routing.builtFor.drawingNo ?? ''} Rev {routing.builtFor.revision}
                </Badge>
              )}
              <span className="text-xs text-muted-foreground">
                {ops.length} operation{ops.length !== 1 ? 's' : ''}
                {routing.updatedAt ? ` · changed ${formatDate(routing.updatedAt)}` : ''}
              </span>
            </div>

            <div className="flex gap-2 flex-wrap">
              {editing && !opsDirty && <PlanWithAiButton itemId={itemId} hasOps={ops.length > 0} />}

              {editing && !routing.approvedAt && !opsDirty && ops.length > 0 && (
                <Button size="sm" variant="outline"
                  className="text-green-600 border-green-300 hover:bg-green-50"
                  onClick={() => window.confirm('Approve the routing? Quotes and production then use these steps.') && approveMutation.mutate()}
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
            <p className="mt-2 text-xs text-muted-foreground">
              Open a step&apos;s <b>Edit details</b> for its parameters, tooling, quality checks and work instructions. Save changes when done.
            </p>
          )}
        </CardHeader>

        <CardContent className="p-0 mt-3">
          {editing ? (
            // ── Edit mode: the full process sheet (same editor as Master → Routings) ──
            <div className="px-4 pb-4">
              <RoutingProcessEditor routing={routing} readOnly={false} onSaved={refresh} onDirtyChange={setOpsDirty} itemCode={itemCode} />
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
      {/* Which operation makes / checks each dimension of the primary drawing (saved steps only) */}
      {!opsDirty && <DimensionLinksCard itemId={itemId} ops={ops} />}

      <RoutingHistoryDialog routingId={routing.id} open={historyOpen} onOpenChange={setHistoryOpen} />
    </div>
  )
}
