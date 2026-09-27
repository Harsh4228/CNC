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
 * Edit flow:
 *   • "Edit Operations" button → inline row table (basic + advanced fields) per op
 *   • Save All → PUT /routings/:id/operations (bulk replace)
 *   • New Routing → modal (revision field only)
 *   • Approve → POST /routings/:id/approve
 */
import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  ChevronDown, ChevronRight, Plus, Trash2, Save, X, Check,
  GitBranch, Wrench, Gauge, BookOpen, Star,
  Cpu, Ruler, Sparkles, FileCode,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { NcProgramDialog } from './NcProgramDialog'
import { formatDate } from '@/lib/utils'

// ── Helpers ───────────────────────────────────────────────────────────────────

function num(v: string | null | undefined, decimals = 3) {
  const n = parseFloat(v ?? '')
  return isNaN(n) ? null : n.toFixed(decimals)
}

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

// ── Routing operation edit row ────────────────────────────────────────────────

let _key = 0
interface OpRow {
  _key: number
  id?: string
  sequence: number
  operationId: string
  machineType: string
  setupTimeMin: string
  cycleTimeMin: string
  cuttingSpeedMmin: string
  feedMmRev: string
  depthOfCutMm: string
  spindleRpm: string
  coolantType: string
  fixtureCode: string
  surfaceFinishRa: string
  qualityCheckType: string
  inspectionFrequency: string
  ncProgramRef: string
  workInstructions: string
  isExternal: boolean
  notes: string
}

function fromApiOp(op: any): OpRow {
  return {
    _key: ++_key,
    id: op.id,
    sequence: op.sequence ?? 10,
    operationId: op.operationId ?? op.operation?.id ?? '',
    machineType: op.machineType ?? '',
    setupTimeMin: op.setupTimeMin != null ? String(op.setupTimeMin) : '',
    cycleTimeMin: op.cycleTimeMin != null ? String(op.cycleTimeMin) : '',
    cuttingSpeedMmin: op.cuttingSpeedMmin != null ? String(op.cuttingSpeedMmin) : '',
    feedMmRev: op.feedMmRev != null ? String(op.feedMmRev) : '',
    depthOfCutMm: op.depthOfCutMm != null ? String(op.depthOfCutMm) : '',
    spindleRpm: op.spindleRpm != null ? String(op.spindleRpm) : '',
    coolantType: op.coolantType ?? '',
    fixtureCode: op.fixtureCode ?? '',
    surfaceFinishRa: op.surfaceFinishRa != null ? String(op.surfaceFinishRa) : '',
    qualityCheckType: op.qualityCheckType ?? '',
    inspectionFrequency: op.inspectionFrequency != null ? String(op.inspectionFrequency) : '',
    ncProgramRef: op.ncProgramRef ?? '',
    workInstructions: op.workInstructions ?? '',
    isExternal: op.isExternal ?? false,
    notes: op.notes ?? '',
  }
}

function toApiPayload(row: OpRow) {
  return {
    id: row.id,
    sequence: Number(row.sequence),
    operationId: row.operationId || undefined,
    machineType: row.machineType || undefined,
    setupTimeMin: row.setupTimeMin ? Number(row.setupTimeMin) : undefined,
    cycleTimeMin: row.cycleTimeMin ? Number(row.cycleTimeMin) : undefined,
    cuttingSpeedMmin: row.cuttingSpeedMmin ? Number(row.cuttingSpeedMmin) : undefined,
    feedMmRev: row.feedMmRev ? Number(row.feedMmRev) : undefined,
    depthOfCutMm: row.depthOfCutMm ? Number(row.depthOfCutMm) : undefined,
    spindleRpm: row.spindleRpm ? Number(row.spindleRpm) : undefined,
    coolantType: row.coolantType || undefined,
    fixtureCode: row.fixtureCode || undefined,
    surfaceFinishRa: row.surfaceFinishRa ? Number(row.surfaceFinishRa) : undefined,
    qualityCheckType: row.qualityCheckType || undefined,
    inspectionFrequency: row.inspectionFrequency ? Number(row.inspectionFrequency) : undefined,
    ncProgramRef: row.ncProgramRef || undefined,
    workInstructions: row.workInstructions || undefined,
    isExternal: row.isExternal,
    notes: row.notes || undefined,
    tools: [],
    gauges: [],
  }
}

// ── New-routing modal form ────────────────────────────────────────────────────

const routingSchema = z.object({ revision: z.string().min(1, 'Required') })
type RoutingForm = z.infer<typeof routingSchema>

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

// ── Edit operation row (inline table row) ─────────────────────────────────────

function EditOpRow({
  row,
  operations,
  onChange,
  onRemove,
  showAdvanced,
}: {
  row: OpRow
  operations: any[]
  onChange: (field: keyof OpRow, value: any) => void
  onRemove: () => void
  showAdvanced: boolean
}) {
  return (
    <tr className="border-b align-top">
      {/* Sequence */}
      <td className="py-1 pr-1">
        <Input type="number" value={row.sequence}
          onChange={e => onChange('sequence', Number(e.target.value))}
          className="h-8 w-16 text-center font-mono text-xs" />
      </td>
      {/* Operation */}
      <td className="py-1 pr-1 min-w-[160px]">
        <Select value={row.operationId} onValueChange={v => onChange('operationId', v)}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Operation…" /></SelectTrigger>
          <SelectContent>
            {operations.map((op: any) => (
              <SelectItem key={op.id} value={op.id} className="text-xs">
                {op.name} {op.code ? `(${op.code})` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      {/* Machine type */}
      <td className="py-1 pr-1">
        <Input value={row.machineType}
          onChange={e => onChange('machineType', e.target.value)}
          placeholder="VMC / Lathe…"
          className="h-8 text-xs w-28" />
      </td>
      {/* Setup */}
      <td className="py-1 pr-1">
        <Input type="number" value={row.setupTimeMin}
          onChange={e => onChange('setupTimeMin', e.target.value)}
          placeholder="—" className="h-8 w-16 text-right text-xs" />
      </td>
      {/* Cycle */}
      <td className="py-1 pr-1">
        <Input type="number" value={row.cycleTimeMin}
          onChange={e => onChange('cycleTimeMin', e.target.value)}
          placeholder="—" className="h-8 w-16 text-right text-xs" />
      </td>

      {showAdvanced && (
        <>
          <td className="py-1 pr-1">
            <Input type="number" value={row.cuttingSpeedMmin}
              onChange={e => onChange('cuttingSpeedMmin', e.target.value)}
              placeholder="—" className="h-8 w-20 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input type="number" value={row.feedMmRev}
              onChange={e => onChange('feedMmRev', e.target.value)}
              placeholder="—" className="h-8 w-20 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input type="number" value={row.depthOfCutMm}
              onChange={e => onChange('depthOfCutMm', e.target.value)}
              placeholder="—" className="h-8 w-20 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input type="number" value={row.spindleRpm}
              onChange={e => onChange('spindleRpm', e.target.value)}
              placeholder="—" className="h-8 w-20 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input value={row.coolantType}
              onChange={e => onChange('coolantType', e.target.value)}
              placeholder="Oil / Water…" className="h-8 w-24 text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input value={row.fixtureCode}
              onChange={e => onChange('fixtureCode', e.target.value)}
              placeholder="FXT-001" className="h-8 w-24 text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input type="number" value={row.surfaceFinishRa}
              onChange={e => onChange('surfaceFinishRa', e.target.value)}
              placeholder="µm" className="h-8 w-16 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input value={row.qualityCheckType}
              onChange={e => onChange('qualityCheckType', e.target.value)}
              placeholder="100% / SAMPLING" className="h-8 w-28 text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input type="number" value={row.inspectionFrequency}
              onChange={e => onChange('inspectionFrequency', e.target.value)}
              placeholder="n" className="h-8 w-16 text-right text-xs" />
          </td>
          <td className="py-1 pr-1">
            <Input value={row.ncProgramRef}
              onChange={e => onChange('ncProgramRef', e.target.value)}
              placeholder="PRG-001" className="h-8 w-24 text-xs" />
          </td>
        </>
      )}

      {/* External */}
      <td className="py-1 pr-1 text-center pt-2.5">
        <input type="checkbox" checked={row.isExternal}
          onChange={e => onChange('isExternal', e.target.checked)}
          className="h-4 w-4 cursor-pointer" />
      </td>
      {/* Delete */}
      <td className="py-1">
        <Button size="icon" variant="ghost"
          className="h-8 w-8 text-destructive hover:text-destructive"
          onClick={onRemove}
          type="button">
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </td>
    </tr>
  )
}

// ── Work instructions edit modal ──────────────────────────────────────────────

function WorkInstructionsModal({
  routingId,
  ops,
  onDone,
}: {
  routingId: string
  ops: any[]
  onDone: () => void
}) {
  const qc = useQueryClient()
  const [texts, setTexts] = useState<Record<string, string>>(
    Object.fromEntries(ops.map(op => [op.id, op.workInstructions ?? '']))
  )

  const saveMutation = useMutation({
    mutationFn: () => masterApi.updateRoutingOperations(routingId, {
      operations: ops.map(op => ({
        ...toApiPayload(fromApiOp(op)),
        workInstructions: texts[op.id] || undefined,
        tools: (op.tools ?? []).map((t: any) => ({ toolId: t.toolId, quantity: t.quantity, expectedLifePieces: t.expectedLifePieces, toolPosition: t.toolPosition, insertGrade: t.insertGrade, cuttingSpeedMmin: t.cuttingSpeedMmin, feedMmRev: t.feedMmRev })),
        gauges: (op.gauges ?? []).map((g: any) => ({ gaugeId: g.gaugeId, parameter: g.parameter, nominalMm: g.nominalMm, tolerancePlusMm: g.tolerancePlusMm, toleranceMinusMm: g.toleranceMinusMm, unit: g.unit, checkFrequency: g.checkFrequency, notes: g.notes })),
      })),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing-full', routingId] })
      toast({ title: 'Work instructions saved' })
      onDone()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <div className="space-y-4">
      {ops.map(op => (
        <div key={op.id}>
          <p className="text-sm font-medium mb-1">
            Op {op.sequence} — {op.operation?.name ?? 'Operation'}
          </p>
          <Textarea
            value={texts[op.id] ?? ''}
            onChange={e => setTexts(prev => ({ ...prev, [op.id]: e.target.value }))}
            placeholder="Enter step-by-step work instructions for the machinist…"
            rows={4}
            className="text-sm"
          />
        </div>
      ))}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" onClick={onDone}>Cancel</Button>
        <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
          {saveMutation.isPending ? 'Saving…' : 'Save Instructions'}
        </Button>
      </div>
    </div>
  )
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function ItemRoutingPanel({ itemId, itemCode }: { itemId: string; itemCode: string }) {
  const qc = useQueryClient()

  // Every routing revision of the item (active first), each with the drawing revision it was planned from
  const { data: allRoutings = [] } = useQuery({
    queryKey: ['item-routings', itemId],
    queryFn: () => masterApi.getRoutings({ itemId, limit: 100 }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as any[])
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || +new Date(b.createdAt) - +new Date(a.createdAt)),
  })
  const [shownId, setShownId] = useState<string | null>(null)
  const shown = allRoutings.find((r: any) => r.id === shownId) ?? allRoutings[0]
  const routingList = shown ? [shown] : []

  const activateMutation = useMutation({
    mutationFn: (routingId: string) => masterApi.activateRouting(routingId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routings', itemId] })
      qc.invalidateQueries({ queryKey: ['item-routing-ops', itemId] })
      qc.invalidateQueries({ queryKey: ['revision-routings'] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      toast({ title: 'Routing activated', description: 'Production now uses this routing.' })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // Operations master (for dropdowns)
  const { data: opMaster = [] } = useQuery({
    queryKey: ['operations-master'],
    queryFn: () => masterApi.getOperations({ pageSize: 200 }),
    select: (d: any) => (Array.isArray(d) ? d : d?.items ?? []),
  })

  // ── Per-routing full detail + dimensions ──────────────────────────────────

  // We typically have 1 active routing. Fetch full details for each.
  // Map routingId → { fullOps, dimsByOpId }
  const [fullDataMap, setFullDataMap] = useState<Record<string, { ops: any[]; dimMap: Map<string, any[]> }>>({})

  // Fetch full routing data when we have routing IDs
  useQuery({
    queryKey: ['routing-full-bulk', routingList.map((r: any) => r.id).join(',')],
    queryFn: async () => {
      const results: Record<string, { ops: any[]; dimMap: Map<string, any[]> }> = {}
      await Promise.all(
        (routingList as any[]).map(async (r: any) => {
          const [full, dims] = await Promise.all([
            masterApi.getRouting(r.id),
            masterApi.getRoutingDimensions(r.id),
          ])
          const dimMap = new Map<string, any[]>()
          ;(dims?.byOperation ?? []).forEach((group: any) => {
            dimMap.set(group.routingOperationId, group.dimensions ?? [])
          })
          results[r.id] = { ops: (full as any).operations ?? [], dimMap }
        })
      )
      setFullDataMap(results)
      return results
    },
    enabled: (routingList as any[]).length > 0,
    staleTime: 30_000,
  })

  // ── New routing modal ──────────────────────────────────────────────────────

  const [routingModalOpen, setRoutingModalOpen] = useState(false)
  const { register, handleSubmit, reset, formState: { errors } } = useForm<RoutingForm>({
    resolver: zodResolver(routingSchema),
  })

  const createRoutingMutation = useMutation({
    mutationFn: (d: RoutingForm) => masterApi.createItemRouting(itemId, { revision: d.revision, operations: [] }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routings', itemId] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      toast({ title: 'Routing created' })
      setRoutingModalOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // ── Operations inline editor ───────────────────────────────────────────────

  const [editingRoutingId, setEditingRoutingId] = useState<string | null>(null)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [opRows, setOpRows] = useState<OpRow[]>([])
  const [wiModalOpen, setWiModalOpen] = useState(false)
  const [wiRoutingId, setWiRoutingId] = useState<string | null>(null)

  function startEdit(routing: any) {
    const ops = fullDataMap[routing.id]?.ops ?? []
    const rows = ops.length > 0
      ? ops.map(fromApiOp)
      : [{ ...(fromApiOp({})), _key: ++_key, sequence: 10 }]
    setOpRows(rows)
    setEditingRoutingId(routing.id)
    setShowAdvanced(false)
  }

  function cancelEdit() { setEditingRoutingId(null); setOpRows([]) }

  function updateRow(key: number, field: keyof OpRow, value: any) {
    setOpRows(prev => prev.map(r => r._key === key ? { ...r, [field]: value } : r))
  }

  function addRow() {
    const maxSeq = opRows.length > 0 ? Math.max(...opRows.map(r => r.sequence)) : 0
    setOpRows(prev => [...prev, { ...fromApiOp({}), _key: ++_key, sequence: maxSeq + 10 }])
  }

  const saveOpsMutation = useMutation({
    mutationFn: (routingId: string) => {
      // Preserve existing tools + gauges from full data
      const existingOps = fullDataMap[routingId]?.ops ?? []
      return masterApi.updateRoutingOperations(routingId, {
        operations: opRows.map(row => {
          const existing = row.id ? existingOps.find((op: any) => op.id === row.id) : undefined
          return {
            ...toApiPayload(row),
            tools: (existing?.tools ?? []).map((t: any) => ({ toolId: t.toolId, quantity: t.quantity, expectedLifePieces: t.expectedLifePieces, toolPosition: t.toolPosition, insertGrade: t.insertGrade, cuttingSpeedMmin: t.cuttingSpeedMmin, feedMmRev: t.feedMmRev })),
            gauges: (existing?.gauges ?? []).map((g: any) => ({ gaugeId: g.gaugeId, parameter: g.parameter, nominalMm: g.nominalMm, tolerancePlusMm: g.tolerancePlusMm, toleranceMinusMm: g.toleranceMinusMm, unit: g.unit, checkFrequency: g.checkFrequency, notes: g.notes })),
          }
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routings', itemId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['item-routing-ops', itemId] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      toast({ title: 'Operations saved' })
      cancelEdit()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: (routingId: string) => masterApi.approveRouting(routingId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-routings', itemId] })
      toast({ title: 'Routing approved' })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-muted-foreground">Manufacturing Routings</h3>
        <Button size="sm" onClick={() => { reset({ revision: 'A' }); setRoutingModalOpen(true) }}>
          <Plus className="mr-2 h-4 w-4" /> New Routing
        </Button>
      </div>

      {allRoutings.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Routing revisions:</span>
          {allRoutings.map((r: any) => (
            <button key={r.id} type="button" onClick={() => setShownId(r.id)}
              className={`rounded-md border px-2.5 py-1 text-left text-xs transition-colors ${r.id === shown?.id ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'}`}>
              <span className="font-semibold">Rev {r.revision}</span>
              {r.isActive && <span className="ml-1 text-green-700">● active</span>}
              <span className="block text-[10px] text-muted-foreground">
                {r.source ? `from ${r.source.drawingNo ?? 'drawing'} Rev ${r.source.revision}` : 'manual'} · {r.operationCount ?? 0} ops · {formatDate(r.createdAt)}
              </span>
            </button>
          ))}
        </div>
      )}

      {(routingList as any[]).length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-10 text-muted-foreground">
            <GitBranch className="mb-2 h-8 w-8 opacity-40" />
            <p className="text-sm">No routings defined for this item.</p>
            <p className="text-xs mt-1">Create a routing to define the manufacturing process sequence.</p>
          </CardContent>
        </Card>
      )}

      {(routingList as any[]).map((routing: any) => {
        const data = fullDataMap[routing.id]
        const ops: any[] = data?.ops ?? []
        const dimMap = data?.dimMap ?? new Map()
        const isEditing = editingRoutingId === routing.id

        return (
          <Card key={routing.id}>
            {/* ── Routing header ────────────────────────────────────────── */}
            <CardHeader className="pb-0">
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div className="flex items-center gap-2 flex-wrap">
                  <GitBranch className="h-4 w-4 text-muted-foreground" />
                  <span className="font-semibold">Revision {routing.revision}</span>
                  {routing.isActive
                    ? <Badge variant="outline" className="text-xs text-green-700 border-green-300">Active — used in production</Badge>
                    : <Button size="sm" variant="outline" className="h-6 text-xs" disabled={activateMutation.isPending}
                        onClick={() => window.confirm(`Make routing Rev ${routing.revision} the active routing for production?`) && activateMutation.mutate(routing.id)}>
                        Activate
                      </Button>}
                  {routing.source && (
                    <Badge variant="secondary" className="text-xs font-normal">
                      from drawing {routing.source.drawingNo ?? ''} Rev {routing.source.revision}
                    </Badge>
                  )}
                  {routing.approvedAt ? (
                    <Badge className="text-xs bg-green-100 text-green-700 border-green-200">
                      <Check className="mr-1 h-3 w-3" />
                      Approved {formatDate(routing.approvedAt)}
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-xs">Draft</Badge>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {ops.length} operation{ops.length !== 1 ? 's' : ''}
                  </span>
                </div>

                <div className="flex gap-2 flex-wrap">
                  {!routing.approvedAt && !isEditing && (
                    <Button size="sm" variant="outline"
                      className="text-green-600 border-green-300 hover:bg-green-50"
                      onClick={() => approveMutation.mutate(routing.id)}
                      disabled={approveMutation.isPending}>
                      <Check className="mr-1 h-3 w-3" /> Approve
                    </Button>
                  )}

                  {/* Work instructions button */}
                  {!isEditing && ops.length > 0 && (
                    <Button size="sm" variant="outline"
                      onClick={() => { setWiRoutingId(routing.id); setWiModalOpen(true) }}>
                      <BookOpen className="mr-1 h-3 w-3" /> Work Instructions
                    </Button>
                  )}

                  {isEditing ? (
                    <>
                      <Button size="sm" variant="ghost"
                        onClick={() => setShowAdvanced(v => !v)}>
                        {showAdvanced ? 'Basic' : 'Advanced'} fields
                      </Button>
                      <Button size="sm"
                        onClick={() => saveOpsMutation.mutate(routing.id)}
                        disabled={saveOpsMutation.isPending}>
                        <Save className="mr-1 h-3 w-3" />
                        {saveOpsMutation.isPending ? 'Saving…' : 'Save'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={cancelEdit}>
                        <X className="mr-1 h-3 w-3" /> Cancel
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => startEdit(routing)}>
                      Edit Operations
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0 mt-3">
              {/* ── Read-only operations ──────────────────────────────── */}
              {!isEditing && (
                ops.length === 0 ? (
                  <p className="px-4 pb-4 text-sm text-muted-foreground">
                    No operations defined. Click "Edit Operations" to add manufacturing steps.
                  </p>
                ) : (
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
                )
              )}

              {/* ── Inline edit mode ──────────────────────────────────── */}
              {isEditing && (
                <div className="px-4 pb-4 pt-2 space-y-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="border-b text-xs">
                          <th className="pb-1 text-left font-medium text-muted-foreground w-16">Seq.</th>
                          <th className="pb-1 text-left font-medium text-muted-foreground min-w-[150px]">Operation</th>
                          <th className="pb-1 text-left font-medium text-muted-foreground">Machine</th>
                          <th className="pb-1 text-right font-medium text-muted-foreground">Setup</th>
                          <th className="pb-1 text-right font-medium text-muted-foreground">Cycle</th>
                          {showAdvanced && (
                            <>
                              <th className="pb-1 text-right font-medium text-muted-foreground">Speed</th>
                              <th className="pb-1 text-right font-medium text-muted-foreground">Feed</th>
                              <th className="pb-1 text-right font-medium text-muted-foreground">DoC</th>
                              <th className="pb-1 text-right font-medium text-muted-foreground">RPM</th>
                              <th className="pb-1 text-left font-medium text-muted-foreground">Coolant</th>
                              <th className="pb-1 text-left font-medium text-muted-foreground">Fixture</th>
                              <th className="pb-1 text-right font-medium text-muted-foreground">Ra µm</th>
                              <th className="pb-1 text-left font-medium text-muted-foreground">QC</th>
                              <th className="pb-1 text-right font-medium text-muted-foreground">Freq</th>
                              <th className="pb-1 text-left font-medium text-muted-foreground">NC Prog</th>
                            </>
                          )}
                          <th className="pb-1 text-center font-medium text-muted-foreground w-16">Ext.</th>
                          <th className="pb-1 w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {opRows.map(row => (
                          <EditOpRow
                            key={row._key}
                            row={row}
                            operations={opMaster as any[]}
                            onChange={(f, v) => updateRow(row._key, f, v)}
                            onRemove={() => setOpRows(prev => prev.filter(r => r._key !== row._key))}
                            showAdvanced={showAdvanced}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Button size="sm" variant="outline" onClick={addRow} type="button">
                    <Plus className="mr-1 h-3 w-3" /> Add Operation
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Setup/Cycle in minutes. Speed in m/min. Feed in mm/rev. Depth of cut (DoC) in mm. Surface finish Ra in µm.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}

      {/* ── New Routing Modal ─────────────────────────────────────────────── */}
      <Modal
        open={routingModalOpen}
        onOpenChange={setRoutingModalOpen}
        title="Create New Routing"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setRoutingModalOpen(false)}>Cancel</Button>
            <Button
              onClick={handleSubmit(d => createRoutingMutation.mutate(d))}
              disabled={createRoutingMutation.isPending}
            >
              {createRoutingMutation.isPending ? 'Creating…' : 'Create'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Revision" required error={errors.revision?.message} hint="e.g. A, B, 1.0, Rev-2">
            <Input {...register('revision')} placeholder="A" autoFocus />
          </FormField>
        </form>
      </Modal>

      {/* ── Work Instructions Modal ───────────────────────────────────────── */}
      <Modal
        open={wiModalOpen}
        onOpenChange={setWiModalOpen}
        title="Work Instructions"
        size="lg"
      >
        {wiRoutingId && (
          <WorkInstructionsModal
            routingId={wiRoutingId}
            ops={fullDataMap[wiRoutingId]?.ops ?? []}
            onDone={() => setWiModalOpen(false)}
          />
        )}
      </Modal>
    </div>
  )
}
