/**
 * By-hand extras, kept compact: pattern / mirror / order for the next operation, the order of the chosen features, and the
 * per-side setup (safe height, milling direction), machine limits for the time, and the tool life report.
 */
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { camMachineApi, type CamFeature, type CamToolUse } from '@/lib/api'
import { moveFeature, type MoreForm, type TransformForm } from '@/lib/camHandMore'
import { SELECT } from './CamUi'

export function FeatureOrder({ chosen, features, setChosen }: { chosen: string[]; features: CamFeature[]; setChosen: (ids: string[]) => void }) {
  if (chosen.length < 2) return null
  const name = (id: string) => features.find(f => f.id === id)?.label ?? id
  return (
    <ol className="space-y-1" aria-label="Order of the chosen features">
      {chosen.map((id, i) => (
        <li key={id} className="flex items-center gap-1 text-xs">
          <span className="w-5 text-muted-foreground">{i + 1}.</span><span className="min-w-0 flex-1 truncate">{name(id)}</span>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${id} earlier`} disabled={i === 0} onClick={() => setChosen(moveFeature(chosen, i, -1))}><ArrowUp className="h-3 w-3" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Move ${id} later`} disabled={i === chosen.length - 1} onClick={() => setChosen(moveFeature(chosen, i, 1))}><ArrowDown className="h-3 w-3" /></Button>
        </li>
      ))}
    </ol>
  )
}

export function TransformFields({ form, onChange }: { form: TransformForm; onChange: (f: TransformForm) => void }) {
  const set = (p: Partial<TransformForm>) => onChange({ ...form, ...p })
  const field = (key: keyof TransformForm, label: string) => (
    <FormField label={label}><Input type="number" inputMode="decimal" value={form[key]} onChange={e => set({ [key]: e.target.value })} /></FormField>
  )
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Pattern">
          <select aria-label="Pattern" className={SELECT} value={form.pattern} onChange={e => set({ pattern: e.target.value as TransformForm['pattern'] })}>
            <option value="NONE">None</option><option value="LINEAR">In a line</option><option value="CIRCULAR">Round a circle</option>
          </select>
        </FormField>
        <FormField label="Mirror about the work zero">
          <select aria-label="Mirror" className={SELECT} value={form.mirror} onChange={e => set({ mirror: e.target.value as TransformForm['mirror'] })}>
            <option value="NONE">No mirror</option><option value="X">X axis (Y becomes -Y)</option><option value="Y">Y axis (X becomes -X)</option><option value="XY">Both (4 corners)</option>
          </select>
        </FormField>
        <FormField label="Order of the features">
          <select aria-label="Order" className={SELECT} value={form.order} onChange={e => set({ order: e.target.value as TransformForm['order'] })}>
            <option value="PICKED">As listed above</option><option value="NEAREST">Nearest first</option>
          </select>
        </FormField>
      </div>
      {form.pattern !== 'NONE' && (
        <div className="grid gap-3 sm:grid-cols-3">
          {field('count', 'Places (with the original)')}
          {form.pattern === 'LINEAR' ? <>{field('dx', 'Step in X (mm)')}{field('dy', 'Step in Y (mm)')}</> : <>{field('step', 'Angle between copies (°)')}{field('cx', 'Centre X (mm)')}{field('cy', 'Centre Y (mm)')}</>}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {field('rotAngle', 'Rotate: add a copy turned by (�)')}{field('rotCx', 'Rotate about X (mm)')}{field('rotCy', 'Rotate about Y (mm)')}
        {field('scaleFactor', 'Scale: add a copy resized by (0.25 to 4)')}{field('scaleCx', 'Scale about X (mm)')}{field('scaleCy', 'Scale about Y (mm)')}
      </div>
      <p className="text-xs text-muted-foreground">Rotate and scale add places; a copied hole keeps its diameter, a copied pocket is resized in plan only. Refused when the copy leaves the block, lands on another feature, or the cutter is too big for it. Edges of free walls (planar contours) are not copied.</p>
      <p className="text-xs text-muted-foreground">Copies are cut where the model has no feature: check them against the drawing. A copy outside the block or on another hole is refused.</p>
    </div>
  )
}

export function MoreSetup({ form, onChange }: { form: MoreForm; onChange: (f: MoreForm) => void }) {
  const set = (p: Partial<MoreForm>) => onChange({ ...form, ...p })
  const machines = useQuery({ queryKey: ['cam-machines'], queryFn: () => camMachineApi.list() })
  // A machine of the library fills the three limits and the rotary axes in one go
  const take = (id: string) => {
    const m = machines.data?.find(x => x.id === id)
    if (m) set({ maxFeed: String(m.maxFeed), rapidRate: String(m.rapidRate), toolChangeSec: String(Number(m.toolChangeSec)), rotary: m.rotary })
  }
  const num = (key: keyof MoreForm, label: string, placeholder?: string) => (
    <FormField label={label}><Input type="number" inputMode="decimal" placeholder={placeholder} value={form[key]} onChange={e => set({ [key]: e.target.value })} /></FormField>
  )
  const dir = (key: 'dirA' | 'dirB', label: string) => (
    <FormField label={label}>
      <select aria-label={label} className={SELECT} value={form[key]} onChange={e => set({ [key]: e.target.value } as Partial<MoreForm>)}>
        <option value="">Use the general setting</option><option value="CLIMB">Climb</option><option value="CONVENTIONAL">Conventional</option>
      </select>
    </FormField>
  )
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Which face is up is fixed by the model: side A is as modelled, side B is turned over about X. Choose the safe height and the direction for each side.</p>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        {num('safeA', 'Side A safe height (mm)', 'general')}{dir('dirA', 'Side A milling')}
        {num('safeB', 'Side B safe height (mm)', 'general')}{dir('dirB', 'Side B milling')}
      </div>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Machine limits for the time (all three, or none)</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Take them from the machine library" hint="Also fills the rotary axes below">
          <select aria-label="Machine of the library" className={SELECT} value="" onChange={e => take(e.target.value)} disabled={machines.isLoading || !machines.data?.length}>
            <option value="">{machines.isLoading ? 'Loading...' : machines.error ? 'Could not load the machines' : machines.data?.length ? 'Pick a machine' : 'No machine in the library'}</option>
            {machines.data?.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {num('maxFeed', 'Highest cutting feed (mm/min)')}{num('rapidRate', 'Rapid rate (mm/min)')}{num('toolChangeSec', 'One tool change (s)')}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Rotary axes of the machine" hint="Wrapping is refused when its axis is not here, or when this is left empty">
          <select aria-label="Rotary axes" className={SELECT} value={form.rotary} onChange={e => set({ rotary: e.target.value as MoreForm['rotary'] })}>
            <option value="">Not set</option><option value="NONE">None</option><option value="A">A</option><option value="B">B</option><option value="AB">A and B</option>
          </select>
        </FormField>
      </div>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Gun drill limits (all three, or none)</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {num('gunMin', 'Smallest gun drill Ø (mm)', '2')}{num('gunMax', 'Biggest gun drill Ø (mm)', '30')}{num('gunRatio', 'Deepest (diameters)', '100')}
      </div>
    </div>
  )
}

const TONE = { ok: 'text-green-700', near: 'text-amber-700', over: 'text-red-700', unknown: 'text-muted-foreground' } as const
export function ToolUseList({ use }: { use: CamToolUse[] | undefined }) {
  if (!use?.length) return null
  return (
    <div className="mt-3 space-y-1" aria-label="Tool life">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tool life in this program</p>
      {use.map(u => <p key={u.toolNo} className={`text-xs ${TONE[u.level]}`}>{u.text}</p>)}
    </div>
  )
}
