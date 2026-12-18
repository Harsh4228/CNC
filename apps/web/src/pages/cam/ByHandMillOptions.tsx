/**
 * Milling, Advanced: how the cutter goes in and out. Everything is off by default (the program is then what it always
 * was). The server checks each option against the model and falls back, with a note on the Code step, when it cannot be
 * made safely. Not proven on a machine: run the first part with care.
 */
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { OperationForm } from '@/lib/camWorkspace'
import { SELECT } from './CamUi'

export function ByHandMillOptions({ form, set, dialect }: { form: OperationForm; set: (patch: Partial<OperationForm>) => void; dialect: 'FANUC' | 'SIEMENS' }) {
  return (
    <div className="space-y-3 sm:col-span-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Entry into a closed pocket" hint="A helix needs a clear circle in the pocket; where there is none it ramps in and says so">
          <select aria-label="Entry" className={SELECT} value={form.entry} onChange={e => set({ entry: e.target.value as OperationForm['entry'] })}>
            <option value="RAMP">Ramp along the cut</option>
            <option value="HELIX">Helix</option>
          </select>
        </FormField>
        {form.entry === 'HELIX' && (
          <FormField label="Helix path Ø (mm)" hint="Left empty: 0.6 of the cutter">
            <Input type="number" inputMode="decimal" min={0.5} step="0.1" placeholder="auto" value={form.helixDia} onChange={e => set({ helixDia: e.target.value })} />
          </FormField>
        )}
        <FormField label="Lead-in and lead-out on the finished walls" hint={form.comp ? (form.compArc ? 'Arc cut with compensation off, then a straight start-up move' : 'Compensation starts on a straight line') : 'Closed pockets; steps already come in from the open side'}>
          <select aria-label="Lead" className={SELECT} value={form.comp && form.lead === 'ARC' && !form.compArc ? 'LINE' : form.lead} onChange={e => set({ lead: e.target.value as OperationForm['lead'] })}>
            <option value="NONE">None (short straight)</option>
            <option value="ARC">Tangent arc</option>
            <option value="LINE">Straight line</option>
          </select>
        </FormField>
        {(form.lead !== 'NONE' || form.comp) && (
          <FormField label="Lead size (mm)" hint="Arc radius or line length; made smaller if it does not fit">
            <Input type="number" inputMode="decimal" min={0.2} step="0.5" placeholder="auto" value={form.leadSize} onChange={e => set({ leadSize: e.target.value })} />
          </FormField>
        )}
      </div>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" checked={form.comp} onChange={e => set({ comp: e.target.checked })} />
        Cutter compensation (G41 / G42) on the finished walls
      </label>
      {form.comp && (
        <FormField label={dialect === 'FANUC' ? 'Offset number D (radius register)' : 'Cutting edge number D'} hint="Left empty: the tool number. It must hold the cutter radius.">
          <Input type="number" inputMode="numeric" min={1} max={200} step="1" placeholder="tool number" value={form.compNo} onChange={e => set({ compNo: e.target.value })} />
        </FormField>
      )}
      {form.comp && form.lead === 'ARC' && (
        <>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={form.compArc} onChange={e => set({ compArc: e.target.checked })} />
            Arc approach: cut the arc with compensation off, switch it on in a straight move
          </label>
          {form.compArc && (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Arc angle (degrees)" hint="Left empty: 90. The arc radius is the lead size above.">
                <Input type="number" inputMode="decimal" min={10} max={180} step="5" placeholder="90" value={form.compArcAngle} onChange={e => set({ compArcAngle: e.target.value })} />
              </FormField>
              <FormField label="Clearance for the straight move (mm)" hint="The straight start-up and cancel move is cutter radius + this. Left empty: 1">
                <Input type="number" inputMode="decimal" min={0} step="0.5" placeholder="1" value={form.compClear} onChange={e => set({ compClear: e.target.value })} />
              </FormField>
            </div>
          )}
        </>
      )}
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" checked={form.trochoidal} onChange={e => set({ trochoidal: e.target.checked })} />
        Slots: trochoidal (round loops) instead of a full-width cut
      </label>
    </div>
  )
}
