/**
 * More by-hand operations: thread milling, deep-hole drilling, rest milling of corners and engraving. The kind is chosen
 * in the operation editor (ByHand.tsx, group "More operations"); this shows the fields of that kind. Climb or conventional
 * milling is a setting of the Setup step.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { CamExtraKind, CamManualOperation } from '@/lib/api'
import { buildExtraOp, EMPTY_EXTRA, EXTRA_LABELS, type ExtraForm } from '@/lib/camExtra'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const EXTRA_HELP: Record<CamExtraKind, string> = {
  THREAD_MILL: 'Cuts a thread with a thread mill that spirals in the hole or round a boss. Click the holes on the model.',
  DEEP_DRILL: 'Drills deep holes in pecks so the chips clear. Click the holes on the model.',
  REST: 'Cleans the corners a bigger cutter left in a pocket. The pocket must be milled earlier in the list.',
  ENGRAVE: 'Writes text in one stroke on a pocket floor or the outer face.',
  BACK_BORE: 'Bores a through hole bigger from the far side with a back-boring bar (Fanuc only). Drill the small hole first. Click the through holes.',
  GUN_DRILL: 'Drills very deep small holes with a gun drill in long pecks. Needs coolant through the spindle. Click the holes.',
}
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>
)

export function ByHandExtra({ kind, chosen, nextTool, onAdd }: {
  kind: CamExtraKind; chosen: string[]; nextTool: number; onAdd: (op: CamManualOperation) => void
}) {
  const [form, setForm] = useState<ExtraForm>(EMPTY_EXTRA)
  const set = (patch: Partial<ExtraForm>) => setForm(f => ({ ...f, ...patch }))
  const built = buildExtraOp(kind, form, chosen, nextTool)
  const text = (key: keyof ExtraForm, label: string, props: { placeholder?: string; step?: string; type?: string } = {}) => (
    <FormField label={label}><Input type={props.type ?? 'number'} step={props.step} placeholder={props.placeholder} value={String(form[key])} onChange={e => set({ [key]: e.target.value } as Partial<ExtraForm>)} /></FormField>
  )
  return (
    <div className="space-y-3" data-testid="by-hand-extra">
      <p className="text-xs text-muted-foreground">{EXTRA_HELP[kind]}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {text('toolNo', 'Tool number', { placeholder: String(nextTool) })}
        {text('toolDia', kind === 'THREAD_MILL' ? 'Thread mill Ø (mm)' : kind === 'BACK_BORE' ? 'Boring bar Ø (mm)' : kind === 'REST' ? 'Smaller cutter Ø (mm)' : kind === 'ENGRAVE' ? 'Tool tip Ø (mm)' : 'Drill Ø (from the hole)', { step: '0.1' })}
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
        {kind === 'BACK_BORE' && (
          <>
            {text('preDia', 'Hole already there Ø (mm)')}
            {text('shift', 'Shift (mm)', { step: '0.1', placeholder: 'worked out' })}
          </>
        )}
        {kind === 'GUN_DRILL' && text('peck', 'Peck depth (mm)', { placeholder: '3 diameters' })}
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
        <Button variant="outline" disabled={'error' in built} onClick={() => { if ('op' in built) { onAdd(built.op); setForm(f => ({ ...f, toolNo: '' })) } }}><Plus className="mr-1 h-4 w-4" />Add operation</Button>
        {'error' in built && <span className="text-xs text-muted-foreground">{built.error}</span>}
      </div>
    </div>
  )
}
