/**
 * T-slot and dovetail slots (typed, with a T-slot or dovetail cutter from the tool library) and 4th-axis wrapping of
 * text or a path round a cylinder. The kind is chosen in the operation editor (ByHand.tsx); this shows the fields of that
 * kind. The server proves what it can (neck through the throat, head fits, neck length, throat in the model, way in; the
 * machine's rotary axis) and refuses the rest in plain words. Nothing here is proven on a machine.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { camToolApi, type CamManualOperation, type CamUndercutKind, type CamWrapKind } from '@/lib/api'
import { buildUndercutOp, EMPTY_UNDERCUT, fromLibrary, UNDERCUT_HELP, type UndercutForm } from '@/lib/camUndercut'
import { SELECT } from './CamUi'

export function ByHandUndercut({ kind, chosen, nextTool, onAdd }: {
  kind: CamUndercutKind | CamWrapKind; chosen: string[]; nextTool: number; onAdd: (op: CamManualOperation) => void
}) {
  const [form, setForm] = useState<UndercutForm>(EMPTY_UNDERCUT)
  const set = (patch: Partial<UndercutForm>) => setForm(f => ({ ...f, ...patch }))
  const built = buildUndercutOp(kind, form, chosen, nextTool)
  const slot = kind === 'T_SLOT' || kind === 'DOVETAIL'
  const libKind = kind === 'T_SLOT' ? 'T_SLOT_CUTTER' : 'DOVETAIL_CUTTER'
  const library = useQuery({ queryKey: ['cam-tool-library', 'undercut', libKind], queryFn: () => camToolApi.list({ kind: libKind }), enabled: slot })
  const text = (key: keyof UndercutForm, label: string, props: { placeholder?: string; step?: string; hint?: string } = {}) => (
    <FormField label={label} hint={props.hint}>
      <Input type="number" inputMode="decimal" step={props.step ?? 'any'} placeholder={props.placeholder} value={String(form[key])} onChange={e => set({ [key]: e.target.value } as Partial<UndercutForm>)} />
    </FormField>
  )
  const other = form.axis === 'X' ? 'Y' : 'X'
  return (
    <div className="space-y-3" data-testid="by-hand-undercut">
      <p className="text-xs text-muted-foreground">{UNDERCUT_HELP[kind]}</p>
      {slot && (
        <FormField label="Take the cutter from the tool library" hint="Fills the head diameter, neck, head thickness, neck length and flank angle">
          <select aria-label="Cutter of the library" className={SELECT} value="" disabled={library.isLoading || !library.data?.length}
            onChange={(e) => { const t = library.data?.find(x => x.id === e.target.value); if (t) set({ ...fromLibrary(t), toolNo: t.toolNumber ? String(t.toolNumber) : form.toolNo }) }}>
            <option value="">{library.isLoading ? 'Loading...' : library.error ? 'Could not load the tool library' : library.data?.length ? 'Pick a cutter' : `No ${kind === 'T_SLOT' ? 'T-slot' : 'dovetail'} cutter in the library: add one under CAM tool library`}</option>
            {library.data?.map(t => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}
          </select>
        </FormField>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {text('toolNo', 'Tool number', { placeholder: String(nextTool) })}
        {text('toolDia', slot ? 'Cutter head Ø (mm)' : kind === 'WRAP_TEXT' ? 'Engraving tip Ø (mm)' : 'Cutter Ø (mm)', { step: '0.01' })}
        {text('rpm', 'Speed (rpm)', { placeholder: 'auto' })}
        {text('feed', slot ? 'Feed (mm/min)' : 'Feed on the surface (mm/min)', { placeholder: 'auto' })}
      </div>
      {slot ? (
        <>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">The slot</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Side"><select aria-label="Slot side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
            <FormField label="Direction of the slot"><select aria-label="Slot direction" className={SELECT} value={form.axis} onChange={e => set({ axis: e.target.value as 'X' | 'Y' })}><option value="X">Along X</option><option value="Y">Along Y</option></select></FormField>
            {text('across', `Centre line position ${other} (mm)`, { hint: 'From the work zero' })}
            <FormField label="How the cutter gets in" hint="Open end: it slides in from outside. Relief: it drops into a hole or pocket made before.">
              <select aria-label="Entry" className={SELECT} value={form.entry} onChange={e => set({ entry: e.target.value as UndercutForm['entry'] })}><option value="RELIEF">From a relief (hole or pocket)</option><option value="OPEN_END">From an open end</option></select>
            </FormField>
            {text('from', `Cutter centre starts at ${form.axis} (mm)`, { hint: form.entry === 'OPEN_END' ? 'Outside the part' : 'The centre of the relief' })}
            {text('to', `Cutter centre stops at ${form.axis} (mm)`)}
            {text('throatWidth', kind === 'T_SLOT' ? 'Throat width (mm)' : 'Opening width at the face (mm)', { step: '0.1' })}
            {text('depth', 'Total depth from the face (mm)', { step: '0.1' })}
            {kind === 'T_SLOT' ? (
              <>
                {text('headWidth', 'Head width (mm)', { step: '0.1' })}
                {text('throatDepth', 'Throat depth above the head (mm)', { step: '0.1' })}
              </>
            ) : text('angle', 'Wall angle from straight down (degrees)', { step: '0.5' })}
          </div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">The cutter</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {text('neckDia', 'Neck Ø (mm)', { step: '0.1' })}
            {text('headThick', kind === 'T_SLOT' ? 'Head thickness (mm)' : 'Cutting height of the flank (mm)', { step: '0.1' })}
            {text('neckLength', 'Neck length above the head (mm)', { step: '0.1' })}
            {kind === 'DOVETAIL' && text('flankAngle', 'Cutter flank angle (degrees)', { step: '0.5' })}
          </div>
        </>
      ) : (
        <>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">The cylinder</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Rotary axis" hint="A turns the part about X, B about Y. The machine must have it.">
              <select aria-label="Rotary axis" className={SELECT} value={form.rotaryAxis} onChange={e => set({ rotaryAxis: e.target.value as 'A' | 'B' })}><option value="A">A (part along X)</option><option value="B">B (part along Y)</option></select>
            </FormField>
            {text('diameter', 'Cylinder diameter (mm)', { step: '0.1' })}
            {text('wrapDepth', 'Depth (mm)', { step: '0.01' })}
            {text('startAngle', `Start angle on ${form.rotaryAxis} (degrees)`)}
            {text('startAlong', `Start distance along the part from the finished face of end A (mm)`)}
            {kind === 'WRAP_TEXT' && (
              <>
                <FormField label="Text" hint="Letters, digits, space and - . / :"><Input aria-label="Wrapped text" maxLength={40} value={form.text} onChange={e => set({ text: e.target.value })} /></FormField>
                {text('height', 'Letter height (mm)', { step: '0.5' })}
                {text('textAngle', 'Text angle (degrees)', { hint: '0 runs round the part, 90 runs along it' })}
              </>
            )}
          </div>
          {kind === 'WRAP_PATH' && (
            <>
              <FormField label="Points (mm round the part, mm along it, one pair per line)" hint="Measured from the start. The cutter centre follows the line.">
                <textarea aria-label="Wrap path" className="min-h-20 w-full rounded-md border border-input bg-background px-2 py-1 text-sm" value={form.path} onChange={e => set({ path: e.target.value })} />
              </FormField>
              <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={form.closed} onChange={e => set({ closed: e.target.checked })} />Return to the first point (closed contour)</label>
            </>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">Every program must be proven on the control&apos;s graphics first.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={'error' in built} onClick={() => { if ('op' in built) { onAdd(built.op); setForm(f => ({ ...f, toolNo: '' })) } }}><Plus className="mr-1 h-4 w-4" />Add operation</Button>
        {'error' in built && <span className="text-xs text-muted-foreground">{built.error}</span>}
      </div>
    </div>
  )
}
