// Parasolid text transmit files (.x_t, what NX and SolidWorks export) → the same solid the STEP reader makes, in mm.
// The layout of each node type follows Siemens' "Parasolid XT Format Reference"; a newer file says, the first time a
// type appears, which fields it added or dropped. A file that does not fit is refused: nothing is guessed.
import { type Circle, type EdgeUse, type Face, type Solid, type V, add, cross, dot, len, mul, sub, unit } from './step'

/**
 * One letter per field: d/n integer, u byte, p pointer, f double, v vector, c character, l logical.
 * `name:t*4` is four of them; `name:t*` is as many as the node says (variable-length nodes).
 */
const GEOMETRY = 'node_id:d attributes:p owner:p next:p previous:p geometric_owner:p sense:c '
const LAYOUTS: Record<number, string> = {
  10: 'highest_node_id:d attributes:p chains:p list:p surface:p curve:p point:p key:p res_size:f res_linear:f ref_instance:p next:p previous:p state:u owner:p type:u sub_instance:p',
  11: 'node_id:d attributes:p type:u part:p transform:p assembly:p next_in_part:p prev_in_part:p next_of_part:p prev_of_part:p',
  12: 'highest_node_id:d attributes:p chains:p surface:p curve:p point:p key:p res_size:f res_linear:f ref_instance:p next:p previous:p state:u owner:p body_type:u nom_geom_state:u shell:p boundary_surface:p boundary_curve:p boundary_point:p region:p edge:p vertex:p',
  13: 'node_id:d attributes:p body:p next:p face:p edge:p vertex:p region:p front_face:p',
  14: 'node_id:d attributes:p tolerance:f next:p previous:p loop:p shell:p surface:p sense:c next_on_surface:p previous_on_surface:p next_front:p previous_front:p front_shell:p',
  15: 'node_id:d attributes:p fin:p face:p next:p',
  16: 'node_id:d attributes:p tolerance:f fin:p previous:p next:p curve:p next_on_curve:p previous_on_curve:p owner:p',
  17: 'attributes:p loop:p forward:p backward:p vertex:p other:p edge:p curve:p next_at_vx:p sense:c',
  18: 'node_id:d attributes:p fin:p previous:p next:p point:p tolerance:f owner:p',
  19: 'node_id:d attributes:p body:p next:p previous:p shell:p type:c',
  29: 'node_id:d attributes:p owner:p next:p previous:p pvec:v',
  30: GEOMETRY + 'pvec:v direction:v',
  31: GEOMETRY + 'centre:v normal:v x_axis:v radius:f',
  32: GEOMETRY + 'centre:v normal:v x_axis:v radius:f minor_radius:f',
  38: GEOMETRY + 'surface:p*2 chart:p start:p end:p',
  40: 'base_parameter:f base_scale:f chart_count:d chordal_error:f angular_error:f parameter_error:f*2 points:v*',
  41: 'type:c points:v*',
  45: 'values:f*',
  50: GEOMETRY + 'pvec:v normal:v x_axis:v',
  51: GEOMETRY + 'pvec:v axis:v radius:f x_axis:v',
  52: GEOMETRY + 'pvec:v axis:v radius:f sin_half_angle:f cos_half_angle:f x_axis:v',
  53: GEOMETRY + 'centre:v radius:f axis:v x_axis:v',
  54: GEOMETRY + 'centre:v axis:v major_radius:f minor_radius:f x_axis:v',
  56: GEOMETRY + 'blend_type:c surface:p*3 spine:p range:f*2 thumb_weight:f*2 boundary:p*2 start:p end:p',
  59: GEOMETRY + 'boundary:n blend:p',
  60: GEOMETRY + 'check:c true_offset:l surface:p offset:f scale:f',
  67: GEOMETRY + 'section:p sweep:v scale:f',
  68: GEOMETRY + 'profile:p base:v axis:v start:v end:v start_param:f end_param:f x_axis:v scale:f',
  70: 'node_id:d owner:p next:p previous:p list_type_old:u list_length:d block_length:d size_of_entry:d list_block:p',
  74: 'n_entries:d next_block:p entries:p*',
  79: 'string:c*',
  80: 'next:p identifier:p type_id:d actions:u*8 field_names:p legal_owners:l*14 fields:u*',
  81: 'node_id:d definition:p owner:p next:p previous:p next_of_type:p previous_of_type:p fields:p*',
  82: 'values:d*',
  83: 'values:f*',
  84: 'values:c*',
  90: 'node_id:d attributes:p owner:p next:p previous:p type:u first_member:p',
  91: 'node_id:d owning_group:p owner:p next:p previous:p next_member:p previous_member:p',
  98: 'values:d*',
  100: 'node_id:d owner:p next:p previous:p rotation:f*9 translation:v scale:f flag:u perspective:v',
  101: 'assembly:p attributes:p body:p transform:p surface:p curve:p point:p alive:l attrib_def:p highest_id:d current_id:d',
  124: GEOMETRY + 'nurbs:p data:p',
  125: 'original_uint:f*2 original_vint:f*2 extended_uint:f*2 extended_vint:f*2 self_int:u limits:c*8 values:f*4 refs:p*4',
  126: 'u_periodic:l v_periodic:l u_degree:d v_degree:d n_u_vertices:d n_v_vertices:d u_knot_type:u v_knot_type:u n_u_knots:d n_v_knots:d rational:l u_closed:l v_closed:l surface_form:u vertex_dim:d bspline_vertices:p u_knot_mult:p v_knot_mult:p u_knots:p v_knots:p',
  127: 'mult:d*',
  128: 'knots:f*',
  133: GEOMETRY + 'basis_curve:p point_1:v point_2:v parm_1:f parm_2:f',
  134: GEOMETRY + 'nurbs:p data:p',
  135: 'self_int:u analytic_form:p',
  136: 'degree:d n_vertices:d vertex_dim:d n_knots:d knot_type:u periodic:l closed:l rational:l curve_form:u bspline_vertices:p knot_mult:p knots:p',
  137: GEOMETRY + 'surface:p b_curve:p original:p tolerance_to_original:f',
  141: 'owner:p next:p previous:p shared_geometry:p',
}
/** Types whose last field is as long as the node says */
const VARIABLE = new Set([40, 41, 45, 74, 79, 80, 81, 82, 83, 84, 98, 127, 128])

interface Field { name: string; type: string; count: number | '*' }
type Value = number | string | boolean | null | Value[]
export interface XtNode { type: number; index: number; f: Record<string, Value> }

const layout = (spec: string): Field[] => spec.split(' ').filter(Boolean).map((part) => {
  const [name, t] = part.split(':')
  const [type, count] = [t[0], t.slice(2)]
  return { name, type, count: count ? Number(count) : t.endsWith('*') ? '*' : 1 }
})

/** The nodes of a transmit file, by their index */
export function parseParasolid(text: string): Map<number, XtNode> {
  const end = text.indexOf('**END_OF_HEADER')
  if (!/\*\*PARASOLID/.test(text.slice(0, 600)) || end < 0) throw new Error('This is not a Parasolid text (.x_t) file')
  const s = text.slice(text.indexOf('\n', end) + 1).replace(/[\r\n]/g, '')
  let i = 0

  const fail = (what: string): never => { throw new Error(`This Parasolid file could not be read (${what} at ${i}). Export it as STEP instead.`) }
  const space = () => { while (s[i] === ' ') i++ }
  /** A number and the one space that ends it; "?" is an unset value */
  const number = (): number | null => {
    space()
    if (s[i] === '?') { i++; return null }
    const from = i
    while (i < s.length && s[i] !== ' ' && s[i] !== '?') i++
    const n = Number(s.slice(from, i))
    if (from === i || !Number.isFinite(n)) fail('a number was expected')
    if (s[i] === ' ') i++
    return n
  }
  const int = () => number() ?? fail('a whole number was expected')
  const chars = (n: number) => { const out = s.slice(i, i + n); i += n; return out }
  const value = (type: string): Value => {
    switch (type) {
      case 'c': case 'l': { const c = chars(1); return type === 'l' ? c === 'T' : c }
      case 'v': case 'h': {
        space()
        if (s[i] === '?') { i++; return null }
        return [number(), number(), number()]
      }
      case 'b': return Array.from({ length: 6 }, number)
      default: return number()
    }
  }

  // "T51 : TRANSMIT FILE ... 23 SCH_2500176_25001_13006" then two numbers
  const head = /^T(\d+) : /.exec(s.slice(0, 20)) ?? fail('no transmit header')
  i = head[0].length - 3 + Number(head[1])
  i = s.indexOf('SCH_', 0)
  const before = /(\d+) $/.exec(s.slice(0, i)) ?? fail('no schema name')
  chars(Number(before[1].slice(-2)))
  const first = int()
  if (int() !== 0 && first !== 0) fail('user fields are not supported')

  const layouts = new Map<number, Field[]>()
  const variable = new Set(VARIABLE)
  const nodes = new Map<number, XtNode>()

  /** The first time a type appears the file says how its fields differ from the base schema */
  const schema = (type: number): Field[] => {
    const known = layouts.get(type)
    if (known) return known
    const base = LAYOUTS[type] ? layout(LAYOUTS[type]) : undefined
    const edits = int()
    let fields = base
    if (edits !== 255) {
      const out: Field[] = []
      let b = 0
      for (;;) {
        space()
        const op = chars(1)
        if (op === 'Z') break
        if (op === 'C') out.push(base?.[b++] ?? fail(`node type ${type} has more fields than known`))
        else if (op === 'D') b++
        else if (op === 'I' || op === 'A') {
          const name = chars(int())
          const pointer = int()
          const count = int()
          const t = pointer ? 'p' : chars(int())
          out.push({ name, type: t, count: count > 1 ? count : 1 })
        } else fail(`unknown schema step "${op}" for node type ${type}`)
      }
      fields = out
    }
    if (!fields) return fail(`node type ${type} is not known`)
    layouts.set(type, fields)
    return fields
  }

  while (i < s.length) {
    const type = int()
    if (type === 1) return nodes
    const fields = schema(type)
    const length = variable.has(type) ? int() : 0
    if (length < 0 || length > 1_000_000) fail('a list is too long')
    const index = int()
    const f: Record<string, Value> = {}
    for (const field of fields) {
      const n = field.count === '*' ? length : field.count
      if (field.type === 'c' && field.count === '*') f[field.name] = chars(n)
      else f[field.name] = field.count === 1 ? value(field.type) : Array.from({ length: n }, () => value(field.type))
    }
    nodes.set(index, { type, index, f })
    if (nodes.size > 500_000) fail('the model is too large')
  }
  return fail('the file ends too early')
}

/* ── Nodes → solid ─────────────────────────────────────────────────────── */

const MM = 1000   // Parasolid works in metres
const TYPE = { body: 12, shell: 13, face: 14, loop: 15, fin: 17, vertex: 18, point: 29, line: 30, circle: 31, ellipse: 32, intersection: 38, plane: 50, cylinder: 51, cone: 52, sphere: 53, torus: 54, swept: 67, bSurface: 124, trimmed: 133, bCurve: 134, spCurve: 137 }

export function readParasolidSolid(text: string): Solid {
  const nodes = parseParasolid(text)
  const get = (p: Value | undefined) => (typeof p === 'number' && p ? nodes.get(p) : undefined)
  const num = (v: Value | undefined) => (typeof v === 'number' ? v : 0)
  const vec = (v: Value | undefined): V => (Array.isArray(v) ? [num(v[0]), num(v[1]), num(v[2])] : [0, 0, 0])
  const point = (v: Value | undefined) => mul(vec(v), MM)
  const sign = (n: XtNode | undefined) => (n?.f.sense === '-' ? -1 : 1)
  const vertexAt = (p: Value | undefined): V | undefined => {
    const at = get(get(p)?.f.point)
    return at && point(at.f.pvec)
  }

  /** Points along a B-curve, over its whole length */
  const spline = (nurbs: XtNode): V[] => {
    const degree = num(nurbs.f.degree), size = num(nurbs.f.vertex_dim), n = num(nurbs.f.n_vertices)
    const raw = get(nurbs.f.bspline_vertices)?.f.values
    const mults = get(nurbs.f.knot_mult)?.f.mult, knotList = get(nurbs.f.knots)?.f.knots
    if (!Array.isArray(raw) || !Array.isArray(mults) || !Array.isArray(knotList) || degree < 1 || n <= degree || (size !== 3 && size !== 4)) return []
    // Rational poles are kept multiplied by their weight, the weight last
    const poles = Array.from({ length: n }, (_, i) => Array.from({ length: size }, (_, k) => num(raw[i * size + k])))
    const knots = knotList.flatMap((k, i) => Array<number>(Math.min(num(mults[i]), 100)).fill(num(k)))
    if (knots.length < n + degree + 1) return []
    const from = knots[degree], to = knots[n]
    const steps = Math.min(200, Math.max(32, n * 4))
    return Array.from({ length: steps + 1 }, (_, s): V => {
      const t = from + (to - from) * s / steps
      let k = degree
      while (k < n - 1 && t >= knots[k + 1]) k++
      const d = Array.from({ length: degree + 1 }, (_, j) => [...poles[j + k - degree]])
      for (let r = 1; r <= degree; r++) {
        for (let j = degree; j >= r; j--) {
          const span = knots[j + 1 + k - r] - knots[j + k - degree]
          const w = span ? (t - knots[j + k - degree]) / span : 0
          d[j] = d[j].map((x, c) => d[j - 1][c] * (1 - w) + x * w)
        }
      }
      const [x, y, z, w = 1] = d[degree]
      return mul([x, y, z], MM / (w || 1))
    })
  }

  /** The part of a sampled curve from one end to the other, running the way the samples run (`way` 1) or back */
  const between = (pts: V[], from: V, to: V, way: number, closed: boolean): V[] => {
    const list = way > 0 ? pts : [...pts].reverse()
    const nearest = (p: V) => list.reduce((best, q, i) => (len(sub(q, p)) < len(sub(list[best], p)) ? i : best), 0)
    const a = nearest(from), b = nearest(to)
    const loop = len(sub(list[0], list[list.length - 1])) < 0.01
    let cut: V[]
    if (closed) cut = loop ? [...list.slice(a), ...list.slice(1, a)] : list
    else if (a < b) cut = list.slice(a + 1, b)
    else if (loop) cut = [...list.slice(a + 1), ...list.slice(1, b)]
    else cut = list.slice(b + 1, a).reverse()
    return [from, ...cut, to]
  }

  /** The points of one fin, from its first end to its second, and the circle when it is one */
  const finPoints = (fin: XtNode): { pts: V[]; circle?: Circle } | null => {
    const edge = get(fin.f.edge)
    const to = vertexAt(fin.f.vertex)
    const from = vertexAt(get(fin.f.backward)?.f.vertex)
    const closed = !from || !to || len(sub(from, to)) < 1e-6
    let curve = get(edge?.f.curve) ?? get(fin.f.curve)
    // Which way this fin runs along the curve
    let way = fin.f.sense === '-' ? -1 : 1
    for (let depth = 0; curve && depth < 4; depth++) {
      if (curve.type === TYPE.trimmed) { way *= sign(curve); curve = get(curve.f.basis_curve) }
      else if (curve.type === TYPE.spCurve && get(curve.f.original)) curve = get(curve.f.original)
      else break
    }
    if (curve) way *= sign(curve)
    const straight = from && to ? { pts: [from, to] } : null

    if (curve?.type === TYPE.circle || curve?.type === TYPE.ellipse) {
      const c = point(curve.f.centre)
      const n = mul(unit(vec(curve.f.normal)), way)
      const x = unit(vec(curve.f.x_axis)), y = cross(n, x)
      const a = num(curve.f.radius) * MM
      const b = curve.type === TYPE.ellipse ? num(curve.f.minor_radius) * MM : a
      const angleOf = (p: V) => Math.atan2(dot(sub(p, c), y) / b, dot(sub(p, c), x) / a)
      const start = from ? angleOf(from) : to ? angleOf(to) : 0
      let turn = closed ? 2 * Math.PI : angleOf(to!) - start
      while (turn <= 1e-9) turn += 2 * Math.PI
      const steps = Math.max(2, Math.ceil(turn / (Math.PI / 36)))
      const pts = Array.from({ length: steps + 1 }, (_, i): V => {
        const t = start + turn * i / steps
        return add(c, add(mul(x, a * Math.cos(t)), mul(y, b * Math.sin(t))))
      })
      if (from) pts[0] = from
      if (!closed) pts[steps] = to!
      return { pts, ...(curve.type === TYPE.circle && { circle: { c, n: unit(vec(curve.f.normal)), r: a, sweep: turn } }) }
    }
    if (curve?.type === TYPE.bCurve) {
      const nurbs = get(curve.f.nurbs)
      const pts = nurbs ? spline(nurbs) : []
      if (pts.length > 1) return { pts: between(pts, from ?? pts[0], to ?? from ?? pts[pts.length - 1], way, closed) }
    }
    if (curve?.type === TYPE.intersection) {
      const chart = get(curve.f.chart)?.f.points
      const pts = Array.isArray(chart) ? chart.map(point) : []
      if (pts.length > 1) return { pts: between(pts, from ?? pts[0], to ?? from ?? pts[pts.length - 1], way, closed) }
    }
    return straight
  }

  const loopsOf = (face: XtNode): { uses: EdgeUse[][]; lone: V[] } => {
    const uses: EdgeUse[][] = [], lone: V[] = []
    for (let loop = get(face.f.loop), guard = 0; loop && guard < 500; loop = get(loop.f.next), guard++) {
      const list: EdgeUse[] = []
      let fin = get(loop.f.fin)
      for (let n = 0; fin && n < 5000; n++) {
        if (!get(fin.f.edge)) {
          const p = vertexAt(fin.f.vertex)
          if (p) lone.push(p)
        } else {
          const got = finPoints(fin)
          if (got) list.push({ id: fin.f.edge as number, ...got })
        }
        fin = get(fin.f.forward)
        if (fin?.index === loop.f.fin) break
      }
      if (list.length) uses.push(list)
    }
    return { uses, lone }
  }

  /** The plane, cylinder … a face lies on; null for free-form */
  const surfaceOf = (s: XtNode): { kind: Face['kind']; o: V; d: V; R: number; r2: number } | null => {
    const f = s.f
    if (s.type === TYPE.plane) return { kind: 'PLANE', o: point(f.pvec), d: unit(vec(f.normal)), R: 0, r2: 0 }
    if (s.type === TYPE.cylinder) return { kind: 'CYL', o: point(f.pvec), d: unit(vec(f.axis)), R: num(f.radius) * MM, r2: 0 }
    if (s.type === TYPE.cone) return { kind: 'CONE', o: point(f.pvec), d: unit(vec(f.axis)), R: num(f.radius) * MM, r2: 0 }
    if (s.type === TYPE.sphere) return { kind: 'SPHERE', o: point(f.centre), d: unit(vec(f.axis)), R: num(f.radius) * MM, r2: 0 }
    if (s.type === TYPE.torus) return { kind: 'TORUS', o: point(f.centre), d: unit(vec(f.axis)), R: num(f.major_radius) * MM, r2: num(f.minor_radius) * MM }
    if (s.type === TYPE.swept) {
      // A line or a circle pushed along a direction is a plane or a cylinder
      const section = get(f.section), sweep = unit(vec(f.sweep))
      if (section?.type === TYPE.line) {
        const normal = cross(unit(vec(section.f.direction)), sweep)
        return len(normal) > 1e-6 ? { kind: 'PLANE', o: point(section.f.pvec), d: unit(normal), R: 0, r2: 0 } : null
      }
      if (section?.type === TYPE.circle && Math.abs(dot(unit(vec(section.f.normal)), sweep)) > 0.999999) {
        return { kind: 'CYL', o: point(section.f.centre), d: unit(vec(section.f.normal)), R: num(section.f.radius) * MM, r2: 0 }
      }
    }
    return null
  }

  // A file may hold the casting beside the finished part: the body with the most faces is taken
  const byBody = new Map<number, XtNode[]>()
  for (const n of nodes.values()) {
    if (n.type !== TYPE.face) continue
    const body = num(get(n.f.shell)?.f.body)
    byBody.set(body, [...(byBody.get(body) ?? []), n])
  }
  const bodies = [...byBody.values()].sort((a, b) => b.length - a.length)

  const faces: Face[] = []
  let freeform = 0
  for (const n of bodies[0] ?? []) {
    const s = get(n.f.surface)
    const surf = s && surfaceOf(s)
    if (!s || !surf) { freeform++; continue }
    const { uses, lone } = loopsOf(n)
    const face: Face = {
      ...surf, semi: 0, same: (n.f.sense !== '-') === (s.f.sense !== '-'),
      pts: [...lone, ...uses.flat().flatMap(u => [u.pts[0], u.pts[u.pts.length - 1]])],
      circles: uses.flat().flatMap(u => u.circle ?? []), loops: uses.length + lone.length, bounds: uses,
    }
    if (face.kind === 'CONE') {
      face.semi = Math.atan2(Math.abs(num(s.f.sin_half_angle)), Math.abs(num(s.f.cos_half_angle)))
      // Our cones widen along their axis: look at the face's own edges to see which way this one does
      const at = uses.flat().flatMap(u => u.pts).map((p) => { const t = dot(sub(p, face.o), face.d); return { t, r: len(sub(sub(p, face.o), mul(face.d, t))) } })
      const lo = at.reduce((a, b) => (b.t < a.t ? b : a), at[0]), hi = at.reduce((a, b) => (b.t > a.t ? b : a), at[0])
      const narrows = at.length && hi.t - lo.t > 1e-6 ? hi.r < lo.r : num(s.f.sin_half_angle) < 0
      if (narrows) face.d = mul(face.d, -1)
    }
    faces.push(face)
  }
  const extra = bodies.length > 1 ? ` · ${bodies.length} bodies in the file: the largest is used` : ''
  return { faces, solids: Math.min(1, bodies.length), freeform, unitNote: `Parasolid model, in mm${extra}` }
}
