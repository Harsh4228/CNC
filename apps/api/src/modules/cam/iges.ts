// IGES (.igs / .iges, ASCII "fixed 80 column" records, sections S G D P T) → the same solid the STEP reader makes, in mm.
//
// What is read (surfaces, as CAD programs write a part):
//   144 trimmed parametric surface, on a plane (190, or 108 bounded plane), a right circular cylinder (192), cone (194),
//   sphere (196), torus (198) or a rational B-spline surface (128); a bare 128 patch is read with its four edges as outline.
//   The outline is the 3D curve of each boundary (142 curve on a surface, or the curve itself): lines (110), circular arcs
//   (100), rational B-spline curves (126) and composite curves (102) of those.
//   Transformation matrices (124) of every entity, and the file's units (inch, mm, cm, m, ft ...).
// What is refused, in plain words, and counted: solids as B-rep (186 / 514 / 510), assemblies (308 / 408 / 412), surfaces of
//   revolution, tabulated cylinders, ruled, offset, bounded (143) and spline (114) surfaces, conic arcs, boundaries that exist
//   only in the surface's (u, v) space, and boundaries that do not close. A file with nothing readable is refused whole.
// IGES says nothing about which side of a face is outside. It is worked out here from the closed shell the faces make
// (a point just off each face is inside the metal or not), and the note says so.
import { type Circle, type EdgeUse, type Face, type Solid, type V, add, cross, dot, len, mul, sub, unit } from './step'
import { type Xf, IDENTITY, applyDir, applyXf, compose } from './stepAssembly'
import { type NurbsCurve, type NurbsSurface, checkSurface, curveDomain, evalCurve, evalSurface, surfaceDomain } from './surface.nurbs'
import { meshFaceWhy } from './mesh'

class Refuse extends Error {}

/** Units flag of the global section → mm */
const UNIT_MM: Record<number, number> = { 1: 25.4, 2: 1, 4: 304.8, 5: 1609344, 6: 1000, 7: 1e6, 8: 0.0254, 9: 0.001, 10: 10, 11: 0.0000254 }
const UNIT_NAMES: [RegExp, number][] = [[/^IN/i, 25.4], [/^MM|MILLIMET/i, 1], [/^FT|FEET|FOOT/i, 304.8], [/^MET|^M$/i, 1000], [/^CM|CENTI/i, 10], [/^MIL$/i, 0.0254], [/^MICRON|^UM$/i, 0.001]]

const num = (s: string | undefined) => {
  const n = Number.parseFloat((s ?? '').trim().replace(/[dD]/, 'E'))
  return Number.isFinite(n) ? n : 0
}
const ptr = (s: string | undefined) => Math.abs(Math.trunc(num(s)))

/** The fields of a free-format record: Hollerith strings (4HABCD) may hold the delimiters; the record delimiter ends it */
function fields(text: string, pd: string, rd: string): string[] {
  const out: string[] = []
  let i = 0
  for (;;) {
    const m = /^\s*(\d+)H/.exec(text.slice(i, i + 12))
    let value: string
    if (m) {
      const n = Number(m[1]), at = i + m[0].length
      value = text.slice(at, at + n)
      i = at + n
      while (i < text.length && text[i] !== pd && text[i] !== rd) i++
    } else {
      const start = i
      while (i < text.length && text[i] !== pd && text[i] !== rd) i++
      value = text.slice(start, i).trim()
    }
    out.push(value)
    if (i >= text.length || text[i] === rd) return out
    i++
  }
}

interface De { seq: number; type: number; pd: number; xf: number; form: number; lines: number }

export function readIgesSolid(text: string): Solid {
  const rows = text.split(/\r?\n/).map(l => l.padEnd(80)).filter(l => l.trim())
  const sec = (c: string) => rows.filter(l => l[72] === c)
  const gLines = sec('G'), dLines = sec('D'), pLines = sec('P')
  if (!sec('S').length || !gLines.length || !dLines.length || !pLines.length) throw new Error('This is not an IGES file (an ASCII IGES file has the sections S, G, D and P).')

  // ---- Global section: delimiters and units
  let g = gLines.map(l => l.slice(0, 72)).join('').trimEnd()
  let pd = ',', rd = ';'
  if (g[0] !== ',') { const m = /^(\d+)H(.)/.exec(g); if (!m) throw new Error('The IGES global section is not readable'); pd = m[2]; g = g.slice(m[0].length) }
  g = g.slice(1) // the delimiter after the first field
  if (g[0] === pd) g = g.slice(1)
  else { const m = /^(\d+)H(.)/.exec(g); if (m) { rd = m[2]; g = g.slice(m[0].length + 1) } }
  const gf = fields(g, pd, rd) // field 3 first: the unit flag (field 14) is at 11, the unit name (15) at 12
  const flag = Math.trunc(num(gf[11]))
  let factor = UNIT_MM[flag]
  if (flag === 3) factor = UNIT_NAMES.find(([re]) => re.test((gf[12] ?? '').trim()))?.[1] as number
  if (!factor) throw new Error(`The IGES file's units (flag ${flag}${gf[12] ? `, "${gf[12].trim()}"` : ''}) are not known, so no size can be trusted.`)
  const unitNote = `IGES in ${flag === 3 ? gf[12].trim() : flag === 2 ? 'mm' : flag === 1 ? 'inch' : `unit flag ${flag}`}${factor === 1 ? '' : ` (×${factor} to mm)`}`

  // ---- Directory and parameter data
  const des = new Map<number, De>()
  for (let i = 0; i + 1 < dLines.length; i += 2) {
    const a = dLines[i], b = dLines[i + 1]
    const seq = Number(a.slice(73, 80)) || i + 1
    des.set(seq, { seq, type: Math.trunc(num(a.slice(0, 8))), pd: ptr(a.slice(8, 16)), xf: ptr(a.slice(48, 56)), form: Math.trunc(num(b.slice(32, 40))), lines: Math.max(1, Math.trunc(num(b.slice(24, 32)))) })
  }
  const cache = new Map<number, string[]>()
  const params = (de: De): string[] => {
    const known = cache.get(de.seq)
    if (known) return known
    const data = pLines.slice(de.pd - 1, de.pd - 1 + de.lines).map(l => l.slice(0, 64)).join('')
    const f = fields(data, pd, rd).slice(1) // the first is the entity type
    cache.set(de.seq, f)
    return f
  }
  const entity = (p: string | number | undefined, ...types: number[]): De => {
    const de = des.get(typeof p === 'number' ? p : ptr(p))
    if (!de) throw new Refuse('it points to an entity that is not in the file')
    if (types.length && !types.includes(de.type)) throw new Refuse(`it points to entity ${de.type} where ${types.join(' or ')} is expected`)
    return de
  }

  const xfOf = (de: De, depth = 0): Xf => {
    if (!de.xf || depth > 6) return IDENTITY
    const t = des.get(de.xf)
    if (!t || t.type !== 124) return IDENTITY
    const p = params(t).map(num)
    return compose(xfOf(t, depth + 1), { r: [p[0], p[1], p[2], p[4], p[5], p[6], p[8], p[9], p[10]], t: [p[3], p[7], p[11]] })
  }
  const pointAt = (p: string | undefined, xf: Xf): V => { const de = entity(p, 116); const f = params(de).map(num); return applyXf(compose(xf, xfOf(de)), [f[0], f[1], f[2]]) }
  const dirAt = (p: string | undefined, xf: Xf): V => { const de = entity(p, 123); const f = params(de).map(num); return unit(applyDir(compose(xf, xfOf(de)), [f[0], f[1], f[2]])) }

  // ---- Curves: a boundary as pieces (a line, an arc, a spline), each from one end to the other
  interface Seg { pts: V[]; circle?: Circle }
  const curveSegs = (de: De, parent: Xf): Seg[] => {
    const xf = compose(parent, xfOf(de))
    const p = params(de)
    const f = p.map(num)
    if (de.type === 110) return [{ pts: [applyXf(xf, [f[0], f[1], f[2]]), applyXf(xf, [f[3], f[4], f[5]])] }]
    if (de.type === 100) {
      const c: V = [f[1], f[2], f[0]], r = Math.hypot(f[3] - f[1], f[4] - f[2])
      const a0 = Math.atan2(f[4] - f[2], f[3] - f[1]), a1 = Math.atan2(f[6] - f[2], f[5] - f[1])
      const full = Math.hypot(f[5] - f[3], f[6] - f[4]) < 1e-9 * Math.max(1, r)
      let turn = full ? 2 * Math.PI : a1 - a0
      while (turn <= 1e-9) turn += 2 * Math.PI
      const n = Math.max(2, Math.ceil(turn / (Math.PI / 36)))
      const pts = Array.from({ length: n + 1 }, (_, i): V => applyXf(xf, [c[0] + r * Math.cos(a0 + turn * i / n), c[1] + r * Math.sin(a0 + turn * i / n), c[2]]))
      if (full) pts[n] = pts[0]
      return [{ pts, circle: { c: applyXf(xf, c), n: unit(applyDir(xf, [0, 0, 1])), r, sweep: turn } }]
    }
    if (de.type === 126) {
      const K = Math.trunc(f[0]), M = Math.trunc(f[1]), nPoles = K + 1, nKnots = K + M + 2
      const rational = Math.trunc(f[4]) === 0 // PROP3: 1 polynomial, 0 rational
      const knots = f.slice(6, 6 + nKnots), w = f.slice(6 + nKnots, 6 + nKnots + nPoles)
      const at = 6 + nKnots + nPoles
      const poles = Array.from({ length: nPoles }, (_, i): V => applyXf(xf, [f[at + 3 * i], f[at + 3 * i + 1], f[at + 3 * i + 2]]))
      const curve: NurbsCurve = { deg: M, poles, knots, ...(rational && !w.every(x => Math.abs(x - w[0]) < 1e-12) && { w }) }
      if (M < 1 || nPoles <= M || knots.length !== nKnots || w.length !== nPoles || poles.some(q => !q.every(Number.isFinite))) throw new Refuse('a spline curve of the outline is not valid')
      const [a, b] = curveDomain(curve)
      return [{ pts: Array.from({ length: 33 }, (_, i) => evalCurve(curve, a + (b - a) * i / 32)) }]
    }
    if (de.type === 102) return p.slice(1, 1 + Math.trunc(f[0])).flatMap(q => curveSegs(entity(q), xf))
    if (de.type === 142) {
      if (!ptr(p[3])) throw new Refuse('an outline curve exists only in the surface\'s (u, v) space, without its 3D curve')
      return curveSegs(entity(p[3]), xf)
    }
    throw new Refuse(`an outline curve of type ${de.type}${de.type === 104 ? ' (conic arc)' : ''} is not read`)
  }

  /** Pieces in order, head to tail, each turned the way the loop walks */
  const chain = (segs: Seg[]): Seg[] => {
    if (!segs.length) throw new Refuse('an outline has no curves')
    const d = (a: V, b: V) => len(sub(a, b))
    const first = (s: Seg) => s.pts[0], last = (s: Seg) => s.pts[s.pts.length - 1]
    const flip = (s: Seg): Seg => ({ ...s, pts: [...s.pts].reverse() })
    const out: Seg[] = []
    segs.forEach((s, i) => {
      if (i === 0) {
        const nx = segs[1]
        out.push(nx && Math.min(d(first(s), first(nx)), d(first(s), last(nx))) < Math.min(d(last(s), first(nx)), d(last(s), last(nx))) ? flip(s) : s)
        return
      }
      const end = last(out[i - 1])
      out.push(d(end, first(s)) <= d(end, last(s)) ? s : flip(s))
    })
    return out
  }

  // ---- Surfaces
  type Base = Pick<Face, 'kind' | 'o' | 'd' | 'R' | 'r2' | 'semi'> & { nurbs?: NurbsSurface }
  const surfaceOf = (de: De): Base => {
    const xf = xfOf(de)
    const p = params(de), f = p.map(num)
    const flat = { r2: 0, semi: 0 }
    if (de.type === 190) return { kind: 'PLANE', o: pointAt(p[0], xf), d: dirAt(p[1], xf), R: 0, ...flat }
    if (de.type === 108) {
      const n: V = [f[0], f[1], f[2]], l2 = dot(n, n)
      if (!l2) throw new Refuse('a plane has no direction')
      return { kind: 'PLANE', o: applyXf(xf, mul(n, f[3] / l2)), d: unit(applyDir(xf, n)), R: 0, ...flat }
    }
    if (de.type === 192) return { kind: 'CYL', o: pointAt(p[0], xf), d: dirAt(p[1], xf), R: f[2], ...flat }
    if (de.type === 194) return { kind: 'CONE', o: pointAt(p[0], xf), d: dirAt(p[1], xf), R: f[2], r2: 0, semi: f[3] * Math.PI / 180 }
    if (de.type === 196) return { kind: 'SPHERE', o: pointAt(p[0], xf), d: ptr(p[2]) ? dirAt(p[2], xf) : [0, 0, 1], R: f[1], ...flat }
    if (de.type === 198) return { kind: 'TORUS', o: pointAt(p[0], xf), d: dirAt(p[1], xf), R: f[2], r2: f[3], semi: 0 }
    if (de.type === 128) {
      const K1 = Math.trunc(f[0]), K2 = Math.trunc(f[1]), M1 = Math.trunc(f[2]), M2 = Math.trunc(f[3])
      const nu = K1 + 1, nv = K2 + 1, nKu = K1 + M1 + 2, nKv = K2 + M2 + 2
      if (M1 < 1 || M2 < 1 || nu <= M1 || nv <= M2) throw new Refuse('a B-spline surface has a degree that does not fit its points')
      const ku = f.slice(9, 9 + nKu), kv = f.slice(9 + nKu, 9 + nKu + nKv)
      const wAt = 9 + nKu + nKv, pAt = wAt + nu * nv
      if (f.length < pAt + 3 * nu * nv) throw new Refuse('a B-spline surface is cut short')
      // IGES runs the first index fastest; the grid here has the first index slowest
      const poles: V[] = [], w: number[] = []
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const k = i + j * nu
        poles.push(applyXf(xf, [f[pAt + 3 * k], f[pAt + 3 * k + 1], f[pAt + 3 * k + 2]]))
        w.push(f[wAt + k])
      }
      const rational = Math.trunc(f[6]) === 0 && !w.every(x => Math.abs(x - w[0]) < 1e-12)
      const nurbs: NurbsSurface = { degU: M1, degV: M2, nu, nv, poles, ku, kv, ...(rational && { w }) }
      const bad = checkSurface(nurbs)
      if (bad) throw new Refuse(`a B-spline surface is not usable: ${bad}`)
      return { kind: 'NURBS', o: [0, 0, 0], d: [0, 0, 1], R: 0, r2: 0, semi: 0, nurbs }
    }
    const why: Record<number, string> = { 120: 'a surface of revolution', 122: 'a tabulated cylinder', 118: 'a ruled surface', 140: 'an offset surface', 143: 'a bounded surface (143)', 114: 'a parametric spline surface' }
    throw new Refuse(`${why[de.type] ?? `a surface of type ${de.type}`} is not read`)
  }

  // ---- Faces
  const edgeIds = new Map<string, number>()
  const edgeId = (pts: V[]) => {
    const q = (v: V) => v.map(x => Math.round(x * 1e3)).join(',')
    const a = q(pts[0]), b = q(pts[pts.length - 1]), m = q(pts[Math.floor(pts.length / 2)])
    const key = a < b ? `${a}|${b}|${m}` : `${b}|${a}|${m}`
    if (!edgeIds.has(key)) edgeIds.set(key, edgeIds.size + 1)
    return edgeIds.get(key)!
  }
  const loopOf = (de: De): EdgeUse[] => {
    const segs = chain(curveSegs(de, IDENTITY))
    const tol = 0.05 / factor
    const gap = len(sub(segs[segs.length - 1].pts.at(-1)!, segs[0].pts[0]))
    if (gap > tol) throw new Refuse(`an outline does not close (a gap of ${(gap * factor).toFixed(3)} mm)`)
    return segs.map(s => ({ id: edgeId(s.pts), pts: s.pts, ...(s.circle && { circle: s.circle }) }))
  }

  const refused = new Map<string, number>()
  const refuse = (why: string) => refused.set(why, (refused.get(why) ?? 0) + 1)
  const faces: Face[] = []
  const used = new Set<number>()

  const finish = (base: Base, loops: EdgeUse[][]): Face => {
    const face: Face = { ...base, same: true, pts: [], circles: [], loops: loops.length, bounds: loops }
    for (const loop of loops) for (const u of loop) {
      face.pts.push(u.pts[0], u.pts[u.pts.length - 1])
      if (u.circle) face.circles.push(u.circle)
    }
    if (face.kind === 'CONE') {
      // Which way the cone widens is not certain from the entity: take the one the outline fits
      const err = (s: number) => face.pts.reduce((sum, q) => {
        const t = dot(sub(q, face.o), face.d), r = len(sub(sub(q, face.o), mul(face.d, t)))
        return sum + Math.abs(r - (face.R + t * Math.tan(s * face.semi)))
      }, 0)
      if (err(-1) < err(1)) face.semi = -face.semi
    }
    return face
  }
  /** The four edges of a free-form patch, for one that has no trimming curves */
  const domainLoop = (s: NurbsSurface): EdgeUse[] => {
    const { u0, u1, v0, v1 } = surfaceDomain(s)
    const n = 24
    const run = (at: (t: number) => V): V[] => Array.from({ length: n + 1 }, (_, i) => at(i / n))
    const sides = [
      run(t => evalSurface(s, u0 + (u1 - u0) * t, v0)), run(t => evalSurface(s, u1, v0 + (v1 - v0) * t)),
      run(t => evalSurface(s, u1 - (u1 - u0) * t, v1)), run(t => evalSurface(s, u0, v1 - (v1 - v0) * t)),
    ]
    return sides.map(pts => ({ id: edgeId(pts), pts }))
  }

  for (const de of des.values()) {
    if (de.type !== 144) continue
    try {
      const p = params(de)
      const surf = entity(p[0])
      used.add(surf.seq)
      const base = surfaceOf(surf)
      const n1 = Math.trunc(num(p[1])), n2 = Math.trunc(num(p[2]))
      const loops: EdgeUse[][] = []
      if (n1 === 1) loops.push(loopOf(entity(p[3], 142)))
      else if (base.nurbs) loops.push(domainLoop(base.nurbs))
      else throw new Refuse('a plane or round surface without an outline')
      for (let i = 0; i < n2; i++) loops.push(loopOf(entity(p[4 + i], 142)))
      faces.push(finish(base, loops))
    } catch (err) {
      if (!(err instanceof Refuse)) throw err
      refuse(err.message)
    }
  }
  // A free-form patch that no trimmed surface uses stands as a face with its own four edges
  for (const de of des.values()) {
    if (de.type !== 128 || used.has(de.seq)) continue
    try {
      const base = surfaceOf(de)
      faces.push(finish(base, [domainLoop(base.nurbs!)]))
    } catch (err) {
      if (!(err instanceof Refuse)) throw err
      refuse(err.message)
    }
  }
  for (const de of des.values()) {
    if (de.type === 186) refuse('a solid made as a B-rep (186): export the part as trimmed surfaces, or as STEP')
    if ([308, 408, 412].includes(de.type)) refuse(`an assembly or repeated part (entity ${de.type}): export one part`)
  }

  if (!faces.length) {
    const why = [...refused.entries()].map(([k, n]) => `${n} × ${k}`).join('; ')
    throw new Error(`No face of this IGES file can be read.${why ? ` Not read: ${why}.` : ' It has no trimmed surfaces (entity 144).'} Export the part as STEP, or as IGES with trimmed surfaces.`)
  }

  // ---- To mm
  if (factor !== 1) {
    const p = (v: V): V => mul(v, factor)
    const circle = (c: Circle): Circle => ({ ...c, c: p(c.c), r: c.r * factor })
    for (const f of faces) {
      f.o = p(f.o); f.R *= factor; f.r2 *= factor
      f.pts = f.pts.map(p); f.circles = f.circles.map(circle)
      f.bounds = f.bounds.map(l => l.map(u => ({ ...u, pts: u.pts.map(p), ...(u.circle && { circle: circle(u.circle) }) })))
      if (f.nurbs) f.nurbs = { ...f.nurbs, poles: f.nurbs.poles.map(p) }
    }
  }

  // ---- Which side of each face is outside: a point just off the face, inside the shell or not
  const orientNote = orient(faces)
  const nurbs = faces.filter(f => f.kind === 'NURBS').length
  const skipped = [...refused.values()].reduce((a, b) => a + b, 0)
  const lost = [...refused.entries()].map(([k, n]) => `${n} × ${k}`).join('; ')
  return {
    faces, solids: 1, freeform: skipped, nurbs,
    unitNote: `${unitNote} · ${faces.length} face(s) read from trimmed surfaces${skipped ? `, ${skipped} not read (${lost})` : ''} · ${orientNote}`,
  }
}

/** Sets each face's `same` from the closed shell; returns a sentence for the note */
function orient(faces: Face[]): string {
  const meshes = faces.map(f => meshFaceWhy(f).tris)
  const bad = meshes.filter(t => !t.length).length
  const tris: number[] = []
  for (const t of meshes) for (let i = 0; i < t.length; i++) tris.push(t[i])
  const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tris[i + k]); hi[k] = Math.max(hi[k], tris[i + k]) }
  const eps = Math.max(1e-3, len(sub(hi, lo)) * 1e-4)
  // Three directions with no relation to the model's axes: two of three must agree
  const rays: V[] = [unit([0.5773, 0.3141, 0.7537]), unit([-0.2718, 0.8814, 0.3866]), unit([0.1618, -0.4142, 0.8944])]
  const inside = (o: V): boolean => {
    let votes = 0
    for (const d of rays) {
      let hits = 0
      for (let i = 0; i < tris.length; i += 9) {
        const a: V = [tris[i], tris[i + 1], tris[i + 2]]
        const e1: V = [tris[i + 3] - a[0], tris[i + 4] - a[1], tris[i + 5] - a[2]], e2: V = [tris[i + 6] - a[0], tris[i + 7] - a[1], tris[i + 8] - a[2]]
        const h = cross(d, e2), det = dot(e1, h)
        if (Math.abs(det) < 1e-12) continue
        const s: V = [o[0] - a[0], o[1] - a[1], o[2] - a[2]]
        const u = dot(s, h) / det
        if (u < 0 || u > 1) continue
        const q = cross(s, e1), v = dot(d, q) / det
        if (v < 0 || u + v > 1) continue
        if (dot(e2, q) / det > 1e-9) hits++
      }
      if (hits % 2 === 1) votes++
    }
    return votes >= 2
  }
  faces.forEach((f, k) => {
    const t = meshes[k]
    if (!t.length) return
    // The largest triangle of the face is the surest place to look from
    let best = 0, area = -1
    for (let i = 0; i < t.length; i += 9) {
      const n = cross([t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]], [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]])
      if (len(n) > area) { area = len(n); best = i }
    }
    const a: V = [t[best], t[best + 1], t[best + 2]], b: V = [t[best + 3], t[best + 4], t[best + 5]], c: V = [t[best + 6], t[best + 7], t[best + 8]]
    const n = unit(cross(sub(b, a), sub(c, a)))
    const mid = mul(add(add(a, b), c), 1 / 3)
    if (inside(add(mid, mul(n, eps)))) f.same = false
  })
  return `IGES has no inside / outside, so it was worked out from the closed shell${bad ? ` (${bad} face(s) gave no triangles: check which way those face)` : ''}`
}
