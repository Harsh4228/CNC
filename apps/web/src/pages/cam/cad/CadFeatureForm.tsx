// The fields of one feature, generated from lib/cad/cadFields.ts: numbers, choices, switches, a sketch (plane, offset and
// a loop) and a repeat target. Every change hands back a whole new feature; nothing here touches the kernel.
// Every number can be a plain number or an expression of the part's parameters, typed with a leading "=" ("=width/2").
import { createContext, useContext, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { type Feature, type Loop, type Profile, FEATURE_LABEL } from '@/lib/cad/cadDoc'
import { type Field, LOOP_FIELDS, LOOP_KINDS, type LoopKind, defaultLoop, getAt, pathToText, pointsToText, setAt, textToPath, textToPoints } from '@/lib/cad/cadFields'
import { dropExprUnder, setExprAt } from '@/lib/cad/cadParams'

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

/** The feature being edited and how to hand a changed one back; the number boxes read and write through it */
const FeatureCtx = createContext<{ feature: Feature; onChange: (f: Feature) => void } | null>(null)

/**
 * A number box. It keeps what is typed (including "-" or "1.") and only passes up whole numbers. Text starting with "="
 * is an expression of the part's parameters: it is kept on the feature and its value shows beside it.
 * `path` is the number's place in the feature ("depth", "profile.outer.w"); `custom` builds the changed feature itself
 * (for the optional groups of a hole).
 */
function Num({ path, value, min, step, disabled, empty, custom }: {
  path: string; value: number | undefined; min?: number; step?: number; disabled?: boolean; empty?: boolean
  custom?: (n: number | undefined) => Feature
}) {
  const ctx = useContext(FeatureCtx)
  const [text, setText] = useState<string | null>(null)
  if (!ctx) return null
  const { feature, onChange } = ctx
  const expr = feature.expr?.[path]
  // A plain number replaces any expression the box had
  const plain = (n: number | undefined) => onChange(setExprAt(custom ? custom(n) : setAt(feature, path, n), path, undefined))
  return (
    <div>
      <Input
        type="text" inputMode={expr === undefined ? 'decimal' : 'text'} disabled={disabled} data-min={min} data-step={step}
        value={text ?? (expr !== undefined ? `=${expr}` : value === undefined || value === null ? '' : String(value))}
        placeholder={disabled ? undefined : 'number, or =expression'}
        className={expr !== undefined ? 'font-mono' : undefined}
        onChange={(e) => {
          const t = e.target.value
          setText(t)
          if (t.trim().startsWith('=')) {
            const src = t.trim().slice(1).trim()
            if (src) onChange(setExprAt(feature, path, src))
            return
          }
          if (t.trim() === '') { if (empty) plain(undefined); return }
          const n = Number(t.replace(',', '.'))
          if (Number.isFinite(n)) plain(n)
        }}
        onBlur={() => setText(null)}
      />
      {expr !== undefined && <p className="mt-0.5 text-xs text-muted-foreground">= {value === undefined || value === null ? '—' : Number(value.toFixed(4))}</p>}
    </div>
  )
}

function LoopEditor({ loop, path, onChange, readOnly }: { loop: Loop; path: string; onChange: (l: Loop) => void; readOnly: boolean }) {
  const ctx = useContext(FeatureCtx)
  const [text, setText] = useState<string | null>(null)
  const [bad, setBad] = useState<string | null>(null)
  return (
    <div className="space-y-2 rounded-md border p-2">
      {/* a new shape starts from its own numbers: the old shape's expressions go with it */}
      <select className={sel} value={loop.kind} disabled={readOnly}
        onChange={e => ctx ? ctx.onChange(dropExprUnder(setAt(ctx.feature, path, defaultLoop(e.target.value as LoopKind)), path)) : onChange(defaultLoop(e.target.value as LoopKind))}>
        {LOOP_KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
      {loop.kind === 'POLYGON' || loop.kind === 'PATH' ? (
        <>
          {loop.kind === 'PATH' && (
            <div className="grid grid-cols-2 gap-2">
              {(['X', 'Y'] as const).map((a, i) => (
                <FormField key={a} label={`Start ${a}`}><Num path={`${path}.start.${i}`} disabled={readOnly} value={loop.start[i]} empty /></FormField>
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
              <Num path={`${path}.${f.key}`} disabled={readOnly} min={f.min} step={f.step} empty={f.key === 'r' || f.key === 'angle'} value={(loop as unknown as Record<string, number | undefined>)[f.key]} />
            </FormField>
          ))}
        </div>
      )}
    </div>
  )
}

function ProfileEditor({ profile, path, onChange, readOnly }: { profile: Profile; path: string; onChange: (p: Profile) => void; readOnly: boolean }) {
  const ctx = useContext(FeatureCtx)
  // Removing a hole renumbers the ones after it: their expressions would point at the wrong loops
  const removeInner = (i: number) => {
    const inner = (profile.inner ?? []).filter((_, j) => j !== i)
    if (ctx) ctx.onChange(dropExprUnder(setAt(ctx.feature, `${path}.inner`, inner), `${path}.inner`))
    else onChange({ ...profile, inner })
  }
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Plane">
          <select className={sel} value={profile.plane} disabled={readOnly} onChange={e => onChange({ ...profile, plane: e.target.value as Profile['plane'] })}>
            <option value="XY">XY (top)</option><option value="XZ">XZ (front)</option><option value="YZ">YZ (side)</option>
          </select>
        </FormField>
        <FormField label="Offset (mm)"><Num path={`${path}.offset`} disabled={readOnly} value={profile.offset} /></FormField>
      </div>
      <LoopEditor loop={profile.outer} path={`${path}.outer`} readOnly={readOnly} onChange={outer => onChange({ ...profile, outer })} />
      {(profile.inner ?? []).map((l, i) => (
        <div key={i}>
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>Hole in the sketch {i + 1}</span>
            {!readOnly && <button type="button" className="underline" onClick={() => removeInner(i)}>Remove</button>}
          </div>
          <LoopEditor loop={l} path={`${path}.inner.${i}`} readOnly={readOnly} onChange={n => onChange({ ...profile, inner: (profile.inner ?? []).map((x, j) => j === i ? n : x) })} />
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
    <FeatureCtx.Provider value={{ feature, onChange }}>
    <div className="space-y-3">
      {fields.map((f) => {
        const value = getAt(feature, f.path)
        switch (f.kind) {
          case 'number':
            return (
              <FormField key={f.path} label={f.unit ? `${f.label} (${f.unit})` : f.label}>
                <Num path={f.path} disabled={readOnly} min={f.min} step={f.step} empty={f.path === 'draft' || f.path === 'twist' || f.path === 'cx' || f.path === 'cy' || f.path === 'offset'} value={value as number | undefined} />
              </FormField>
            )
          case 'through':
            return (
              <FormField key={f.path} label={f.unit ? `${f.label} (${f.unit})` : f.label}>
                <Num path={f.path} disabled={readOnly} empty value={value as number | undefined} custom={n => {
                  // an optional group (counterbore, countersink) is dropped when its first number is cleared
                  if (f.path.startsWith('cbore.') || f.path.startsWith('csk.')) {
                    const group = f.path.split('.')[0]
                    const next = setAt(feature, f.path, n)
                    const g = getAt(next, group) as Record<string, unknown> | undefined
                    const none = !g || Object.values(g).every(v => v === undefined)
                    return none ? setAt(next, group, undefined) : next
                  }
                  return setAt(feature, f.path, n ?? null)
                }} />
              </FormField>
            )
          case 'select':
            return (
              <FormField key={f.path} label={f.label}>
                {/* an empty choice ("Plain hole") removes the setting */}
                <select className={sel} disabled={readOnly} value={String(value ?? '')} onChange={e => set(f.path, e.target.value === '' ? undefined : e.target.value)}>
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
                <ProfileEditor readOnly={readOnly} profile={value as Profile} path={f.path} onChange={p => set(f.path, p)} />
              </div>
            )
          case 'loop':
            return (
              <div key={f.path} className="space-y-1">
                <span className="text-sm font-medium">{f.label}</span>
                <LoopEditor readOnly={readOnly} loop={value as Loop} path={f.path} onChange={l => set(f.path, l)} />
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
    </FeatureCtx.Provider>
  )
}
