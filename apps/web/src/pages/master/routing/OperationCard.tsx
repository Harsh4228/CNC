// One routing operation as a read-only card.
import { frequencyText } from '@/lib/checkFrequency'
import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, Wrench, Gauge, BookOpen, Star, Cpu, Ruler, Sparkles, FileCode, ClipboardCheck, Printer } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { WORK_KINDS, workTypeOf } from '@/lib/workType'
import { qualityApi } from '@/lib/api'
import { printInNewWindow, qualityDocument, settingApprovalPart, withLetterhead, type PrintContext, type SettingApprovalDoc } from '@/lib/qualityDocs'
import { useAuth } from '@/hooks/useAuth'
import { useTenantSettings } from '@/hooks/useTenantSettings'
import { StepNcPanel } from '@/components/engineering/StepNcPanel'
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

export function OperationCard({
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
      const [prefill, head] = await Promise.all([qualityApi.getSettingApprovalPrefill({ routingOperationId: op.id }), qualityApi.getLetterhead()])
      const p = prefill as {
        header: Partial<SettingApprovalDoc>; context: { step: string }; machineParams: any[]; productParams: any[]; warnings: string[]
      }
      const doc: SettingApprovalDoc = { ...p.header, approvalNo: '', status: '', machineParams: p.machineParams, productParams: p.productParams }
      return qualityDocument(`${p.header.itemCode ?? itemCode} ${p.context.step} — setting approval (blank)`, [settingApprovalPart(doc, true, withLetterhead(printCtx, head))])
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
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
      >
        {open
          ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        }
        <span className="flex min-w-[14rem] flex-1 items-center gap-2">
          <span className="whitespace-nowrap font-mono text-sm font-bold text-primary">
            Op {op.sequence}
          </span>
          <span className="font-medium">{op.operation?.name ?? 'Unknown Operation'}</span>
          {op.machineType && (
            <Badge variant="outline" className="hidden sm:inline-flex text-xs shrink-0">
              {op.machineType}
            </Badge>
          )}
          <Badge variant="outline" className={`text-xs shrink-0 gap-1 ${WORK_KINDS[kind].tone}`}>
            <KindIcon className="h-3 w-3" />{WORK_KINDS[kind].label}
          </Badge>
        </span>
        <span className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
          {/* Wraps under the name on narrow screens: the name is never squeezed out */}
          {op.setupTimeMin && <span className="whitespace-nowrap">Setup: {op.setupTimeMin} min</span>}
          {op.cycleTimeMin && <span className="whitespace-nowrap">Cycle: {formatStepTime(op.cycleTimeMin)}</span>}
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
                        id: 'isCritical', header: "#", accessorFn: (dim) => [dim?.isCritical && <Star className="inline h-3 w-3 fill-amber-400 text-amber-400 mr-0.5"/>, dim?.balloonNo]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 font-mono">{dim.isCritical && <Star className="inline h-3 w-3 fill-amber-400 text-amber-400 mr-0.5"/>}{dim.balloonNo ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'dimensionName', header: "Feature", accessorFn: (dim) => dim?.dimensionName, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 font-medium">{dim.dimensionName}</div>;
                        }
                    },
                    {
                        id: 'quantity', header: "Qty", accessorFn: (dim) => `${dim?.quantity}X`, meta: { filterType: 'number' }, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono">{dim.quantity > 1 ? `${dim.quantity}X` : '1'}</div>;
                        }
                    },
                    {
                        id: 'dimensionType', header: "Type", accessorFn: (dim) => dim?.dimensionType, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1"><Badge variant="outline" className="text-2xs px-1 py-0">{dim.dimensionType}</Badge></div>;
                        }
                    },
                    {
                        id: 'nominalValue', header: "Nominal", accessorFn: (dim) => dim?.nominalValue, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono">{dim.nominalValue ?? '—'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'toleranceText', header: "+Tol", accessorFn: (dim) => dim?.toleranceText ?? dim?.tolerancePlus, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono text-muted-foreground">{dim.toleranceText ?? dim.tolerancePlus ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'limitType', header: "−Tol", accessorFn: (dim) => dim?.limitType, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-right font-mono text-muted-foreground">{dim.limitType && dim.limitType !== 'BILATERAL' && dim.limitType !== 'NONE' ? dim.limitType : dim.toleranceMinus ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'column7', header: "UL", accessorFn: (dim) => { const ul = dim?.limitType === 'REF' ? 'REF' : dim?.limitType === 'MIN' ? null : dim?.upperLimit ?? computeLimits(dim?.nominalValue, dim?.tolerancePlus, dim?.toleranceMinus)?.ul; return ul; }, cell: ({ row }) => {
                            const dim = row.original;
                            const ul = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MIN' ? null : dim.upperLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ul;
                            return <div className="py-1 text-right font-mono text-green-700">{ul ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'column8', header: "LL", accessorFn: (dim) => { const ll = dim?.limitType === 'REF' ? 'REF' : dim?.limitType === 'MAX' ? null : dim?.lowerLimit ?? computeLimits(dim?.nominalValue, dim?.tolerancePlus, dim?.toleranceMinus)?.ll; return ll; }, cell: ({ row }) => {
                            const dim = row.original;
                            const ll = dim.limitType === 'REF' ? 'REF' : dim.limitType === 'MAX' ? null : dim.lowerLimit ?? computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus).ll;
                            return <div className="py-1 text-right font-mono text-red-700">{ll ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'unit', header: "Unit", accessorFn: (dim) => dim?.unit, cell: ({ row }) => {
                            const dim = row.original;
                            return <div className="py-1 text-muted-foreground">{dim.unit ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'measuringInstrument', header: "Instrument", accessorFn: (dim) => dim?.measuringInstrument, cell: ({ row }) => {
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
                        id: 'toolPosition', header: "Pos.", accessorFn: (t) => t?.toolPosition, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 font-mono">{t.toolPosition ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'tool', header: "Tool", accessorFn: (t) => t?.tool?.name, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 font-medium">{t.tool?.name ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'tool2', header: "Type", accessorFn: (t) => t?.tool?.type, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-muted-foreground">{t.tool?.type ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'insertGrade', header: "Insert", accessorFn: (t) => t?.insert?.code ?? t?.insertGrade, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1">{t.insert ? [t.insert.code, t.insert.grade].filter(Boolean).join(' · ') : t.insertGrade ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'quantity', header: "Qty", accessorFn: (t) => t?.quantity, meta: { filterType: 'number' }, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.quantity}</div>;
                        }
                    },
                    {
                        id: 'expectedLifePieces', header: "Pcs / edge or life", accessorFn: (t) => t?.expectedLifePieces, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.expectedLifePieces ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'cuttingSpeedMmin', header: "Speed (m/min)", accessorFn: (t) => t?.cuttingSpeedMmin, cell: ({ row }) => {
                            const t = row.original;
                            return <div className="py-1 text-right">{t.cuttingSpeedMmin ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'feedMmRev', header: "Feed (mm/rev)", accessorFn: (t) => t?.feedMmRev, cell: ({ row }) => {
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
                        id: 'gauge', header: "Gauge", accessorFn: (g) => g?.gauge?.name, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 font-medium">{g.gauge?.name ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'parameter', header: "Parameter", accessorFn: (g) => g?.parameter, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1">{g.parameter ?? '—'}</div>;
                        }
                    },
                    {
                        id: 'nominalMm', header: "Nominal (mm)", accessorFn: (g) => g?.nominalMm, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono">{g.nominalMm ?? '—'}</div>;
                        }, meta: { filterType: 'number' }
                    },
                    {
                        id: 'tolerancePlusMm', header: "+Tol", accessorFn: (g) => `+${g?.tolerancePlusMm}`, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono text-green-700">{g.tolerancePlusMm != null ? `+${g.tolerancePlusMm}` : '—'}</div>;
                        }
                    },
                    {
                        id: 'toleranceMinusMm', header: "−Tol", accessorFn: (g) => `-${g?.toleranceMinusMm}`, cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1 text-right font-mono text-red-700">{g.toleranceMinusMm != null ? `-${g.toleranceMinusMm}` : '—'}</div>;
                        }
                    },
                    {
                        id: 'checkFrequency', header: "Check Freq.", accessorFn: (g) => frequencyText(g?.checkFrequency), cell: ({ row }) => {
                            const g = row.original;
                            return <div className="py-1">{frequencyText(g.checkFrequency)}</div>;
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
