// STEP (ISO 10303-21) → the solid's faces with their exact surfaces and boundary points, in mm.
// Only what CAM needs: plane, cylinder, cone, torus and sphere. Free-form faces are counted, not read.
import { stepUnitToMm } from '@/services/model3d'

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
interface Entity { type: string; args: Val[] }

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
    if (text[i] === '(') list(0)   // a complex instance (units, contexts): not part of the shape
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
export interface Face {
  kind: 'PLANE' | 'CYL' | 'CONE' | 'TORUS' | 'SPHERE'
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
}

export interface Solid { faces: Face[]; solids: number; freeform: number; unitNote: string }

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
    return { o: point(p?.args[1]), d: p?.args[2] ? unit(triple(p.args[2])) : [0, 0, 1] as V }
  }

  const kinds: Record<string, Face['kind']> = {
    PLANE: 'PLANE', CYLINDRICAL_SURFACE: 'CYL', CONICAL_SURFACE: 'CONE',
    TOROIDAL_SURFACE: 'TORUS', DEGENERATE_TOROIDAL_SURFACE: 'TORUS', SPHERICAL_SURFACE: 'SPHERE',
  }

  const faces: Face[] = []
  let freeform = 0, solids = 0
  for (const e of ents.values()) {
    if (e.type === 'MANIFOLD_SOLID_BREP' || e.type === 'BREP_WITH_VOIDS') solids++
    if (e.type !== 'ADVANCED_FACE' && e.type !== 'FACE_SURFACE') continue
    const surf = get(e.args[2])
    const kind = surf && kinds[surf.type]
    if (!surf || !kind) { freeform++; continue }
    const { o, d } = placement(surf.args[1])
    const face: Face = {
      kind, o, d, same: e.args[3] !== false, pts: [], circles: [], loops: 0,
      R: kind === 'PLANE' ? 0 : num(surf.args[2]) * factor,
      r2: kind === 'TORUS' ? num(surf.args[3]) * factor : 0,
      semi: kind === 'CONE' ? num(surf.args[3]) * (degrees ? Math.PI / 180 : 1) : 0,
    }
    for (const boundRef of Array.isArray(e.args[1]) ? e.args[1] : []) {
      const loop = get(get(boundRef)?.args[1])
      if (!loop) continue
      face.loops++
      if (loop.type === 'VERTEX_LOOP') { face.pts.push(point(get(loop.args[1])?.args[1])); continue }
      for (const orientedRef of Array.isArray(loop.args[1]) ? loop.args[1] : []) {
        const edge = get(get(orientedRef)?.args[3])
        if (!edge || edge.type !== 'EDGE_CURVE') continue
        const [, v1, v2, curveRef, curveSame] = edge.args
        const p1 = point(get(v1)?.args[1]), p2 = point(get(v2)?.args[1])
        face.pts.push(p1, p2)
        let curve = get(curveRef)
        if (curve?.type === 'SURFACE_CURVE' || curve?.type === 'SEAM_CURVE') curve = get(curve.args[1])
        if (curve?.type !== 'CIRCLE') continue
        const at = placement(curve.args[1])
        let sweep = 2 * Math.PI
        const closed = (v1 instanceof Ref && v2 instanceof Ref && v1.id === v2.id) || len(sub(p1, p2)) < 1e-6
        if (!closed) {
          const [from, to] = curveSame === false ? [p2, p1] : [p1, p2]
          const a = sub(from, at.o), b = sub(to, at.o)
          sweep = Math.atan2(dot(at.d, cross(a, b)), dot(a, b))
          if (sweep <= 0) sweep += 2 * Math.PI
        }
        face.circles.push({ c: at.o, n: at.d, r: num(curve.args[2]) * factor, sweep })
      }
    }
    faces.push(face)
  }
  return { faces, solids, freeform, unitNote: note }
}
