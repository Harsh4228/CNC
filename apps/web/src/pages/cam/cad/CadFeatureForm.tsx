// The fields of one feature, generated from lib/cad/cadFields.ts: numbers, choices, switches, a sketch (plane, offset and
// a loop) and a repeat target. Every change hands back a whole new feature; nothing here touches the kernel.
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { type Feature, type Loop, type Profile, FEATURE_LABEL } from '@/lib/cad/cadDoc'
import { type Field, LOOP_FIELDS, LOOP_KINDS, type LoopKind, defaultLoop, getAt, pathToText, pointsToText, setAt, textToPath, textToPoints } from '@/lib/cad/cadFields'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

/** A number box that keeps what is typed (including "-" or "1.") and only passes up whole numbers */
function Num({ value, onChange, min, step, disabled, empty }: { value: number | undefined; onChange: (n: number | undefined) => void; min?: number; step?: number; disabled?: boolean; empty?: boolean }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input
      type="text" inputMode="decimal" disabled={disabled} value={text ?? (value === undefined ? '' : String(value))} data-min={min} data-step={step}
      onChange={(e) => {
        const t = e.target.value
        setText(t)
        if (t.trim() === '') { if (empty) onChange(undefined); return }
        const n = Number(t.replace(',', '.'))
        if (Number.isFinite(n)) onChange(n)
      }}
      onBlur={() => setText(null)}
    />
  )
}

function LoopEditor({ loop, onChange, readOnly }: { loop: Loop; onChange: (l: Loop) => void; readOnly: boolean }) {
  const [text, setText] = useState<string | null>(null)
  const [bad, setBad] = useState<string | null>(null)
  return (
    <div className="space-y-2 rounded-md border p-2">
      <select className={sel} value={loop.kind} disabled={readOnly} onChange={e => onChange(defaultLoop(e.target.value as LoopKind))}>
        {LOOP_KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
      {loop.kind === 'POLYGON' || loop.kind === 'PATH' ? (
        <>
          {loop.kind === 'PATH' && (
            <div className="grid grid-cols-2 gap-2">
              {(['X', 'Y'] as const).map((a, i) => (
                <FormField key={a} label={`Start ${a}`}><Num disabled={readOnly} value={loop.start[i]} onChange={n => onChange({ ...loop, start: i === 0 ? [n ?? 0, loop.start[1]] : [loop.start[0], n ?? 0] })} /></FormField>
              ))}
            </div>
          )}
          <FormField label={loop.kind === 'POLYGON' ? 'Points (X Y per line)' : 'Segments (L x y · A viaX viaY x y · S x y x y …)'} error={bad ?? undefined}>
            <Textarea
              rows={5} className="font-mono text-xs" disabled={readOnly}
              value={text ?? (loop.kind === 'POLYGON' ? pointsToText(loop.points) : pathToText(loop.segs))}
              onChange={(e) => {
                setText(e.target.value)
                if (loop.kind === 'POLYGON') {
                  const r = textToPoints(e.target.value)
                  if (typeof r === 'string') setBad(r); else { setBad(null); onChange({ ...loop, points: r }) }
                } else {
                  const r = textToPath(e.target.value)
                  if (typeof r === 'string') setBad(r); else { setBad(null); onChange({ ...loop, segs: r }) }
                }
              }}
              onBlur={() => { if (!bad) setText(null) }}
            />
          </FormField>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {LOOP_FIELDS[loop.kind].map(f => (
            <FormField key={f.key} label={f.label}>
              <Num disabled={readOnly} min={f.min} step={f.step} empty={f.key === 'r' || f.key === 'angle'} value={(loop as unknown as Record<string, number | undefined>)[f.key]} onChange={n => onChange({ ...loop, [f.key]: n } as Loop)} />
            </FormField>
          ))}
        </div>
      )}
    </div>
  )
}

function ProfileEditor({ profile, onChange, readOnly }: { profile: Profile; onChange: (p: Profile) => void; readOnly: boolean }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Plane">
          <select className={sel} value={profile.plane} disabled={readOnly} onChange={e => onChange({ ...profile, plane: e.target.value as Profile['plane'] })}>
            <option value="XY">XY (top)</option><option value="XZ">XZ (front)</option><option value="YZ">YZ (side)</option>
          </select>
        </FormField>
        <FormField label="Offset (mm)"><Num disabled={readOnly} value={profile.offset} onChange={n => onChange({ ...profile, offset: n ?? 0 })} /></FormField>
      </div>
      <LoopEditor loop={profile.outer} readOnly={readOnly} onChange={outer => onChange({ ...profile, outer })} />
      {(profile.inner ?? []).map((l, i) => (
        <div key={i}>
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>Hole in the sketch {i + 1}</span>
            {!readOnly && <button type="button" className="underline" onClick={() => onChange({ ...profile, inner: (profile.inner ?? []).filter((_, j) => j !== i) })}>Remove</button>}
          </div>
          <LoopEditor loop={l} readOnly={readOnly} onChange={n => onChange({ ...profile, inner: (profile.inner ?? []).map((x, j) => j === i ? n : x) })} />
        </div>
      ))}
      {!readOnly && <button type="button" className="text-xs underline" onClick={() => onChange({ ...profile, inner: [...(profile.inner ?? []), defaultLoop('CIRCLE')] })}>Cut a hole in the sketch</button>}
    </div>
  )
}

export function FeatureForm({ feature, fields, earlier, readOnly, onChange }: {
  feature: Feature; fields: Field[]; earlier: Feature[]; readOnly: boolean; onChange: (f: Feature) => void
}) {
  const set = (path: string, value: unknown) => onChange(setAt(feature, path, value))
  return (
    <div className="space-y-3">
      {fields.map((f) => {
        const value = getAt(feature, f.path)
        switch (f.kind) {
          case 'number':
            return (
              <FormField key={f.path} label={f.unit ? `${f.label} (${f.unit})` : f.label}>
                <Num disabled={readOnly} min={f.min} step={f.step} empty={f.path === 'draft' || f.path === 'twist' || f.path === 'cx' || f.path === 'cy' || f.path === 'offset'} value={value as number | undefined} onChange={n => set(f.path, n)} />
              </FormField>
            )
          case 'through':
            return (
              <FormField key={f.path} label={f.unit ? `${f.label} (${f.unit})` : f.label}>
                <Num disabled={readOnly} empty value={value as number | undefined} onChange={n => {
                  // an optional group (counterbore, countersink) is dropped when its first number is cleared
                  if (f.path.startsWith('cbore.') || f.path.startsWith('csk.')) {
                    const group = f.path.split('.')[0]
                    const next = setAt(feature, f.path, n)
                    const g = getAt(next, group) as Record<string, unknown> | undefined
                    const empty = !g || Object.values(g).every(v => v === undefined)
                    onChange(empty ? setAt(next, group, undefined) : next)
                  } else set(f.path, n ?? null)
                }} />
              </FormField>
            )
          case 'select':
            return (
              <FormField key={f.path} label={f.label}>
                <select className={sel} disabled={readOnly} value={String(value ?? '')} onChange={e => set(f.path, e.target.value)}>
                  {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </FormField>
            )
          case 'bool':
            return (
              <div key={f.path} className="flex items-center justify-between gap-2">
                <span className="text-sm">{f.label}</span>
                <Switch disabled={readOnly} checked={Boolean(value)} onCheckedChange={v => set(f.path, v || undefined)} />
              </div>
            )
          case 'profile':
            return (
              <div key={f.path} className="space-y-1">
                <span className="text-sm font-medium">{f.label}</span>
                <ProfileEditor readOnly={readOnly} profile={value as Profile} onChange={p => set(f.path, p)} />
              </div>
            )
          case 'loop':
            return (
              <div key={f.path} className="space-y-1">
                <span className="text-sm font-medium">{f.label}</span>
                <LoopEditor readOnly={readOnly} loop={value as Loop} onChange={l => set(f.path, l)} />
              </div>
            )
          case 'ref':
            return (
              <FormField key={f.path} label={f.label}>
                <select className={sel} disabled={readOnly} value={String(value ?? '')} onChange={e => set(f.path, e.target.value)}>
                  <option value="">Choose a feature…</option>
                  {earlier.map(e => <option key={e.id} value={e.id}>{e.name || FEATURE_LABEL[e.type]}</option>)}
                </select>
              </FormField>
            )
        }
      })}
    </div>
  )
}
