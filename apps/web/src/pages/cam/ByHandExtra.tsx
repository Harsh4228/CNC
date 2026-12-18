/**
 * More by-hand operations: thread milling, deep-hole drilling, rest milling of corners, engraving, and the choice of
 * climb or conventional milling for pocket and contour loops. Mounted under "New operation" in ByHand.tsx.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { CamExtraKind, CamManualOperation } from '@/lib/api'
import { buildExtraOp, EMPTY_EXTRA, EXTRA_LABELS, type ExtraForm } from '@/lib/camExtra'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>
)

export function ByHandExtra({ chosen, nextTool, onAdd, conventional, onConventional }: {
  chosen: string[]; nextTool: number; onAdd: (op: CamManualOperation) => void; conventional: boolean; onConventional: (v: boolean) => void
}) {
  const [kind, setKind] = useState<CamExtraKind>('THREAD_MILL')
  const [form, setForm] = useState<ExtraForm>(EMPTY_EXTRA)
  const set = (patch: Partial<ExtraForm>) => setForm(f => ({ ...f, ...patch }))
  const built = buildExtraOp(kind, form, chosen, nextTool)
  const text = (key: keyof ExtraForm, label: string, props: { placeholder?: string; step?: string; type?: string } = {}) => (
    <FormField label={label}><Input type={props.type ?? 'number'} step={props.step} placeholder={props.placeholder} value={String(form[key])} onChange={e => set({ [key]: e.target.value } as Partial<ExtraForm>)} /></FormField>
  )
  return (
    <div className="rounded-md border p-3" data-testid="by-hand-extra">
      <p className="mb-1 text-sm font-semibold">More operations</p>
      <p className="mb-2 text-xs text-muted-foreground">Thread milling, deep-hole drilling, rest milling and engraving use the holes and pockets chosen on the model above. Rest milling needs the pocket milled by a bigger cutter earlier in the list.</p>
      <div className="mb-3"><Check label="Conventional milling of pocket walls, steps and chamfers (default is climb milling, counter clockwise round a pocket)" checked={conventional} onChange={onConventional} /></div>
      <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <FormField label="Operation">
          <select aria-label="More operation" className={SELECT} value={kind} onChange={e => setKind(e.target.value as CamExtraKind)}>
            {Object.entries(EXTRA_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </FormField>
        {text('toolNo', 'Tool number', { placeholder: String(nextTool) })}
        {text('toolDia', kind === 'THREAD_MILL' ? 'Thread mill Ø (mm)' : kind === 'REST' ? 'Smaller cutter Ø (mm)' : kind === 'ENGRAVE' ? 'Tool tip Ø (mm)' : 'Drill Ø (from the hole)', { step: '0.1' })}
        {kind === 'THREAD_MILL' && (
          <>
            {text('majorDia', 'Thread Ø (mm)')}
            {text('pitch', 'Pitch (mm)', { step: '0.05' })}
            {text('threadDepth', form.external ? 'Thread length (mm)' : 'Thread length (mm, auto)', { step: '0.5' })}
            {text('cutLength', 'Multi-tooth cutting length (mm)', { placeholder: 'single point' })}
            <Check label="External thread (on a boss)" checked={form.external} onChange={v => set({ external: v })} />
            <Check label="Left-hand thread" checked={form.leftHand} onChange={v => set({ leftHand: v })} />
            <Check label="Conventional (default climb)" checked={form.conventionalThread} onChange={v => set({ conventionalThread: v })} />
            {form.external && (
              <>
                <FormField label="Side"><select aria-label="Thread side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
                <FormField label="Boss centres (X Y, one per line)"><textarea aria-label="Boss centres" className="min-h-9 w-full rounded-md border border-input bg-background px-2 py-1 text-sm" value={form.centres} onChange={e => set({ centres: e.target.value })} /></FormField>
              </>
            )}
          </>
        )}
        {kind === 'DEEP_DRILL' && (
          <>
            {text('peck', 'Peck depth (mm)', { placeholder: 'half the diameter' })}
            <Check label="Chip-breaking (G73) instead of full retract (G83)" checked={form.chipBreak} onChange={v => set({ chipBreak: v })} />
            {form.chipBreak && text('retract', 'Short retract (mm, Siemens)', { placeholder: '1' })}
            <Check label="Coolant-through drill" checked={form.coolantThrough} onChange={v => set({ coolantThrough: v })} />
          </>
        )}
        {kind === 'REST' && text('bigDia', 'Bigger cutter Ø (auto)', { placeholder: 'from the earlier milling' })}
        {kind === 'ENGRAVE' && (
          <>
            {text('text', 'Text', { type: 'text' })}
            {text('height', 'Letter height (mm)')}
            {text('depth', 'Depth (mm)', { step: '0.05' })}
            {text('x', 'Start X (lower left)')}
            {text('y', 'Start Y')}
            {text('angle', 'Angle (°)')}
            {!chosen.some(id => id.startsWith('P')) && <FormField label="Outer face of side"><select aria-label="Engrave side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>}
          </>
        )}
        {text('rpm', 'Speed (rpm)', { placeholder: 'auto' })}
        {text('feed', kind === 'THREAD_MILL' ? 'Edge feed (mm/min)' : 'Feed (mm/min)', { placeholder: 'auto' })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {kind === 'ENGRAVE' ? 'Positions are as seen from the side, from the work zero. Choose a pocket to engrave on its floor, or nothing for the outer face. ' : ''}
        {kind === 'THREAD_MILL' ? 'The code is refused when the hole is too small for the thread or the cutter does not fit. ' : ''}
        Every program must be proven on the control&apos;s graphics first.
      </p>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={'error' in built} onClick={() => { if ('op' in built) { onAdd(built.op); setForm(f => ({ ...f, toolNo: '' })) } }}><Plus className="mr-1 h-3.5 w-3.5" />Add operation</Button>
        {'error' in built && <span className="text-xs text-muted-foreground">{built.error}</span>}
      </div>
    </div>
  )
}
