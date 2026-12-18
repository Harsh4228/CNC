// STEP (ISO 10303-21) → the solid's faces with their exact surfaces and boundary points, in mm.
// Only what CAM needs: plane, cylinder, cone, torus and sphere, and free-form B-spline / NURBS surfaces (surface.nurbs.ts).
// Other free-form faces (surfaces of revolution or extrusion, offset and swept surfaces) are counted, not read.
import { stepUnitToMm } from '@/services/model3d'
import { type NurbsCurve, type NurbsSurface, expandKnots, evalCurve, curveDomain, standardKnots } from './surface.nurbs'

export type V = [number, number, number]
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: V) => Math.sqrt(dot(a, a))
export const unit = (a: V): V => { const l = len(a); return l ? mul(a, 1 / l) : [0, 0, 1] }

class Ref { constructor(readonly id: number) {} }
type Val = number | string | boolean | null | Ref | Val[]
/** `parts` is set for a complex instance, like a rational B-spline: each of its parts with its own arguments */
interface Entity { type: string; args: Val[]; parts?: Record<string, Val[]> }

function parseEntities(text: string): Map<number, Entity> {
  const out = new Map<number, Entity>()
  let i = text.indexOf('DATA;')
  if (i < 0) return out
  i += 5
  const n = text.length
  const wordRe = /[A-Za-z0-9_]*/y
  const numRe = /[-+]?\d+(\.\d*)?([Ee][-+]?\d+)?/y
  const space = () => {
    for (;;) {
      while (i < n && text.charCodeAt(i) <= 32) i++
      if (!text.startsWith('/*', i)) return
      const e = text.indexOf('*/', i + 2)
      i = e < 0 ? n : e + 2
    }
  }
  const word = () => { wordRe.lastIndex = i; const w = wordRe.exec(text)![0]; i += w.length; return w }
  const quoted = () => {
    let s = ''
    i++
    while (i < n) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { s += "'"; i += 2; continue }
        i++
        break
      }
      s += text[i++]
    }
    return s
  }
  const list = (depth: number): Val[] => {
    i++
    const items: Val[] = []
    while (i < n) {
      space()
      if (text[i] === ')') { i++; break }
      if (text[i] === ',') { i++; continue }
      items.push(value(depth + 1))
    }
    return items
  }
  const value = (depth: number): Val => {
    if (depth > 30) throw new Error('STEP file is nested too deeply')
    const c = text[i]
    if (c === "'") return quoted()
    if (c === '(') return list(depth)
    if (c === '#') { i++; return new Ref(Number(word())) }
    if (c === '$' || c === '*') { i++; return null }
    if (c === '.' || c === '"') {
      const e = text.indexOf(c, i + 1)
      const w = text.slice(i + 1, e < 0 ? n : e)
      i = e < 0 ? n : e + 1
      return w === 'T' ? true : w === 'F' ? false : w
    }
    numRe.lastIndex = i
    const m = numRe.exec(text)
    if (m) { i += m[0].length; return Number(m[0]) }
    const w = word()
    space()
    if (text[i] === '(') { const inner = list(depth); return inner.length === 1 ? inner[0] : inner }
    if (!w) i++
    return w
  }
  while (i < n) {
    space()
    if (text.startsWith('ENDSEC', i)) break
    if (text[i] !== '#') { i++; continue }
    i++
    const id = Number(word())
    space()
    if (text[i] !== '=') continue
    i++
    space()
    if (text[i] === '(') {
      // A complex instance: units and contexts (not part of the shape), and rational B-splines (kept, part by part)
      i++
      const parts: Record<string, Val[]> = {}
      while (i < n) {
        space()
        if (text[i] === ')') { i++; break }
        const w = word()
        if (!w) { i++; continue }
        space()
        if (text[i] === '(') parts[w] = list(0)
      }
      if (parts.B_SPLINE_SURFACE || parts.B_SPLINE_CURVE) out.set(id, { type: 'COMPLEX', args: [], parts })
    }
    else {
      const type = word()
      space()
      if (text[i] === '(') out.set(id, { type, args: list(0) })
    }
    space()
    if (text[i] === ';') i++
  }
  return out
}

export interface Circle { c: V; n: V; r: number; sweep: number }
/** One edge as a loop walks it: from → to, with points along its curve. `id` is shared by the two faces that meet there. */
export interface EdgeUse { id: number; pts: V[]; circle?: Circle }
export interface Face {
  kind: 'PLANE' | 'CYL' | 'CONE' | 'TORUS' | 'SPHERE' | 'NURBS'
  /** Surface origin and axis */
  o: V; d: V
  /** Cylinder / cone / sphere radius, torus major radius */
  R: number
  /** Torus tube radius */
  r2: number
  /** Cone half angle, radians */
  semi: number
  /** true: the face looks the same way as the surface (a cylinder's face then looks outward = a turned diameter) */
  same: boolean
  pts: V[]
  circles: Circle[]
  /** Number of boundary loops */
  loops: number
  /** The loops themselves, edge by edge in order */
  bounds: EdgeUse[][]
  /** The free-form surface of a 'NURBS' face (its o, d, R, r2 and semi mean nothing) */
  nurbs?: NurbsSurface
}

export interface Solid { faces: Face[]; solids: number; freeform: number; unitNote: string; /** Free-form faces that were read (they are in `faces`) */ nurbs?: number }

export function readStepSolid(text: string): Solid {
  if (!/ISO-10303-21/.test(text.slice(0, 2000))) throw new Error('This is not a STEP file')
  const { factor, note } = stepUnitToMm(text)
  const degrees = /CONVERSION_BASED_UNIT\s*\(\s*'DEGREE'/i.test(text)
  const ents = parseEntities(text)
  const get = (v: Val | undefined): Entity | undefined => (v instanceof Ref ? ents.get(v.id) : undefined)
  const num = (v: Val | undefined) => (typeof v === 'number' ? v : 0)

  const triple = (v: Val | undefined): V => {
    const list = get(v)?.args[1]
    const a = Array.isArray(list) ? list : []
    return [num(a[0]), num(a[1]), num(a[2])]
  }
  const point = (v: Val | undefined) => mul(triple(v), factor)
  const placement = (v: Val | undefined) => {
    const p = get(v)
    return { o: point(p?.args[1]), d: p?.args[2] ? unit(triple(p.args[2])) : [0, 0, 1] as V, x: p?.args[3] ? unit(triple(p.args[3])) : [1, 0, 0] as V }
  }
  const edges = new Map<number, { pts: V[]; circle?: Circle }>()

  /** An edge from its first to its second vertex: its points, and the circle when it is one */
  const readEdge = (id: number, edge: Entity) => {
    const known = edges.get(id)
    if (known) return known
    const [, v1, v2, curveRef, curveSame] = edge.args
    const p1 = point(get(v1)?.args[1]), p2 = point(get(v2)?.args[1])
    let curve = get(curveRef)
    if (curve?.type === 'SURFACE_CURVE' || curve?.type === 'SEAM_CURVE') curve = get(curve.args[1])
    const closed = (v1 instanceof Ref && v2 instanceof Ref && v1.id === v2.id) || len(sub(p1, p2)) < 1e-6
    let out: { pts: V[]; circle?: Circle } = { pts: [p1, p2] }
    if (curve?.type === 'CIRCLE' || curve?.type === 'ELLIPSE') {
      const at = placement(curve.args[1])
      const along = curveSame !== false
      const a = num(curve.args[2]) * factor, b = curve.type === 'ELLIPSE' ? num(curve.args[3]) * factor : a
      // Angles in the curve's own frame; counter-clockwise about its axis when the edge runs the curve's way
      const xAxis = unit(sub(at.x, mul(at.d, dot(at.x, at.d)))), yAxis = cross(at.d, xAxis)
      const angleOf = (p: V) => Math.atan2(dot(sub(p, at.o), yAxis) / b, dot(sub(p, at.o), xAxis) / a)
      const start = angleOf(p1)
      let turn = closed ? 2 * Math.PI : angleOf(p2) - start
      if (!closed) {
        if (along) while (turn <= 1e-9) turn += 2 * Math.PI
        else while (turn >= -1e-9) turn -= 2 * Math.PI
      } else if (!along) turn = -turn
      const steps = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 36)))
      const pts = Array.from({ length: steps + 1 }, (_, i): V => {
        const t = start + turn * i / steps
        return add(at.o, add(mul(xAxis, a * Math.cos(t)), mul(yAxis, b * Math.sin(t))))
      })
      pts[0] = p1
      pts[steps] = closed ? p1 : p2
      out = { pts, ...(curve.type === 'CIRCLE' && { circle: { c: at.o, n: at.d, r: a, sweep: Math.abs(turn) } }) }
    } else if (curve && curveOf(curve)) {
      const pts = spline(curve)
      if (pts.length > 1) {
        if (len(sub(pts[0], p1)) > len(sub(pts[0], p2))) pts.reverse()
        out = { pts: [p1, ...pts.slice(1, -1), p2] }
      }
    }
    edges.set(id, out)
    return out
  }

  /** The B-spline curve of an entity (plain, Bezier / uniform forms, or the rational complex instance), poles in mm */
  const curveOf = (e: Entity): NurbsCurve | null => {
    let deg: number, polesV: Val | undefined, mults: Val | undefined, knotsV: Val | undefined, weights: Val | undefined, form: string
    if (e.type === 'COMPLEX' && e.parts?.B_SPLINE_CURVE) {
      const b = e.parts.B_SPLINE_CURVE, k = e.parts.B_SPLINE_CURVE_WITH_KNOTS
      deg = num(b[0]); polesV = b[1]; mults = k?.[0]; knotsV = k?.[1]; weights = e.parts.RATIONAL_B_SPLINE_CURVE?.[0]
      form = k ? 'KNOTS' : e.parts.BEZIER_CURVE ? 'BEZIER' : e.parts.UNIFORM_CURVE ? 'UNIFORM' : 'QUASI'
    } else if (e.type === 'B_SPLINE_CURVE_WITH_KNOTS') {
      deg = num(e.args[1]); polesV = e.args[2]; mults = e.args[6]; knotsV = e.args[7]; form = 'KNOTS'
    } else if (e.type === 'BEZIER_CURVE' || e.type === 'UNIFORM_CURVE' || e.type === 'QUASI_UNIFORM_CURVE') {
      deg = num(e.args[1]); polesV = e.args[2]; form = e.type === 'BEZIER_CURVE' ? 'BEZIER' : e.type === 'UNIFORM_CURVE' ? 'UNIFORM' : 'QUASI'
    } else return null
    const poles = (Array.isArray(polesV) ? polesV : []).map(point)
    let knots: number[]
    if (form === 'KNOTS') {
      const m = Array.isArray(mults) ? mults.map(num) : []
      knots = expandKnots((Array.isArray(knotsV) ? knotsV : []).map(num), m)
    } else knots = standardKnots(poles.length, deg, form !== 'UNIFORM')
    const w = Array.isArray(weights) ? weights.map(num) : undefined
    if (deg < 1 || poles.length <= deg || knots.length !== poles.length + deg + 1 || (w && w.length !== poles.length)) return null
    return { deg, poles, knots, ...(w && { w }) }
  }

  /** Points along a B-spline (rational or not) */
  const spline = (curve: Entity): V[] => {
    const c = curveOf(curve)
    if (!c) return []
    const [from, to] = curveDomain(c)
    return Array.from({ length: 33 }, (_, i): V => evalCurve(c, from + (to - from) * i / 32))
  }

  /** A B-spline surface from its entity (plain, Bezier / uniform forms, or the rational complex instance), poles in mm */
  const surfaceOfEntity = (e: Entity): NurbsSurface | null => {
    let degU: number, degV: number, grid: Val | undefined, mu: Val | undefined, mv: Val | undefined, ku: Val | undefined, kv: Val | undefined, wGrid: Val | undefined, form: string
    if (e.type === 'COMPLEX' && e.parts?.B_SPLINE_SURFACE) {
      const b = e.parts.B_SPLINE_SURFACE, k = e.parts.B_SPLINE_SURFACE_WITH_KNOTS
      degU = num(b[0]); degV = num(b[1]); grid = b[2]; mu = k?.[0]; mv = k?.[1]; ku = k?.[2]; kv = k?.[3]; wGrid = e.parts.RATIONAL_B_SPLINE_SURFACE?.[0]
      form = k ? 'KNOTS' : e.parts.UNIFORM_SURFACE ? 'UNIFORM' : 'QUASI'
    } else if (e.type === 'B_SPLINE_SURFACE_WITH_KNOTS') {
      degU = num(e.args[1]); degV = num(e.args[2]); grid = e.args[3]; mu = e.args[8]; mv = e.args[9]; ku = e.args[10]; kv = e.args[11]; form = 'KNOTS'
    } else if (e.type === 'BEZIER_SURFACE' || e.type === 'UNIFORM_SURFACE' || e.type === 'QUASI_UNIFORM_SURFACE') {
      degU = num(e.args[1]); degV = num(e.args[2]); grid = e.args[3]; form = e.type === 'UNIFORM_SURFACE' ? 'UNIFORM' : 'QUASI'
    } else return null
    const rows = Array.isArray(grid) ? grid.filter(Array.isArray) as Val[][] : []
    const nu = rows.length, nv = rows[0]?.length ?? 0
    if (!nu || !nv || rows.some(r => r.length !== nv)) return null
    const poles = rows.flatMap(r => r.map(point))
    const w = Array.isArray(wGrid) ? (wGrid as Val[]).flatMap(r => (Array.isArray(r) ? r.map(num) : [])) : undefined
    const list = (v: Val | undefined) => (Array.isArray(v) ? v.map(num) : [])
    const knotsU = form === 'KNOTS' ? expandKnots(list(ku), list(mu)) : standardKnots(nu, degU, form !== 'UNIFORM')
    const knotsV = form === 'KNOTS' ? expandKnots(list(kv), list(mv)) : standardKnots(nv, degV, form !== 'UNIFORM')
    return { degU, degV, nu, nv, poles, ku: knotsU, kv: knotsV, ...(w && { w }) }
  }

  const kinds: Record<string, Face['kind']> = {
    PLANE: 'PLANE', CYLINDRICAL_SURFACE: 'CYL', CONICAL_SURFACE: 'CONE',
    TOROIDAL_SURFACE: 'TORUS', DEGENERATE_TOROIDAL_SURFACE: 'TORUS', SPHERICAL_SURFACE: 'SPHERE',
  }

  const faces: Face[] = []
  let freeform = 0, solids = 0, nurbsFaces = 0
  for (const e of ents.values()) {
    if (e.type === 'MANIFOLD_SOLID_BREP' || e.type === 'BREP_WITH_VOIDS') solids++
    if (e.type !== 'ADVANCED_FACE' && e.type !== 'FACE_SURFACE') continue
    const surf = get(e.args[2])
    let kind = surf && kinds[surf.type]
    const nurbs = surf && !kind ? surfaceOfEntity(surf) : null
    if (nurbs) { kind = 'NURBS'; nurbsFaces++ }
    if (!surf || !kind) { freeform++; continue }
    const { o, d } = nurbs ? { o: [0, 0, 0] as V, d: [0, 0, 1] as V } : placement(surf.args[1])
    const face: Face = {
      kind, o, d, same: e.args[3] !== false, pts: [], circles: [], loops: 0, bounds: [],
      R: kind === 'PLANE' || nurbs ? 0 : num(surf.args[2]) * factor,
      r2: kind === 'TORUS' ? num(surf.args[3]) * factor : 0,
      semi: kind === 'CONE' ? num(surf.args[3]) * (degrees ? Math.PI / 180 : 1) : 0,
      ...(nurbs && { nurbs }),
    }
    for (const boundRef of Array.isArray(e.args[1]) ? e.args[1] : []) {
      const bound = get(boundRef)
      const loop = get(bound?.args[1])
      if (!loop) continue
      face.loops++
      if (loop.type === 'VERTEX_LOOP') { face.pts.push(point(get(loop.args[1])?.args[1])); continue }
      const uses: EdgeUse[] = []
      for (const orientedRef of Array.isArray(loop.args[1]) ? loop.args[1] : []) {
        const oriented = get(orientedRef)
        const edgeRef = oriented?.args[3]
        const edge = get(edgeRef)
        if (!(edgeRef instanceof Ref) || edge?.type !== 'EDGE_CURVE') continue
        const { pts, circle } = readEdge(edgeRef.id, edge)
        face.pts.push(pts[0], pts[pts.length - 1])
        if (circle) face.circles.push(circle)
        uses.push({ id: edgeRef.id, pts: oriented!.args[4] === false ? [...pts].reverse() : pts, circle })
      }
      // A bound marked .F. runs its loop the other way round
      if (bound!.args[2] === false) { uses.reverse(); for (const u of uses) u.pts = [...u.pts].reverse() }
      if (uses.length) face.bounds.push(uses)
    }
    faces.push(face)
  }
  return { faces, solids, freeform, unitNote: note, nurbs: nurbsFaces }
}
