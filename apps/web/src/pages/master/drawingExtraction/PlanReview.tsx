import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useMachineTypes } from '@/hooks/useMachineTypes'

const CONTROL_NAME = { FANUC: 'Fanuc', SIEMENS: 'Siemens', HAAS: 'Haas', MITSUBISHI: 'Mitsubishi', HEIDENHAIN: 'Heidenhain ISO' } as const

// ── AI process plan review ────────────────────────────────────────────────────

export type PlanOp = {
  sequence: number
  operationName: string
  existingOperationCode: string | null
  operationType: string
  machineType: string
  isExternal: boolean
  /** Outside step: the vendor that does it */
  vendorCode?: string | null
  setupTimeMin: number | null
  cycleTimeMin: number | null
  dimensionIds: string[]
  fixtureNote: string | null
  cuttingSpeedMmin: number | null
  feedMmRev: number | null
  depthOfCutMm: number | null
  spindleRpm: number | null
  coolantType: string | null
  surfaceFinishRa: number | null
  qualityCheckType: string
  inspectionFrequency: number | null
  /** Cutting tools; matched to / added to the tool master when the routing is created (plain text in older plans) */
  tools: Array<string | {
    position: string | null; existingToolCode: string | null; existingInsertCode?: string | null; name: string; toolType: string; specification: string | null
    insertGrade: string | null; quantity: number; expectedLifePieces: number | null; cuttingSpeedMmin: number | null; feedMmRev: number | null
  }>
  workInstructions: string
  reasoning: string
  /** Code made by CAM from the 3D model: saved as this step's draft NC program when the routing is created */
  camProgram?: { ref: string; code: string; controller: 'FANUC' | 'SIEMENS' | 'HAAS' | 'MITSUBISHI' | 'HEIDENHAIN'; minutes: number }
  /** Values the engineer gave (instructions or edits): kept over the program's, also when planned again */
  fromInstructions?: Array<'SETUP_TIME' | 'CYCLE_TIME' | 'CUTTING_DATA'>
}

const KEPT_NAME = { SETUP_TIME: 'setup time', CYCLE_TIME: 'cycle time', CUTTING_DATA: 'cutting data' } as const
export type Plan = {
  summary: string
  rawMaterial: string
  assumptions: string[]
  operations: PlanOp[]
  /** What the engineer asked for this plan */
  instructions?: string | null
  /** 'review' = improved the plan under review, 'saved' = improved the saved routing */
  improvedFrom?: 'review' | 'saved' | null
  vendors?: Array<{ code: string; name: string }>
  dimensions: Array<{ id: string; ref: string; balloonNo: string | null; dimensionName: string; isCritical: boolean }>
}

export function PlanReview({ plan, onChange }: { plan: Plan; onChange: (ops: PlanOp[]) => void }) {
  const [open, setOpen] = useState<number | null>(null)
  const { types: machineTypes } = useMachineTypes()
  const dimById = new Map(plan.dimensions.map(d => [d.id, d]))
  const update = (i: number, patch: Partial<PlanOp>) => onChange(plan.operations.map((op, j) => (j === i ? { ...op, ...patch } : op)))
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  const totalCycle = plan.operations.reduce((s, o) => s + (o.cycleTimeMin ?? 0), 0)

  return (
    <div className="space-y-4">
      <div className="rounded bg-muted/30 p-3 text-sm space-y-1">
        <p>{plan.summary}</p>
        <p className="text-xs"><span className="text-muted-foreground">Raw material:</span> {plan.rawMaterial}</p>
        <p className="text-xs"><span className="text-muted-foreground">Total cycle time:</span> {totalCycle.toFixed(1)} min / piece</p>
      </div>
      {plan.assumptions.length > 0 && (
        <ul className="space-y-0.5 text-xs text-amber-700">
          {plan.assumptions.map((a, i) => <li key={i} className="flex gap-1"><AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />{a}</li>)}
        </ul>
      )}
      <div className="space-y-2">
        {plan.operations.map((op, i) => (
          <div key={i} className="rounded-md border">
            <div className="flex flex-wrap items-center gap-2 p-2">
              <Input type="number" value={op.sequence} onChange={e => update(i, { sequence: Number(e.target.value) })} className="h-7 w-16 font-mono text-xs" />
              <Input value={op.operationName} onChange={e => update(i, { operationName: e.target.value, existingOperationCode: null })} className="h-7 w-48 text-xs font-semibold" />
              <select value={op.machineType} onChange={e => update(i, { machineType: e.target.value })} className="h-7 rounded-md border bg-background px-1 text-xs">
                {!machineTypes.some(t => t.code === op.machineType) && <option value={op.machineType}>{op.machineType}</option>}
                {machineTypes.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
              </select>
              <label className="text-xs text-muted-foreground">Setup
                <Input type="number" value={op.setupTimeMin ?? ''} onChange={e => update(i, { setupTimeMin: num(e.target.value) })} className="ml-1 inline-flex h-7 w-16 text-xs" />
              </label>
              <label className="text-xs text-muted-foreground">Cycle
                <Input type="number" value={op.cycleTimeMin ?? ''} onChange={e => update(i, { cycleTimeMin: num(e.target.value) })} className="ml-1 inline-flex h-7 w-16 text-xs" />
              </label>
              {op.isExternal && (
                <select value={op.vendorCode ?? ''} onChange={e => update(i, { vendorCode: e.target.value || null })}
                  className="h-7 rounded-md border bg-background px-1 text-xs" title="Vendor that does this outside step">
                  <option value="">Outside — vendor not set</option>
                  {(plan.vendors ?? []).map(v => <option key={v.code} value={v.code}>Outside — {v.name}</option>)}
                </select>
              )}
              {op.existingOperationCode
                ? <Badge variant="outline" className="text-2xs">master: {op.existingOperationCode}</Badge>
                : <Badge variant="outline" className="text-2xs text-purple-700 border-purple-200">new master entry</Badge>}
              <div className="ml-auto flex gap-1">
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setOpen(open === i ? null : i)}>
                  {open === i ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Details
                </Button>
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" title="Remove operation"
                  onClick={() => onChange(plan.operations.filter((_, j) => j !== i))}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            {op.camProgram && (
              <p className="px-2 pb-1 text-xs text-emerald-700">
                Made from the 3D model: program {op.camProgram.ref} ({CONTROL_NAME[op.camProgram.controller]}, {op.camProgram.code.split('\n').length} lines),
                program time {op.camProgram.minutes} min, read from the code. It is saved as a draft NC program when you confirm.
              </p>
            )}
            {!!op.fromInstructions?.length && (
              <p className="px-2 pb-1 text-xs text-muted-foreground">
                As you gave it: {op.fromInstructions.map(f => KEPT_NAME[f]).join(', ')}.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
              <span className="text-xs text-muted-foreground">Achieves:</span>
              {op.dimensionIds.length === 0 && <span className="text-xs italic text-muted-foreground">no drawing dimensions</span>}
              {op.dimensionIds.map(id => {
                const d = dimById.get(id)
                return d ? (
                  <span key={id} className={`font-mono text-2xs rounded px-1 py-0.5 ${d.isCritical ? 'bg-amber-100 text-amber-800' : 'bg-muted'}`} title={d.dimensionName}>
                    {d.balloonNo ? `#${d.balloonNo}` : d.dimensionName}
                  </span>
                ) : null
              })}
            </div>
            {open === i && (
              <div className="border-t bg-muted/10 p-3 space-y-2 text-xs">
                <p className="italic text-muted-foreground">{op.reasoning}</p>
                <div className="flex flex-wrap gap-3">
                  {op.cuttingSpeedMmin != null && <span>Vc {op.cuttingSpeedMmin} m/min</span>}
                  {op.feedMmRev != null && <span>f {op.feedMmRev} mm/rev</span>}
                  {op.depthOfCutMm != null && <span>ap {op.depthOfCutMm} mm</span>}
                  {op.spindleRpm != null && <span>{op.spindleRpm} rpm</span>}
                  {op.coolantType && <span>Coolant: {op.coolantType}</span>}
                  <span>QC: {op.qualityCheckType}{op.inspectionFrequency ? ` every ${op.inspectionFrequency}` : ''}</span>
                </div>
                {op.fixtureNote && <p><span className="text-muted-foreground">Fixture:</span> {op.fixtureNote}</p>}
                {op.tools.length > 0 && (
                  <ul className="space-y-0.5">
                    {op.tools.map((t, k) => typeof t === 'string' ? <li key={k}>• {t}</li> : (
                      <li key={k} className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{t.position ?? '—'}</span>
                        <span className="font-medium">{t.name}</span>
                        {(t.specification || t.insertGrade) && <span className="text-muted-foreground">{[t.specification, t.insertGrade].filter(Boolean).join(' · ')}</span>}
                        {t.existingInsertCode && <Badge variant="outline" className="text-2xs">insert {t.existingInsertCode}</Badge>}
                        {t.expectedLifePieces != null && <span className="text-muted-foreground">{t.existingInsertCode ? `${t.expectedLifePieces} pcs / edge` : `life ${t.expectedLifePieces} pcs`}</span>}
                        {t.existingToolCode
                          ? <Badge variant="outline" className="text-2xs">{t.existingToolCode}</Badge>
                          : <Badge variant="info" className="text-2xs">new tool</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
                <Textarea value={op.workInstructions} onChange={e => update(i, { workInstructions: e.target.value })} rows={5} className="text-xs" />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
