import { DataTable } from '@/components/shared/DataTable'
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
  Cpu, Ruler, Sparkles, FileCode, ClipboardCheck, Printer,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { WORK_KINDS, workTypeOf } from '@/lib/workType'
import { masterApi, qualityApi } from '@/lib/api'
import { printInNewWindow, qualityDocument, settingApprovalPart, type PrintContext, type SettingApprovalDoc } from '@/lib/qualityDocs'
import { useAuth } from '@/hooks/useAuth'
import { useTenantSettings } from '@/hooks/useTenantSettings'
import { StepNcPanel } from '@/components/engineering/StepNcPanel'
import { RoutingHistoryDialog } from './RoutingHistoryDialog'
import { PlanWithAiButton, DimensionLinksCard } from './RoutingPlanAndLinks'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { RoutingProcessEditor } from './RoutingProcessEditor'
import { formatDate } from '@/lib/utils'
import { formatStepTime } from '@/lib/stepTime'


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
  const { user } = useAuth()
  const printCtx: PrintContext = {
    company: (useTenantSettings() as { company_name?: string }).company_name ?? '',
    printedBy: user?.employeeCode ?? user?.username ?? user?.name ?? '',
  }
  // Blank F-QA-11 of this step to fill in by hand: item, tooling and the linked dimensions with their limits
  const printBlank = () => {
    void printInNewWindow(async () => {
      const p = await qualityApi.getSettingApprovalPrefill({ routingOperationId: op.id }) as {
        header: Partial<SettingApprovalDoc>; context: { step: string }; machineParams: any[]; productParams: any[]; warnings: string[]
      }
      const doc: SettingApprovalDoc = { ...p.header, approvalNo: '', status: '', machineParams: p.machineParams, productParams: p.productParams }
      return qualityDocument(`${p.header.itemCode ?? itemCode} ${p.context.step} — setting approval (blank)`, [settingApprovalPart(doc, true, printCtx)])
    }).then((ok) => { if (!ok) toast({ title: 'Allow pop-ups to print', variant: 'destructive' }) })
      .catch((e) => toast({ title: 'Sheet not ready', description: e?.response?.data?.message, variant: 'destructive' }))
  }

  // Machine / In-house / Outside: only machine steps have NC programs and setting approval
  const kind = workTypeOf(op, op.operation?.operationType)
  const KindIcon = WORK_KINDS[kind].icon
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
          <Badge variant="outline" className={`text-xs shrink-0 gap-1 ${WORK_KINDS[kind].tone}`}>
            <KindIcon className="h-3 w-3" />{WORK_KINDS[kind].label}
          </Badge>
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
          {op.setupTimeMin && <span>Setup: {op.setupTimeMin} min</span>}
          {op.cycleTimeMin && <span>Cycle: {formatStepTime(op.cycleTimeMin)}</span>}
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
          {kind === 'MACHINE' && (
            <span
              role="button"
              tabIndex={0}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 text-xs text-purple-700 hover:bg-purple-100"
              aria-expanded={ncOpen}
              onClick={(e) => { e.stopPropagation(); setNcOpen(v => !v) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setNcOpen(v => !v) } }}
            >
              <Sparkles className="h-3 w-3" />
              {ncOpen ? 'Hide NC program' : 'Setup & NC program'}
            </span>
          )}
          {kind === 'MACHINE' && op.settingApprovalRequired !== false && (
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
          {kind === 'MACHINE' && op.settingApprovalRequired !== false && (
            <span
              role="button"
              tabIndex={0}
              title="Print the blank setting approval sheet of this step (tooling, characteristics and limits) to fill in by hand"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-teal-200 bg-white px-2 text-xs text-teal-800 hover:bg-teal-50"
              onClick={(e) => { e.stopPropagation(); printBlank() }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); printBlank() } }}
            >
              <Printer className="h-3 w-3" />
              Blank sheet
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
            <InfoPill label="Cycle" value={op.cycleTimeMin ? formatStepTime(op.cycleTimeMin) : null} />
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
            {kind === 'OUTSIDE' && <InfoPill label="Vendor" value={op.vendor?.name} />}
            {kind === 'OUTSIDE' && op.vendorDays && <InfoPill label="Back in" value={`${op.vendorDays} days`} />}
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
                <DataTable<NonNullable<typeof dimensions>[number], unknown> tableId="pages-master-item-routing-panel-detail-1" data={dimensions ?? []} columns={[
                    {
                        id: 'isCritical', header: "#", accessorFn: (dim, index) => [dim?.isCritical && <Star className="inline h-3 w-3 fill-amber-400 text-amber-400 mr-0.5"/>, dim?.balloonNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 font-mono">{dim.isCritical && <Star className="inline h-3 w-3 fill-amber-400 text-amber-400 mr-0.5"/>}{dim.balloonNo ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'dimensionName', header: "Feature", accessorFn: (dim, index) => dim?.dimensionName, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 font-medium">{dim.dimensionName}</div>;
                        }
                    },
                    {
                        id: 'quantity', header: "Qty", accessorFn: (dim, index) => `${dim?.quantity}X`, meta: { filterType: 'number' }, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono">{dim.quantity > 1 ? `${dim.quantity}X` : '1'}</div>;
                        }
                    },
                    {
                        id: 'dimensionType', header: "Type", accessorFn: (dim, index) => dim?.dimensionType, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1"><Badge variant="outline" className="text-2xs px-1 py-0">{dim.dimensionType}</Badge></div>;
                        }
                    },
                    {
                        id: 'nominalValue', header: "Nominal", accessorFn: (dim, index) => dim?.nominalValue, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono">{dim.nominalValue ?? '—'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'toleranceText', header: "+Tol", accessorFn: (dim, index) => dim?.toleranceText ?? dim?.tolerancePlus, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono text-muted-foreground">{dim.toleranceText ?? dim.tolerancePlus ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'limitType', header: "−Tol", accessorFn: (dim, index) => dim?.limitType, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono text-muted-foreground">{dim.limitType && dim.limitType !== 'BILATERAL' && dim.limitType !== 'NONE' ? dim.limitType : dim.toleranceMinus ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'column7', header: "UL", accessorFn: (dim, index) => { const ul = dim?.limitType === 'REF' ? 'REF' : dim?.limitType === 'MIN' ? null : dim?.upperLimit ?? computeLimits(dim?.nominalValue, dim?.tolerancePlus, dim?.toleranceMinus)?.ul; return ul; }, cell: ({ row }) => {
                            const dim = row.original;
                            const ul = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MIN' ? null : dim.upperLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ul;
                            return <div className="py-1 text-right font-mono text-green-700">{ul ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'column8', header: "LL", accessorFn: (dim, index) => { const ll = dim?.limitType === 'REF' ? 'REF' : dim?.limitType === 'MAX' ? null : dim?.lowerLimit ?? computeLimits(dim?.nominalValue, dim?.tolerancePlus, dim?.toleranceMinus)?.ll; return ll; }, cell: ({ row }) => {
                            const dim = row.original;
                            const ll = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MAX' ? null : dim.lowerLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ll;
                            return <div className="py-1 text-right font-mono text-red-700">{ll ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'unit', header: "Unit", accessorFn: (dim, index) => dim?.unit, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-muted-foreground">{dim.unit ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'measuringInstrument', header: "Instrument", accessorFn: (dim, index) => dim?.measuringInstrument, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-muted-foreground">{dim.measuringInstrument ?? '—'}</div>;
                        }
                    }
                ]} />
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
                <DataTable<NonNullable<NonNullable<typeof op>['tools']>[number], unknown> tableId="pages-master-item-routing-panel-detail-2" data={op.tools ?? []} columns={[
                    {
                        id: 'toolPosition', header: "Pos.", accessorFn: (t, index) => t?.toolPosition, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 font-mono">{t.toolPosition ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'tool', header: "Tool", accessorFn: (t, index) => t?.tool?.name, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 font-medium">{t.tool?.name ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'tool2', header: "Type", accessorFn: (t, index) => t?.tool?.type, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-muted-foreground">{t.tool?.type ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'insertGrade', header: "Insert", accessorFn: (t, index) => t?.insert?.code ?? t?.insertGrade, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1">{t.insert ? [t.insert.code, t.insert.grade].filter(Boolean).join(' · ') : t.insertGrade ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'quantity', header: "Qty", accessorFn: (t, index) => t?.quantity, meta: { filterType: 'number' }, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.quantity}</div>;
                        }
                    },
                    {
                        id: 'expectedLifePieces', header: "Pcs / edge or life", accessorFn: (t, index) => t?.expectedLifePieces, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.expectedLifePieces ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'cuttingSpeedMmin', header: "Speed (m/min)", accessorFn: (t, index) => t?.cuttingSpeedMmin, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.cuttingSpeedMmin ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'feedMmRev', header: "Feed (mm/rev)", accessorFn: (t, index) => t?.feedMmRev, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.feedMmRev ?? '—'}</div>;
                        }
                    }
                ]} />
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
                <DataTable<NonNullable<NonNullable<typeof op>['gauges']>[number], unknown> tableId="pages-master-item-routing-panel-detail-3" data={op.gauges ?? []} columns={[
                    {
                        id: 'gauge', header: "Gauge", accessorFn: (g, index) => g?.gauge?.name, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 font-medium">{g.gauge?.name ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'parameter', header: "Parameter", accessorFn: (g, index) => g?.parameter, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1">{g.parameter ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'nominalMm', header: "Nominal (mm)", accessorFn: (g, index) => g?.nominalMm, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono">{g.nominalMm ?? '—'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'tolerancePlusMm', header: "+Tol", accessorFn: (g, index) => `+${g?.tolerancePlusMm}`, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono text-green-700">{g.tolerancePlusMm != null ? `+${g.tolerancePlusMm}` : '—'}</div>;
                        }
                    },
                    {
                        id: 'toleranceMinusMm', header: "−Tol", accessorFn: (g, index) => `-${g?.toleranceMinusMm}`, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono text-red-700">{g.toleranceMinusMm != null ? `-${g.toleranceMinusMm}` : '—'}</div>;
                        }
                    },
                    {
                        id: 'checkFrequency', header: "Check Freq.", accessorFn: (g, index) => `Every ${g?.checkFrequency} pcs`, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1">{g.checkFrequency ? `Every ${g.checkFrequency} pcs` : '—'}</div>;
                        }
                    }
                ]} />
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

      {/* The step's NC program, right here: setup plan → code → simulation → prove-out & release */}
      {ncOpen && (
        <div className="border-t bg-muted/20 px-4 py-4">
          <StepNcPanel op={op} itemCode={itemCode} />
        </div>
      )}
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
