/**
 * Planar milling by hand (VMC): contour along an edge, face milling inside a boundary, flat-floor cleanup. The kind is
 * chosen in the operation editor (ByHand.tsx, group "Planar milling"); this shows the fields of that kind. Edges are
 * ticked in the list under the model. The server checks every path against the part and refuses what is unsafe.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { CamFeature, CamManualOperation, CamPlanarKind } from '@/lib/api'
import { buildPlanarOp, EMPTY_PLANAR, PLANAR_HELP, type PlanarForm } from '@/lib/camPlanar'
import { Fold, SELECT } from './CamUi'

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>
)

export function ByHandPlanar({ kind, chosen, features, nextTool, onAdd }: {
  kind: CamPlanarKind; chosen: string[]; features: CamFeature[]; nextTool: number; onAdd: (op: CamManualOperation) => void
}) {
  const [form, setForm] = useState<PlanarForm>(EMPTY_PLANAR)
  const set = (patch: Partial<PlanarForm>) => setForm(f => ({ ...f, ...patch }))
  const built = buildPlanarOp(kind, form, chosen, features, nextTool)
  const text = (key: keyof PlanarForm, label: string, props: { placeholder?: string; step?: string; hint?: string } = {}) => (
    <FormField label={label} hint={props.hint}><Input type="number" inputMode="decimal" step={props.step} placeholder={props.placeholder} value={String(form[key])} onChange={e => set({ [key]: e.target.value } as Partial<PlanarForm>)} /></FormField>
  )
  const edges = features.filter(x => x.kind === 'EDGE')
  const outline = chosen.some(id => features.find(x => x.id === id)?.label.startsWith('Part outline'))
  return (
    <div className="space-y-3" data-testid="by-hand-planar">
      <p className="text-xs text-muted-foreground">{PLANAR_HELP[kind]}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {text('toolNo', 'Tool number', { placeholder: String(nextTool) })}
        {text('toolDia', kind === 'PLAN_FACE' ? 'Face cutter Ø (mm)' : 'Cutter Ø (mm)', { step: '0.1' })}
        {text('rpm', 'Speed (rpm)', { placeholder: 'auto' })}
        {text('feed', 'Feed (mm/min)', { placeholder: 'auto' })}
        {text('stepDown', 'Depth per pass (mm)', { placeholder: 'from the setup', step: '0.1' })}
        {kind === 'PLAN_CONTOUR' && (
          <>
            <FormField label="Side of the edge" hint="Checked against the model; only the open side can be cut">
              <select aria-label="Edge side" className={SELECT} value={form.edgeSide} onChange={e => set({ edgeSide: e.target.value as PlanarForm['edgeSide'] })}>
                <option value="">The open side (automatic)</option><option value="OUTSIDE">Outside the edge</option><option value="INSIDE">Inside the edge</option>
              </select>
            </FormField>
            {text('wallStock', 'Stock left on the wall (mm)', { step: '0.05', placeholder: '0' })}
            {text('floorStock', 'Stock left on the floor (mm)', { step: '0.05', placeholder: '0' })}
            <Check label="Finish pass on size after the rough passes" checked={form.finishPass} onChange={v => set({ finishPass: v })} />
            {outline && (
              <>
                {text('cutDepth', 'Cutting depth from the outer face (mm)')}
                {text('margin', 'Blank bigger than the part by (mm)', { step: '0.1' })}
              </>
            )}
            <FormField label="Lead-in and lead-out">
              <select aria-label="Lead" className={SELECT} value={form.lead} onChange={e => set({ lead: e.target.value as PlanarForm['lead'] })}>
                <option value="NONE">None</option><option value="ARC">Tangent arc</option><option value="LINE">Straight line</option>
              </select>
            </FormField>
            {form.lead !== 'NONE' && text('leadSize', form.lead === 'ARC' ? 'Lead arc radius (mm)' : 'Lead line length (mm)', { placeholder: 'half the cutter' })}
          </>
        )}
        {kind === 'PLAN_FACE' && (
          <>
            {text('stock', 'Take off (mm)', { step: '0.1' })}
            <FormField label="Cut pattern">
              <select aria-label="Pattern" className={SELECT} value={form.pattern} onChange={e => set({ pattern: e.target.value as PlanarForm['pattern'] })}>
                <option value="ZIGZAG">Zig-zag (back and forth)</option><option value="ZIG">Zig (always the same way)</option><option value="OFFSET">Offset inward (loops)</option>
              </select>
            </FormField>
            {text('overrun', 'Overrun past the boundary (mm)', { placeholder: '0', hint: 'Refused where it would reach metal' })}
            {!chosen.some(id => id.startsWith('E')) && (
              <>
                <FormField label="Side"><select aria-label="Face side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
                <FormField label="Boundary corners (X Y from the work zero, one per line)"><textarea aria-label="Boundary corners" className="min-h-20 w-full rounded-md border border-input bg-background px-2 py-1 text-sm" value={form.boundary} onChange={e => set({ boundary: e.target.value })} /></FormField>
              </>
            )}
          </>
        )}
        {kind === 'FLOOR_CLEAN' && (
          <>
            {text('floorStock', 'Floor stock the roughing left (mm)', { step: '0.05' })}
            {text('wallStock', 'Keep off the walls by (mm)', { step: '0.05', placeholder: 'the setup allowance' })}
          </>
        )}
        {kind !== 'PLAN_FACE' && text('cornerRound', 'Round sharp internal corners (R mm)', { step: '0.1', placeholder: 'off' })}
      </div>
      {kind !== 'FLOOR_CLEAN' && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Edges</p>
          {edges.length ? <p className="text-xs text-muted-foreground">Click a step wall or a boss on the 3D model, or tick them in the list under the model: {edges.map(e => e.id).join(', ')}.</p> : <p className="text-xs text-muted-foreground">This model has no free edge to pick.</p>}
        </div>
      )}
      <Fold title="Non-cutting moves" summary="engage, retract, clearance">
        <div className="grid gap-3 sm:grid-cols-3">
          {text('engage', 'Engage height (mm)', { placeholder: '1', hint: 'Feed starts this far above the surface' })}
          {text('retract', 'Retract plane (mm over the face)', { placeholder: '2', hint: 'Between passes of one edge' })}
          {text('clearance', 'Clearance plane (Z from zero)', { placeholder: 'auto', hint: 'Between edges and at the end' })}
        </div>
      </Fold>
      <p className="text-xs text-muted-foreground">Every program must be proven on the control&apos;s graphics first.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={'error' in built} onClick={() => { if ('op' in built) { onAdd(built.op); setForm(f => ({ ...f, toolNo: '' })) } }}><Plus className="mr-1 h-4 w-4" />Add operation</Button>
        {'error' in built && <span className="text-xs text-muted-foreground">{built.error}</span>}
      </div>
    </div>
  )
}
