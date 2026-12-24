// The fields of one feature, generated from lib/cad/cadFields.ts: numbers, choices, switches, a sketch (plane, offset and
// a loop) and a repeat target. Every change hands back a whole new feature; nothing here touches the kernel.
// Every number can be a plain number or an expression of the part's parameters, typed with a leading "=" ("=width/2").
import { useContext, useState } from 'react'
import { MousePointerClick } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { type Feature, type Loop, type PlaneName, type Profile, FEATURE_LABEL } from '@/lib/cad/cadDoc'
import { type Field, LOOP_FIELDS, LOOP_KINDS, type LoopKind, type PickWhat, defaultLoop, getAt, pathToText, pointsToText, setAt, textToPath, textToPoints } from '@/lib/cad/cadFields'
import { dropExprUnder } from '@/lib/cad/cadParams'
import { FeatureCtx, Num } from './CadNum'
import { PickCtx } from './CadPickCtx'
import { SketchEditor } from './CadSketchEditor'
import { rectTemplate } from '@/lib/cad/cadSketchEdit'

/** Edges or faces clicked in the view: how many, the button that starts / ends picking, and Clear */
function PickField({ path, label, what, value, readOnly, onClear }: { path: string; label: string; what: PickWhat; value: unknown; readOnly: boolean; onClear: () => void }) {
  const pc = useContext(PickCtx)
  const n = what === 'FACE' ? (value ? 1 : 0) : Array.isArray(value) ? value.length : 0
  const on = pc?.active === path
  const text = what === 'FACE' ? (n ? 'Face picked' : 'No face picked yet') : `${n} ${what === 'EDGES' ? 'edge' : 'face'}${n === 1 ? '' : 's'} picked`
  return (
    <div className="space-y-1.5 rounded-md border p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm">{label}</span>
        <span className={`text-xs ${n ? 'font-medium text-blue-700' : 'text-muted-foreground'}`}>{text}</span>
      </div>
      {!readOnly && pc && (
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" variant={on ? 'default' : 'outline'} disabled={!pc.can && !on} onClick={() => on ? pc.stop() : pc.start(path, what)}>
            <MousePointerClick className="mr-1.5 h-3.5 w-3.5" />{on ? 'Done picking' : 'Pick in the view'}
          </Button>
          {n > 0 && <button type="button" className="text-xs underline" onClick={onClear}>Clear</button>}
        </div>
      )}
      {pc && !pc.can && <p className="text-xs text-muted-foreground">Nothing to pick on yet: add a solid before this feature.</p>}
      {on && <p className="text-xs text-muted-foreground">{what === 'EDGES' ? 'Click edges in the view to add or remove them.' : what === 'FACES' ? 'Click faces in the view to add or remove them.' : 'Click one flat face in the view.'} Esc ends.</p>}
    </div>
  )
}

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'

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

function ProfileEditor({ profile, path, onChange, readOnly, on = false }: { profile: Profile; path: string; onChange: (p: Profile) => void; readOnly: boolean; on?: boolean }) {
  const ctx = useContext(FeatureCtx)
  const pc = useContext(PickCtx)
  // "A flat face I click" is chosen before a face is picked: remember the choice until then
  const [wantFace, setWantFace] = useState(false)
  // Removing a hole renumbers the ones after it: their expressions would point at the wrong loops
  const removeInner = (i: number) => {
    const inner = (profile.inner ?? []).filter((_, j) => j !== i)
    if (ctx) ctx.onChange(dropExprUnder(setAt(ctx.feature, `${path}.inner`, inner), `${path}.inner`))
    else onChange({ ...profile, inner })
  }
  const onFace = wantFace || !!profile.face
  const where = onFace ? 'FACE' : profile.datum !== undefined ? `datum:${profile.datum}` : profile.plane
  const place = (v: string) => {
    const { datum: _d, face: _f, ...rest } = profile
    if (v === 'FACE') { setWantFace(true); onChange(rest); pc?.start(`${path}.face`, 'FACE'); return }
    setWantFace(false)
    if (pc?.active === `${path}.face`) pc.stop()
    onChange(v.startsWith('datum:') ? { ...rest, datum: v.slice(6) } : { ...rest, plane: v as PlaneName })
  }
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Plane">
          <select className={sel} value={where} disabled={readOnly} onChange={e => place(e.target.value)}>
            <option value="XY">XY (top)</option><option value="XZ">XZ (front)</option><option value="YZ">YZ (side)</option>
            {on && pc?.datums.map(d => <option key={d.id} value={`datum:${d.id}`}>{d.label}</option>)}
            {on && <option value="FACE">A flat face I click</option>}
          </select>
        </FormField>
        <FormField label={where === profile.plane ? 'Offset (mm)' : 'Offset along its normal (mm)'}><Num path={`${path}.offset`} disabled={readOnly} value={profile.offset} /></FormField>
      </div>
      {onFace && (
        <PickField path={`${path}.face`} label="Face (0,0 is its middle)" what="FACE" value={profile.face} readOnly={readOnly}
          onClear={() => { const { face: _f, ...rest } = profile; onChange(rest) }} />
      )}
      {/* The outline comes either from typed shapes or from a sketch held by constraints */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm">Constrained sketch (dimensions and rules)</span>
        <Switch disabled={readOnly} checked={!!profile.sketch} onCheckedChange={v => onChange(v ? { ...profile, sketch: rectTemplate() } : { ...profile, sketch: undefined })} />
      </div>
      {profile.sketch ? <SketchEditor profile={profile} path={path} readOnly={readOnly} onChange={onChange} /> : <>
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
      </>}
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
                <Num path={f.path} disabled={readOnly} min={f.min} step={f.step} empty={f.path === 'draft' || f.path === 'twist' || f.path === 'cx' || f.path === 'cy' || f.path === 'offset' || (f.path === 'angle' && feature.type === 'DATUM')} value={value as number | undefined} />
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
                <ProfileEditor readOnly={readOnly} profile={value as Profile} path={f.path} on={f.on} onChange={p => set(f.path, p)} />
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
          case 'pick':
            if (f.when && getAt(feature, f.when.path) !== f.when.is) return null
            return <PickField key={f.path} path={f.path} label={f.label} what={f.what} value={value} readOnly={readOnly}
              onClear={() => set(f.path, f.what === 'FACE' ? undefined : [])} />
        }
      })}
    </div>
    </FeatureCtx.Provider>
  )
}
