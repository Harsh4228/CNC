// Tabs of one routing operation: Vendor (outside work), Quality checks, Process (cutting data and instructions).
// The operation is edited on screen; the routing editor saves it.
import { Plus, Trash2 } from 'lucide-react'
import { FIRST_PIECE, frequencyKind } from '@/lib/checkFrequency'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import type { RoutingOperation, OperationGauge } from '@/types'
import { SearchPicker as RoutingPicker } from './SearchPicker'

const COOLANT_TYPES = ['DRY', 'FLOOD', 'MIST', 'THROUGH_SPINDLE']
const QUALITY_CHECK_TYPES = ['NONE', 'FIRST_PIECE', 'PATROL', 'FINAL']
/** Radix Select can't use '' as an item value: this stands for "none" */
const NONE = '__none__'

type StepOp = Omit<RoutingOperation, 'gauges'> & { gauges: OperationGauge[] }
interface TabProps {
  op: StepOp
  readOnly?: boolean
  /** Edit-mode highlight of the inputs */
  editClass: string
  update: (field: string, value: unknown) => void
}

/** One labelled field of an operation tab */
export const StepField = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><p className="mb-1 text-xs text-muted-foreground">{label}</p>{children}</div>
)

export function StepVendorTab({ op, readOnly, editClass, update }: TabProps) {
  return (
    <div className="grid grid-cols-1 gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2 xl:grid-cols-5">
      <StepField label="Vendor"><VendorCombobox addNew value={op.vendorId ?? ''} onChange={(v: string) => update('vendorId', v)} disabled={readOnly} className={editClass} /></StepField>
      <StepField label="Back in (days)"><Input className={`h-9 text-sm ${editClass}`} type="number" min="1" step="1" inputMode="numeric" value={op.vendorDays ?? ''} onChange={e => update('vendorDays', e.target.value)} placeholder="e.g. 7" disabled={readOnly} /></StepField>
      <StepField label="Vendor rate (₹)"><Input className={`h-9 text-sm ${editClass}`} type="number" step="0.01" min="0" value={op.externalRate ?? ''} onChange={e => update('externalRate', e.target.value)} placeholder="Prices the quote" disabled={readOnly} /></StepField>
      <StepField label="Rate per"><Select value={op.externalRateUnit || 'PIECE'} onValueChange={v => update('externalRateUnit', v)} disabled={readOnly}>
          <SelectTrigger className={`h-9 text-sm ${editClass}`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="PIECE">Piece</SelectItem>
            <SelectItem value="KG">Kg (item weight)</SelectItem>
          </SelectContent>
        </Select></StepField>
      <StepField label="Vendor instructions"><Input className={`h-9 text-sm ${editClass}`} value={op.notes ?? ''} onChange={e => update('notes', e.target.value)} placeholder="e.g. Zinc plating 8–12 µm" disabled={readOnly} /></StepField>
    </div>
  )
}

export function StepQualityTab({ op, readOnly, editClass, update, gauges, addGauge, updateGauge, removeGauge }: TabProps & {
  gauges: { id: string; code: string; name: string }[]
  addGauge: () => void
  updateGauge: (index: number, field: string, value: unknown) => void
  removeGauge: (index: number) => void
}) {
  return (
    <>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StepField label="Quality check type"><Select value={op.qualityCheckType || NONE} onValueChange={v => update('qualityCheckType', v === NONE ? null : v)} disabled={readOnly}>
            <SelectTrigger className={`h-9 text-sm ${editClass}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>— Not set —</SelectItem>
              {QUALITY_CHECK_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
            </SelectContent>
          </Select></StepField>
        <StepField label="Inspection frequency (every N pcs)"><Input className={`h-9 text-sm ${editClass}`} type="number" value={op.inspectionFrequency ?? ''} onChange={e => update('inspectionFrequency', e.target.value)} placeholder="e.g. 10" disabled={readOnly} /></StepField>
      </div>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[44rem] text-xs">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-2 py-2 text-left font-medium">Parameter / dimension</th>
              <th className="px-2 py-2 text-left font-medium">Nominal</th>
              <th className="px-2 py-2 text-left font-medium">+Tol</th>
              <th className="px-2 py-2 text-left font-medium">-Tol</th>
              <th className="px-2 py-2 text-left font-medium">Unit</th>
              <th className="px-2 py-2 text-left font-medium" title="From the drawing reading; pick the gauge from your gauge master">Instrument / gauge</th>
              <th className="px-2 py-2 text-left font-medium" title="First piece only, every piece, or every N pieces">How often</th>
              {!readOnly && <th className="px-2 py-2"></th>}
            </tr>
          </thead>
          <tbody className="divide-y">
            {op.gauges.map((g, gi) => (
              <tr key={gi}>
                <td className="px-2 py-1"><Input className={`h-7 text-xs ${editClass}`} value={g.parameter} onChange={e => updateGauge(gi, 'parameter', e.target.value)} placeholder="OD / ID / Length..." disabled={readOnly} /></td>
                <td className="px-2 py-1"><Input className={`h-7 w-24 text-xs tabular-nums ${editClass}`} type="number" step="0.001" value={g.nominalMm ?? ''} onChange={e => updateGauge(gi, 'nominalMm', e.target.value)} disabled={readOnly} /></td>
                <td className="px-2 py-1"><Input className={`h-7 w-20 text-xs tabular-nums ${editClass}`} type="number" step="0.001" value={g.tolerancePlusMm ?? ''} onChange={e => updateGauge(gi, 'tolerancePlusMm', e.target.value)} placeholder="0.02" disabled={readOnly} /></td>
                <td className="px-2 py-1"><Input className={`h-7 w-20 text-xs tabular-nums ${editClass}`} type="number" step="0.001" value={g.toleranceMinusMm ?? ''} onChange={e => updateGauge(gi, 'toleranceMinusMm', e.target.value)} placeholder="0.02" disabled={readOnly} /></td>
                <td className="px-2 py-1"><Input className={`h-7 w-14 text-xs ${editClass}`} value={g.unit ?? 'mm'} onChange={e => updateGauge(gi, 'unit', e.target.value)} disabled={readOnly} /></td>
                <td className="space-y-1 px-2 py-1">
                  {/* The instrument the drawing reading named (kept in the notes) — shown even before a gauge is picked */}
                  <Input className={`h-7 w-40 text-xs ${editClass}`} value={g.notes ?? ''} onChange={e => updateGauge(gi, 'notes', e.target.value)} placeholder="Instrument, e.g. Vernier 0-150" title="Instrument / notes" disabled={readOnly} />
                  <RoutingPicker
                    ariaLabel={`Gauge of check ${gi + 1}`}
                    value={g.gaugeId}
                    disabled={readOnly}
                    createEntity="gauge"
                    placeholder="— Gauge: none —"
                    clearLabel="— None —"
                    emptyText="No gauge matches"
                    className={`h-7 w-40 text-xs ${editClass}`}
                    options={gauges.map(x => ({ value: x.id, label: `${x.code} — ${x.name}` }))}
                    onChange={v => updateGauge(gi, 'gaugeId', v || null)}
                  />
                </td>
                <td className="space-y-1 px-2 py-1">
                  <select className={`h-7 w-28 rounded-md border bg-background px-1 text-xs ${editClass}`} disabled={readOnly}
                    value={frequencyKind(g.checkFrequency)}
                    onChange={e => updateGauge(gi, 'checkFrequency', e.target.value === 'FIRST' ? FIRST_PIECE : e.target.value === 'EVERY' ? '1' : String(Number(op.inspectionFrequency) > 1 ? op.inspectionFrequency : 10))}>
                    <option value="FIRST">First piece</option>
                    <option value="EVERY">Every piece</option>
                    <option value="N">Every N pcs</option>
                  </select>
                  {frequencyKind(g.checkFrequency) === 'N' && (
                    <Input className={`h-7 w-28 text-xs ${editClass}`} type="number" min={2} value={g.checkFrequency ?? ''} onChange={e => updateGauge(gi, 'checkFrequency', e.target.value)} placeholder="N pcs" title="Every how many pieces" disabled={readOnly} />
                  )}
                </td>
                {!readOnly && (
                  <td className="px-2 py-1"><Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label="Remove check" onClick={() => removeGauge(gi)}><Trash2 className="h-3 w-3" /></Button></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {op.gauges.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No inspection checks defined</p>}
      </div>
      {!readOnly && (
        <Button type="button" size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => addGauge()}><Plus className="mr-1 h-3 w-3" />Add check</Button>
      )}
    </>
  )
}

export function StepProcessTab({ op, readOnly, editClass, update, machine }: TabProps & { machine: boolean }) {
  return (
    <>
      {machine && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StepField label="NC program ref"><Input className={`h-9 font-mono text-sm ${editClass}`} value={op.ncProgramRef ?? ''} onChange={e => update('ncProgramRef', e.target.value)} placeholder="O1234" disabled={readOnly} /></StepField>
        <StepField label="DNC Program No."><Input className={`h-9 font-mono text-sm ${editClass}`} value={op.dncProgramNo ?? ''} onChange={e => update('dncProgramNo', e.target.value)} placeholder="e.g. O1234 or PRG001" maxLength={100} disabled={readOnly} /></StepField>
        <StepField label="Fixture / jig code"><Input className={`h-9 text-sm ${editClass}`} value={op.fixtureCode ?? ''} onChange={e => update('fixtureCode', e.target.value)} placeholder="JIG-001" disabled={readOnly} /></StepField>
        <StepField label="Cutting speed (m/min)"><Input className={`h-9 text-sm ${editClass}`} type="number" value={op.cuttingSpeedMmin ?? ''} onChange={e => update('cuttingSpeedMmin', e.target.value)} disabled={readOnly} /></StepField>
        <StepField label="Spindle RPM"><Input className={`h-9 text-sm ${editClass}`} type="number" value={op.spindleRpm ?? ''} onChange={e => update('spindleRpm', e.target.value)} disabled={readOnly} /></StepField>
        <StepField label="Feed (mm/rev)"><Input className={`h-9 text-sm ${editClass}`} type="number" step="0.001" value={op.feedMmRev ?? ''} onChange={e => update('feedMmRev', e.target.value)} disabled={readOnly} /></StepField>
        <StepField label="Depth of cut (mm)"><Input className={`h-9 text-sm ${editClass}`} type="number" step="0.1" value={op.depthOfCutMm ?? ''} onChange={e => update('depthOfCutMm', e.target.value)} disabled={readOnly} /></StepField>
        <StepField label="Coolant"><Select value={op.coolantType || NONE} onValueChange={v => update('coolantType', v === NONE ? null : v)} disabled={readOnly}>
            <SelectTrigger className={`h-9 text-sm ${editClass}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>— Not set —</SelectItem>
              {COOLANT_TYPES.map(t => <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>)}
            </SelectContent>
          </Select></StepField>
        <StepField label="Surface finish Ra (µm)"><Input className={`h-9 text-sm ${editClass}`} type="number" step="0.1" value={op.surfaceFinishRa ?? ''} onChange={e => update('surfaceFinishRa', e.target.value)} disabled={readOnly} /></StepField>
      </div>}
      <StepField label="Work instructions"><Textarea
          rows={6}
          value={op.workInstructions ?? ''}
          onChange={e => update('workInstructions', e.target.value)}
          placeholder={'Step 1: Clamp part in fixture JIG-001 with reference face down\nStep 2: Load program O1234\nStep 3: Run dry cycle first\nStep 4: Check first piece...'}
          disabled={readOnly}
          className={`text-sm ${editClass}`}
        /></StepField>
    </>
  )
}
