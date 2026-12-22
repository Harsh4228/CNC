// Editor for a constrained sketch: a picture of it as solved, the points (typed positions), the shapes drawn between them,
// and the constraints that hold them. The solved outline becomes the profile (cadParams.resolveDoc); this component only edits
// the sketch and shows how the solver sees it. Not drawn on the model: points are typed, the picture is a check.
import { useContext, useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { FormField } from '@/components/shared/FormField'
import type { Profile } from '@/lib/cad/cadDoc'
import { setAt } from '@/lib/cad/cadFields'
import { dropExprUnder } from '@/lib/cad/cadParams'
import { CONSTRAINT_LABEL, HAS_VALUE, type SkConstraint, type SketchDef, sketchLoops, solveSketch } from '@/lib/cad/cadSketch'
import { TARGETS, addPoint, addShape, changeKind, defaultConstraint, removeConstraint, removeEntity, removePoint, shapesFor, withTarget } from '@/lib/cad/cadSketchEdit'
import { FeatureCtx, Num } from './CadNum'

const sel = 'h-8 rounded-md border bg-background px-1.5 text-xs'
const TYPES = Object.keys(CONSTRAINT_LABEL) as SkConstraint['t'][]

/** The sketch as an SVG picture: shapes in the solved positions, points labelled */
function Picture({ def }: { def: SketchDef }) {
  const W = 240, H = 170, M = 14
  const xs = def.points.map(p => p.x), ys = def.points.map(p => p.y)
  for (const e of def.entities) if (e.t === 'CIRCLE') { const c = def.points.find(p => p.id === e.c); if (c) { xs.push(c.x - e.r, c.x + e.r); ys.push(c.y - e.r, c.y + e.r) } }
  if (xs.length === 0) return <div className="flex h-24 items-center justify-center rounded-md border text-xs text-muted-foreground">Add points and shapes to see the sketch</div>
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const s = Math.min((W - 2 * M) / Math.max(maxX - minX, 1e-6), (H - 2 * M) / Math.max(maxY - minY, 1e-6))
  const X = (x: number) => M + (x - minX) * s + (W - 2 * M - (maxX - minX) * s) / 2
  const Y = (y: number) => H - (M + (y - minY) * s + (H - 2 * M - (maxY - minY) * s) / 2)
  const at = (id: string) => def.points.find(p => p.id === id)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-md border bg-muted/30" role="img" aria-label="The sketch as solved">
      {def.entities.map(e => {
        if (e.t === 'LINE') { const a = at(e.a), b = at(e.b); return a && b ? <line key={e.id} x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)} stroke="currentColor" strokeWidth={1.5} /> : null }
        if (e.t === 'CIRCLE') { const c = at(e.c); return c ? <circle key={e.id} cx={X(c.x)} cy={Y(c.y)} r={e.r * s} fill="none" stroke="currentColor" strokeWidth={1.5} /> : null }
        const a = at(e.a), b = at(e.b), c = at(e.c)
        if (!a || !b || !c) return null
        const r = Math.hypot(a.x - c.x, a.y - c.y)
        const ccw = e.ccw !== false
        let sweep = Math.atan2(b.y - c.y, b.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x)
        sweep = ccw ? ((sweep % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) : ((-sweep % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
        // y is flipped on the screen, so a counter-clockwise arc is drawn with sweep flag 0
        return <path key={e.id} d={`M ${X(a.x)} ${Y(a.y)} A ${r * s} ${r * s} 0 ${sweep > Math.PI ? 1 : 0} ${ccw ? 0 : 1} ${X(b.x)} ${Y(b.y)}`} fill="none" stroke="currentColor" strokeWidth={1.5} />
      })}
      {def.points.map(p => (
        <g key={p.id}>
          <circle cx={X(p.x)} cy={Y(p.y)} r={p.fixed ? 3.5 : 2.5} className={p.fixed ? 'fill-red-600' : 'fill-sky-600'} />
          <text x={X(p.x) + 5} y={Y(p.y) - 4} fontSize={9} className="fill-muted-foreground">{p.id}</text>
        </g>
      ))}
    </svg>
  )
}

export function SketchEditor({ profile, path, readOnly, onChange }: { profile: Profile; path: string; readOnly: boolean; onChange: (p: Profile) => void }) {
  const sketch = profile.sketch as SketchDef
  const ctx = useContext(FeatureCtx)
  const sol = useMemo(() => solveSketch(sketch), [sketch])
  const loops = useMemo(() => sketchLoops(sol), [sol])
  const [msg, setMsg] = useState<string | null>(null)
  const [shape, setShape] = useState<{ t: 'LINE' | 'ARC' | 'CIRCLE'; a: string; b: string; c: string; r: string }>({ t: 'LINE', a: '', b: '', c: '', r: '5' })
  const [newKind, setNewKind] = useState<SkConstraint['t']>('DISTANCE')
  const base = `${path}.sketch`

  /** Additions keep every position and number; the result is handed up as the new profile */
  const apply = (r: SketchDef | string) => { if (typeof r === 'string') setMsg(r); else { setMsg(null); onChange({ ...profile, sketch: r }) } }
  /** Removals renumber what is typed as an expression: those under the sketch are cleared with them */
  const applyRemoval = (r: SketchDef) => {
    setMsg(null)
    if (ctx) ctx.onChange(dropExprUnder(setAt(ctx.feature, base, r), base))
    else onChange({ ...profile, sketch: r })
  }
  const pointIds = sketch.points.map(p => p.id)
  const pointSelect = (value: string, on: (v: string) => void, label: string) => (
    <select aria-label={label} className={sel} value={value} disabled={readOnly} onChange={e => on(e.target.value)}>
      <option value="">{label}…</option>
      {pointIds.map(id => <option key={id} value={id}>{id}</option>)}
    </select>
  )

  const statusText = sol.status === 'FULL' ? 'Fully constrained'
    : sol.status === 'UNDER' ? `${sol.dof} free direction${sol.dof === 1 ? '' : 's'} left — add dimensions or constraints (it still builds as drawn)`
    : sol.problems[0] ?? 'Cannot be solved'
  const statusClass = sol.status === 'FULL' ? 'text-emerald-700' : sol.status === 'UNDER' ? 'text-amber-700' : 'text-destructive'

  return (
    <div className="space-y-3 rounded-md border p-2">
      <Picture def={sol.status === 'INVALID' || sol.status === 'CONFLICT' ? sketch : sol.def} />
      <p className={`text-xs font-medium ${statusClass}`}>{statusText}</p>
      {'error' in loops && sol.status !== 'INVALID' && sol.status !== 'CONFLICT' && <p className="text-xs text-destructive">{loops.error}</p>}
      {msg && <p className="text-xs text-destructive">{msg}</p>}

      {/* Points */}
      <div className="space-y-1">
        <div className="flex items-center justify-between"><span className="text-xs font-semibold">Points (X, Y in mm)</span>
          {!readOnly && <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => apply(addPoint(sketch))}>Add point</Button>}
        </div>
        {sketch.points.map((p, i) => (
          <div key={p.id} className="grid grid-cols-[2rem_1fr_1fr_auto_auto] items-start gap-1">
            <span className="pt-2 font-mono text-xs">{p.id}</span>
            <Num path={`${base}.points.${i}.x`} value={p.x} disabled={readOnly} />
            <Num path={`${base}.points.${i}.y`} value={p.y} disabled={readOnly} />
            <label className="flex items-center gap-1 pt-1.5 text-xs" title="A fixed point does not move when the sketch is solved">
              <Switch disabled={readOnly} checked={!!p.fixed} onCheckedChange={v => apply({ ...sketch, points: sketch.points.map(q => q.id === p.id ? { ...q, fixed: v || undefined } : q) })} />fixed
            </label>
            {!readOnly && <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove point ${p.id} and what uses it`} onClick={() => applyRemoval(removePoint(sketch, p.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
          </div>
        ))}
      </div>

      {/* Shapes */}
      <div className="space-y-1">
        <span className="text-xs font-semibold">Shapes</span>
        {sketch.entities.length === 0 && <p className="text-xs text-muted-foreground">Add points, then draw lines, arcs or circles between them.</p>}
        {sketch.entities.map(e => (
          <div key={e.id} className="flex items-center justify-between text-xs">
            <span><span className="font-mono">{e.id}</span> {e.t === 'LINE' ? `line ${e.a} → ${e.b}` : e.t === 'ARC' ? `arc ${e.a} → ${e.b} about ${e.c}${e.ccw === false ? ' (clockwise)' : ''}` : `circle at ${e.c}, radius ${Math.round(e.r * 1000) / 1000}`}</span>
            <span className="flex items-center gap-1">
              {e.t === 'ARC' && !readOnly && (
                <button type="button" className="underline" onClick={() => apply({ ...sketch, entities: sketch.entities.map(x => x.id === e.id && x.t === 'ARC' ? { ...x, ccw: x.ccw === false ? undefined : false } : x) })}>turn round</button>
              )}
              {!readOnly && <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${e.id}`} onClick={() => applyRemoval(removeEntity(sketch, e.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </span>
          </div>
        ))}
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1 pt-1">
            <select aria-label="Kind of shape" className={sel} value={shape.t} onChange={e => setShape({ ...shape, t: e.target.value as 'LINE' | 'ARC' | 'CIRCLE' })}>
              <option value="LINE">Line</option><option value="ARC">Arc</option><option value="CIRCLE">Circle</option>
            </select>
            {shape.t === 'CIRCLE' ? <>{pointSelect(shape.c, v => setShape({ ...shape, c: v }), 'Centre')}<Input aria-label="Radius" className="h-8 w-16 text-xs" value={shape.r} onChange={e => setShape({ ...shape, r: e.target.value })} /></>
              : <>{pointSelect(shape.a, v => setShape({ ...shape, a: v }), 'From')}{pointSelect(shape.b, v => setShape({ ...shape, b: v }), 'To')}
                {shape.t === 'ARC' && pointSelect(shape.c, v => setShape({ ...shape, c: v }), 'Centre')}</>}
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => apply(addShape(sketch, shape.t === 'LINE' ? { t: 'LINE', a: shape.a, b: shape.b } : shape.t === 'ARC' ? { t: 'ARC', a: shape.a, b: shape.b, c: shape.c } : { t: 'CIRCLE', c: shape.c, r: Number(shape.r.replace(',', '.')) }))}>Add</Button>
          </div>
        )}
      </div>

      {/* Constraints */}
      <div className="space-y-1">
        <span className="text-xs font-semibold">Constraints</span>
        {sketch.constraints.length === 0 && <p className="text-xs text-muted-foreground">Dimensions and rules (horizontal, parallel, a length of 40 …) hold the shape. A dimension can be an expression: type =width in its box.</p>}
        {sketch.constraints.map((c, i) => {
          const spec = TARGETS[c.t]
          const rec = c as unknown as Record<string, string | undefined>
          const bad = sol.bad.includes(c.id)
          return (
            <div key={c.id} className={`flex flex-wrap items-start gap-1 rounded border px-1 py-1 ${bad ? 'border-destructive bg-destructive/5' : 'border-transparent'}`}>
              <select aria-label="Kind of constraint" className={sel} value={c.t} disabled={readOnly}
                onChange={e => { const r = changeKind(sketch, c, e.target.value as SkConstraint['t']); if (typeof r === 'string') setMsg(r); else apply({ ...sketch, constraints: sketch.constraints.map(x => x.id === c.id ? r : x) }) }}>
                {TYPES.map(t => <option key={t} value={t}>{CONSTRAINT_LABEL[t]}</option>)}
              </select>
              {(['p', 'q', 'e', 'f'] as const).map(f => {
                const kind = spec[f]
                if (!kind) return null
                const options = kind === 'point' ? pointIds : shapesFor(sketch, kind).map(e => e.id)
                return (
                  <select key={f} aria-label={`Target ${f}`} className={`${sel} w-16`} value={rec[f] ?? ''} disabled={readOnly}
                    onChange={e => apply({ ...sketch, constraints: sketch.constraints.map(x => x.id === c.id ? withTarget(x, f, e.target.value) : x) })}>
                    {options.map(id => <option key={id} value={id}>{id}</option>)}
                  </select>
                )
              })}
              {HAS_VALUE.has(c.t) && <div className="w-24"><Num path={`${base}.constraints.${i}.value`} value={(c as { value: number }).value} disabled={readOnly} /></div>}
              {!readOnly && <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove constraint ${c.id}`} onClick={() => applyRemoval(removeConstraint(sketch, c.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </div>
          )
        })}
        {!readOnly && (
          <div className="flex items-center gap-1 pt-1">
            <select aria-label="New constraint" className={`${sel} min-w-0 flex-1`} value={newKind} onChange={e => setNewKind(e.target.value as SkConstraint['t'])}>
              {TYPES.map(t => <option key={t} value={t}>{CONSTRAINT_LABEL[t]}</option>)}
            </select>
            <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => { const c = defaultConstraint(sketch, newKind); if (typeof c === 'string') setMsg(c); else apply({ ...sketch, constraints: [...sketch.constraints, c] }) }}>Add</Button>
          </div>
        )}
      </div>
      <FormField label="">
        <p className="text-xs text-muted-foreground">Red points are fixed; blue ones move to satisfy the constraints. Solving starts from the positions shown.</p>
      </FormField>
    </div>
  )
}
