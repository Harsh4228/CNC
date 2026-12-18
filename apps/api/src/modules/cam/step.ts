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

import { Ref, type Val, type Entity, parseEntities } from './stepParse'
import { type Xf, applyDir, applyXf, flatten, isIdentity, readStructure } from './stepAssembly'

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

/** One body of a file (a part of an assembly, or a solid of a file with several), as it sits in the file's own frame */
export interface Occurrence {
  id: string; name: string; /** Product names from the top assembly down */ path: string[]
  kind: 'SOLID' | 'SURFACE'; faces: number
  /** Size and corners of its box in the assembly frame, mm */
  size: V; min: V; max: V
  /** Placement in the assembly frame: 3 x 3 rotation (row by row), then the translation, mm */
  xf: number[]
}
export interface Assembly {
  occurrences: Occurrence[]
  /** Assemblies and parts as a tree: each with the placement of that occurrence in its parent */
  tree: { id: string; name: string; parent: string | null; xf: number[] | null }[]
  /** The occurrence that was cut / read as the part, and the ones used as fixture bodies */
  chosen: string; fixtures: string[]
}
/** Which body is the part, and which are fixtures, vice, clamps (obstacles); left out: the largest is the part */
export interface ReadOptions { occurrence?: string; fixtures?: string[] }

export interface Solid {
  faces: Face[]; solids: number; freeform: number; unitNote: string; /** Free-form faces that were read (they are in `faces`) */ nurbs?: number
  /** Set when the file holds more than one body */
  assembly?: Assembly
  /** The faces of the bodies marked as fixtures, in the same frame as `faces` */
  fixtureFaces?: Face[]
  /** The same faces body by body (name, id), to box and to check each fixture on its own */
  fixtureBodies?: { id: string; name: string; faces: Face[] }[]
}

/** A face moved by a rigid placement (the same face when the placement is none) */
export function transformFace(f: Face, x: Xf): Face {
  if (isIdentity(x)) return f
  const p = (v: V) => applyXf(x, v)
  const circle = (c: Circle): Circle => ({ ...c, c: p(c.c), n: applyDir(x, c.n) })
  return {
    ...f, o: p(f.o), d: applyDir(x, f.d), pts: f.pts.map(p), circles: f.circles.map(circle),
    bounds: f.bounds.map(loop => loop.map(u => ({ ...u, pts: u.pts.map(p), ...(u.circle && { circle: circle(u.circle) }) }))),
    ...(f.nurbs && { nurbs: { ...f.nurbs, poles: f.nurbs.poles.map(p) } }),
  }
}

export function readStepSolid(text: string, opts: ReadOptions = {}): Solid {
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

  const built = new Map<number, Face>()
  const freeIds = new Set<number>()
  let solids = 0, nurbsFaces = 0
  for (const [entId, e] of ents) {
    if (e.type === 'MANIFOLD_SOLID_BREP' || e.type === 'BREP_WITH_VOIDS') solids++
    if (e.type !== 'ADVANCED_FACE' && e.type !== 'FACE_SURFACE') continue
    const surf = get(e.args[2])
    let kind = surf && kinds[surf.type]
    const nurbs = surf && !kind ? surfaceOfEntity(surf) : null
    if (nurbs) { kind = 'NURBS'; nurbsFaces++ }
    if (!surf || !kind) { freeIds.add(entId); continue }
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
    built.set(entId, face)
  }

  // ---- Which faces belong to which body, and where each body sits
  const order = new Map([...built.keys(), ...freeIds].map((id, i) => [id, i]))
  const structure = readStructure(ents, factor)
  interface Occ { id: string; name: string; path: string[]; kind: 'SOLID' | 'SURFACE'; ids: number[]; xf: Xf; node: string }
  const occs: Occ[] = structure.bodies.filter(b => b.faceIds.length).map(b => ({
    id: b.id, name: b.name, path: b.path, kind: b.kind, xf: b.xf, node: b.node,
    ids: [...new Set(b.faceIds)].sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0)),
  }))
  const inBody = new Set(occs.flatMap(o => o.ids))
  const rest = [...order.keys()].filter(id => !inBody.has(id))
  if (rest.length && occs.length) occs.push({ id: '@loose', name: 'Loose faces', path: ['Loose faces'], kind: 'SURFACE', ids: rest, xf: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, node: '' })

  const facesOf = (o: Occ) => o.ids.flatMap(id => (built.has(id) ? [built.get(id)!] : []))
  const placed = (o: Occ) => facesOf(o).map(f => transformFace(f, o.xf))
  const countFree = (o: Occ) => o.ids.filter(id => freeIds.has(id)).length
  const countSolids = (o: Occ) => (o.kind === 'SOLID' ? 1 : 0)

  // A file with one body (or none: loose faces only) is read whole, as before
  if (occs.length <= 1) {
    const one = occs[0]
    const all = [...built.values()]
    return { faces: one ? all.map(f => transformFace(f, one.xf)) : all, solids, freeform: freeIds.size, unitNote: note, nurbs: nurbsFaces }
  }

  const boxOf = (o: Occ) => {
    const min: V = [Infinity, Infinity, Infinity], max: V = [-Infinity, -Infinity, -Infinity]
    const see = (q: V) => { const p = applyXf(o.xf, q); for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k] } }
    for (const f of facesOf(o)) {
      f.pts.forEach(see)
      for (const loop of f.bounds) for (const u of loop) u.pts.forEach(see)
      f.nurbs?.poles.forEach(see)
    }
    if (min[0] === Infinity) return { min: [0, 0, 0] as V, max: [0, 0, 0] as V }
    return { min, max }
  }
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  const list = occs.map((o): Occurrence => {
    const { min, max } = boxOf(o)
    return {
      id: o.id, name: o.name, path: o.path, kind: o.kind, faces: o.ids.length, min: min.map(r3) as V, max: max.map(r3) as V,
      size: [r3(max[0] - min[0]), r3(max[1] - min[1]), r3(max[2] - min[2])], xf: flatten(o.xf),
    }
  })
  const diag = (o: Occurrence) => Math.hypot(...o.size)
  // The part is the largest body unless one is chosen; solids come before loose surfaces
  const largest = [...list].sort((a, b) => Number(b.kind === 'SOLID') - Number(a.kind === 'SOLID') || diag(b) - diag(a) || b.faces - a.faces)[0]
  const chosen = opts.occurrence ?? largest.id
  const part = occs.find(o => o.id === chosen)
  if (!part) throw new Error('The part chosen from this assembly is not in the file any more. Choose the part again.')
  const fixtures = (opts.fixtures ?? []).filter(id => id !== chosen)
  for (const id of fixtures) if (!occs.some(o => o.id === id)) throw new Error('A fixture body chosen for this assembly is not in the file any more. Choose again.')
  const tree = structure.nodes.map(n => ({ id: n.id, name: n.name, parent: n.parent, xf: n.xf ? flatten(n.xf) : null }))
  const extra = ` · assembly of ${occs.length} bodies: "${part.name}" is the part${opts.occurrence ? '' : ' (the largest)'}${fixtures.length ? `, ${fixtures.length} fixture body(ies)` : ''}`
  return {
    faces: placed(part), solids: countSolids(part), freeform: countFree(part), unitNote: note + extra,
    nurbs: facesOf(part).filter(f => f.kind === 'NURBS').length,
    assembly: { occurrences: list, tree, chosen, fixtures },
    ...(fixtures.length && {
      fixtureFaces: occs.filter(o => fixtures.includes(o.id)).flatMap(placed),
      fixtureBodies: occs.filter(o => fixtures.includes(o.id)).map(o => ({ id: o.id, name: o.name, faces: placed(o) })),
    }),
  }
}
