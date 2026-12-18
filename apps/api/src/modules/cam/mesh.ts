// The solid's faces (step.ts) → a closed triangle mesh, on the server, for 3D work (surface.ts, indexed.ts).
// Planes, cylinders, cones, tori and spheres, and free-form B-spline / NURBS faces (surface.nurbs.ts: trimmed by their
// outline, or refused with a reason when they cannot be trimmed safely). A model with a face that gives no triangles has no
// complete mesh, and `meshSolid` says so (`skipped`, `refusals`) instead of making one with holes in it.
// The method follows the 3D view in the web app (apps/web/src/lib/camMesh.ts): each face is laid flat in its own
// (u, v) coordinates, cut into triangles there, and the triangles are put back on the exact surface.
import { type Face, type Solid, type V, add, cross, dot, len, mul, sub } from './step'
import { tessellateNurbs } from './surface.nurbs'

/** Flat list: nine numbers (ax ay az bx by bz cx cy cz) per triangle, outward facing */
export interface Mesh { tris: number[] }

type UV = [number, number]
const TURN = 2 * Math.PI
const STEP = Math.PI / 18
/** The same angle, within half a turn of `near` */
const nearTo = (a: number, near: number) => a - TURN * Math.round((a - near) / TURN)

function frameOf(d: V) {
  const ref: V = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const x0 = sub(ref, mul(d, dot(ref, d)))
  const x = mul(x0, 1 / len(x0))
  return { x, y: cross(d, x) }
}

/** A plane or a surface of revolution in its own (u, v) coordinates */
function surfaceOf(f: Face) {
  const { x, y } = frameOf(f.d)
  const out = (u: number) => add(mul(x, Math.cos(u)), mul(y, Math.sin(u)))
  const flip = f.same ? 1 : -1
  const params = (p: V, lastU: number): UV => {
    const w = sub(p, f.o)
    if (f.kind === 'PLANE') return [dot(w, x), dot(w, y)]
    const h = dot(w, f.d), across = sub(w, mul(f.d, h)), radial = len(across)
    // On the axis (a cone's tip, a ball's pole) the angle means nothing: keep the one before
    const u = radial < 1e-6 ? lastU : Math.atan2(dot(across, y), dot(across, x))
    if (f.kind === 'TORUS') return [u, Math.atan2(h, radial - f.R)]
    if (f.kind === 'SPHERE') return [u, Math.asin(Math.max(-1, Math.min(1, h / f.R)))]
    return [u, h]
  }
  const point = ([u, v]: UV): V => {
    if (f.kind === 'PLANE') return add(f.o, add(mul(x, u), mul(y, v)))
    if (f.kind === 'TORUS') return add(f.o, add(mul(f.d, f.r2 * Math.sin(v)), mul(out(u), f.R + f.r2 * Math.cos(v))))
    if (f.kind === 'SPHERE') return add(f.o, add(mul(f.d, f.R * Math.sin(v)), mul(out(u), f.R * Math.cos(v))))
    const r = f.kind === 'CONE' ? f.R + v * Math.tan(f.semi) : f.R
    return add(f.o, add(mul(f.d, v), mul(out(u), r)))
  }
  const normal = ([u, v]: UV): V => {
    if (f.kind === 'PLANE') return mul(f.d, flip)
    if (f.kind === 'CYL') return mul(out(u), flip)
    if (f.kind === 'CONE') return mul(add(mul(out(u), Math.cos(f.semi)), mul(f.d, -Math.sin(f.semi))), flip)
    return mul(add(mul(out(u), Math.cos(v)), mul(f.d, Math.sin(v))), flip)
  }
  return { params, point, normal }
}

const area = (ring: UV[]) => ring.reduce((sum, [u, v], i) => { const [u2, v2] = ring[(i + 1) % ring.length]; return sum + u * v2 - u2 * v }, 0) / 2
const middle = (ring: UV[]) => ring.reduce((s, p) => s + p[0], 0) / ring.length

/** A loop in (u, v) without jumps at ±half a turn, and how many times it goes round the axis */
function unwrap(f: Face, loop: V[], params: (p: V, lastU: number) => UV) {
  const ring: UV[] = []
  let last: UV | null = null
  for (const p of [...loop, loop[0]]) {
    let [u, v] = params(p, last?.[0] ?? 0)
    if (last && f.kind !== 'PLANE') {
      u = nearTo(u, last[0])
      if (f.kind === 'TORUS') v = nearTo(v, last[1])
    }
    last = [u, v]
    ring.push(last)
  }
  const winding = f.kind === 'PLANE' ? 0 : Math.round((ring[ring.length - 1][0] - ring[0][0]) / TURN)
  ring.pop()
  return { ring, winding }
}

/** A ring that goes once round the axis, laid out from `from` to `from` + one turn */
function laidOut(ring: UV[], from: number): UV[] {
  const pts = ring.map(([u, v]): UV => [((u - from) % TURN + TURN) % TURN, v]).sort((a, b) => a[0] - b[0])
  const [first, last] = [pts[0], pts[pts.length - 1]]
  const span = first[0] + TURN - last[0]
  const v = span > 1e-9 ? last[1] + (first[1] - last[1]) * (TURN - last[0]) / span : first[1]
  const all: UV[] = [[0, v], ...pts.filter(p => p[0] > 1e-6 && p[0] < TURN - 1e-6), [TURN, v]]
  return all.map(([u, h]) => [u + from, h])
}

/* ── Triangulating a flat region with holes (ear clipping; the holes are joined to the outline by bridges) ── */

const cross2 = (o: UV, a: UV, b: UV) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
const same2 = (a: UV, b: UV) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9

/** Do the open segments p–q and a–b cross each other (touching at an end does not count) */
function crossing(p: UV, q: UV, a: UV, b: UV) {
  if (same2(p, a) || same2(p, b) || same2(q, a) || same2(q, b)) return false
  const d1 = cross2(p, q, a), d2 = cross2(p, q, b), d3 = cross2(a, b, p), d4 = cross2(a, b, q)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function pointInRing(p: UV, ring: UV[]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

export function triangulate(contour: UV[], holes: UV[][]): [UV, UV, UV][] {
  const clean = (ring: UV[]) => ring.filter((p, i) => !same2(p, ring[(i + 1) % ring.length]))
  const outline = clean(contour)
  if (outline.length < 3) return []
  let poly: UV[] = area(outline) >= 0 ? outline : [...outline].reverse()
  const inner = holes.map(clean).filter(h => h.length >= 3).map(h => (area(h) <= 0 ? h : [...h].reverse()))
    .sort((a, b) => Math.max(...b.map(p => p[0])) - Math.max(...a.map(p => p[0])))

  for (let k = 0; k < inner.length; k++) {
    const hole = inner[k]
    let hi = 0
    for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hi][0]) hi = i
    const h = hole[hi]
    const others = inner.slice(k + 1)
    const order = poly.map((p, i) => ({ i, d: Math.hypot(p[0] - h[0], p[1] - h[1]) })).sort((a, b) => a.d - b.d)
    const edgesOf = (ring: UV[]) => ring.map((p, i) => [p, ring[(i + 1) % ring.length]] as const)
    const blockers = [...edgesOf(poly), ...edgesOf(hole), ...others.flatMap(edgesOf)]
    const seen = order.find(({ i }) => {
      const v = poly[i]
      if (blockers.some(([a, b]) => crossing(h, v, a, b))) return false
      const mid: UV = [(h[0] + v[0]) / 2, (h[1] + v[1]) / 2]
      return pointInRing(mid, poly) && !others.some(o => pointInRing(mid, o)) && !pointInRing(mid, hole)
    })
    if (!seen) continue
    const v = poly[seen.i]
    const ring = [...hole.slice(hi), ...hole.slice(0, hi), hole[hi]]
    poly = [...poly.slice(0, seen.i + 1), ...ring, v, ...poly.slice(seen.i + 1)]
    if (poly.length > 20_000) return []
  }

  const out: [UV, UV, UV][] = []
  const rest = [...poly]
  let guard = rest.length * rest.length + 10
  while (rest.length > 3 && guard-- > 0) {
    let ear = -1, flattest = -1, flat = Infinity
    for (let i = 0; i < rest.length; i++) {
      const a = rest[(i + rest.length - 1) % rest.length], b = rest[i], c = rest[(i + 1) % rest.length]
      const turn = cross2(a, b, c)
      if (Math.abs(turn) < flat) { flat = Math.abs(turn); flattest = i }
      if (turn <= 1e-12) continue
      const blocked = rest.some((p) => {
        if (same2(p, a) || same2(p, b) || same2(p, c)) return false
        return cross2(a, b, p) >= -1e-12 && cross2(b, c, p) >= -1e-12 && cross2(c, a, p) >= -1e-12
      })
      if (!blocked) { ear = i; break }
    }
    // No ear (a damaged outline): drop the flattest corner so it ends
    const at = ear >= 0 ? ear : flattest
    const a = rest[(at + rest.length - 1) % rest.length], b = rest[at], c = rest[(at + 1) % rest.length]
    if (ear >= 0 && Math.abs(cross2(a, b, c)) > 1e-12) out.push([a, b, c])
    rest.splice(at, 1)
  }
  if (rest.length === 3 && Math.abs(cross2(rest[0], rest[1], rest[2])) > 1e-12) out.push([rest[0], rest[1], rest[2]])
  return out
}

/** The part of a convex polygon on one side of the line where coordinate `axis` is `at` */
function clip(polygon: UV[], axis: 0 | 1, at: number, above: boolean): UV[] {
  const inside = (p: UV) => above ? p[axis] >= at : p[axis] <= at
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length]
    const out: UV[] = inside(p) ? [p] : []
    if (inside(p) !== inside(q)) {
      const t = (at - p[axis]) / (q[axis] - p[axis])
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
    }
    return out
  })
}

/** Cut triangles into strips of 10° round the surface, so curved faces stay close to the exact surface */
function slice(tris: [UV, UV, UV][], axis: 0 | 1): [UV, UV, UV][] {
  return tris.flatMap((tri) => {
    const values = tri.map(p => p[axis])
    const first = Math.floor(Math.min(...values) / STEP + 1e-6), last = Math.ceil(Math.max(...values) / STEP - 1e-6)
    if (last - first <= 1) return [tri]
    const out: [UV, UV, UV][] = []
    for (let k = first; k < Math.min(last, first + 200); k++) {
      const strip = clip(clip(tri, axis, k * STEP, true), axis, (k + 1) * STEP, false)
      for (let i = 1; i + 1 < strip.length; i++) out.push([strip[0], strip[i], strip[i + 1]])
    }
    return out
  })
}

/** A band with nothing cut out of it: walk both rings together, always taking the point that comes next round */
function zip(first: UV[], second: UV[]): [UV, UV, UV][] {
  const out: [UV, UV, UV][] = []
  let i = 0, j = 0
  while (i + 1 < first.length || j + 1 < second.length) {
    const onFirst = j + 1 >= second.length || (i + 1 < first.length && first[i + 1][0] <= second[j + 1][0])
    out.push([first[i], second[j], onFirst ? first[++i] : second[++j]])
  }
  return out
}

/** A free-form face: its outline as rings of 3D points (a straight edge is looked along, so one off the surface is found) */
function nurbsFace(f: Face, tol?: number): { tris: number[]; why?: string } {
  if (!f.nurbs) return { tris: [], why: 'a free-form face has no surface' }
  const rings = f.bounds.map(loop => loop.flatMap((e) => {
    const pts = e.pts.slice(0, -1)
    if (e.pts.length !== 2) return pts
    const [a, b] = e.pts
    return Array.from({ length: 8 }, (_, k): V => add(a, mul(sub(b, a), k / 8)))
  })).filter(r => r.length >= 3)
  const out = tessellateNurbs(f.nurbs, rings, f.same, tol)
  return 'refused' in out ? { tris: [], why: out.refused } : { tris: out.tris }
}

/** Triangles of one face (outward facing) and, when there are none, why */
/** `tol` (mm) is the chordal tolerance of a free-form face: a coarser one for drawing, the default for cutting */
export function meshFaceWhy(f: Face, tol?: number): { tris: number[]; why?: string } {
  if (f.kind === 'NURBS') return nurbsFace(f, tol)
  const tris = meshFace(f)
  return tris.length ? { tris } : { tris, why: `a ${f.kind.toLowerCase()} face could not be laid out flat` }
}

/** Triangles of one face (outward facing); an empty list when the face cannot be laid out flat */
export function meshFace(f: Face): number[] {
  if (f.kind === 'NURBS') return nurbsFace(f).tris
  const { params, point, normal } = surfaceOf(f)
  const rings = f.bounds.map(loop => loop.flatMap(e => e.pts.slice(0, -1))).filter(l => l.length >= 2)
  const loops = rings.map(l => unwrap(f, l, params))
  const bands = loops.filter(l => l.winding !== 0)
  const closed = loops.filter(l => l.winding === 0 && l.ring.length >= 3).map(l => l.ring)
  let tris: [UV, UV, UV][] = []

  if (bands.length) {
    const busy = closed.map(r => ({ lo: Math.min(...r.map(p => p[0])), hi: Math.max(...r.map(p => p[0])) }))
    const free = (u: number) => !busy.some(b => ((u - b.lo) % TURN + TURN) % TURN <= b.hi - b.lo + 0.02)
    const cut = Array.from({ length: 72 }, (_, i) => -Math.PI + i * TURN / 72).find(free) ?? -Math.PI
    const first = laidOut(bands[0].ring, cut)
    let second: UV[] | null = bands[1] ? laidOut(bands[1].ring, cut) : null
    if (second && f.kind === 'TORUS') {
      const shift = nearTo(second[0][1], first[0][1]) - second[0][1]
      second = second.map(([u, v]): UV => [u, v + shift])
    }
    if (!second) {
      const tip = f.kind === 'CONE' && Math.abs(Math.tan(f.semi)) > 1e-9 ? -f.R / Math.tan(f.semi)
        : f.kind === 'SPHERE' ? Math.PI / 2 * (first[0][1] >= 0 ? 1 : -1) : null
      if (tip !== null) second = first.map(([u]): UV => [u, tip])
    }
    if (second) {
      const holes = closed.map(r => { const shift = nearTo(middle(r), cut + Math.PI) - middle(r); return r.map(([u, v]): UV => [u + shift, v]) })
      tris = holes.length ? triangulate([...first, ...[...second].reverse()], holes) : zip(first, second)
    }
  } else if (closed.length) {
    const [outer, ...rest] = [...closed].sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))
    const holes = f.kind === 'PLANE' ? rest : rest.map(r => { const shift = nearTo(middle(r), middle(outer)) - middle(r); return r.map(([u, v]): UV => [u + shift, v]) })
    tris = triangulate(outer, holes)
  }

  if (f.kind !== 'PLANE') tris = slice(tris, 0)
  if (f.kind === 'TORUS' || f.kind === 'SPHERE') tris = slice(tris, 1)
  const out: number[] = []
  for (const tri of tris) {
    const [a, b, c] = tri.map(point)
    const n = cross(sub(b, a), sub(c, a))
    if (len(n) < 1e-12) continue
    const centre: UV = [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3]
    // Always turn the triangle to face the way the face looks, whatever way its outline ran
    const good = dot(n, normal(centre)) >= 0
    out.push(...a, ...(good ? [...b, ...c] : [...c, ...b]))
  }
  return out
}

export interface MeshResult { mesh: Mesh; skipped: number; /** Why faces gave no triangles (each reason once) */ refusals: string[] }

/** Every face meshed. `skipped` counts the faces that gave no triangles (they leave holes in the mesh). */
export function meshSolid(solid: Solid): MeshResult {
  const tris: number[] = []
  let skipped = 0
  const refusals = new Set<string>()
  for (const f of solid.faces) {
    const { tris: t, why } = meshFaceWhy(f)
    if (!t.length) { skipped++; if (why && f.kind === 'NURBS') refusals.add(why) }
    for (let i = 0; i < t.length; i++) tris.push(t[i])
  }
  return { mesh: { tris }, skipped, refusals: [...refusals] }
}

/** Volume the mesh closes, mm³ (positive for a mesh that faces outward): used to prove a mesh is closed and right */
export function meshVolume(mesh: Mesh): number {
  const t = mesh.tris
  let v = 0
  for (let i = 0; i < t.length; i += 9) {
    v += t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])
  }
  return v / 6
}

/**
 * Edges used by one triangle only, or by more than two: both mean the mesh is not a closed skin. Vertices are
 * matched to 1 µm.
 */
export function openEdges(mesh: Mesh): number {
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`
  const uses = new Map<string, number>()
  const t = mesh.tris
  for (let i = 0; i < t.length; i += 9) {
    const k = [0, 1, 2].map(j => key(t[i + 3 * j], t[i + 3 * j + 1], t[i + 3 * j + 2]))
    for (let j = 0; j < 3; j++) {
      const a = k[j], b = k[(j + 1) % 3]
      if (a === b) continue
      const e = a < b ? `${a}|${b}` : `${b}|${a}`
      uses.set(e, (uses.get(e) ?? 0) + 1)
    }
  }
  let bad = 0
  for (const n of uses.values()) if (n !== 2) bad++
  return bad
}

/* ── STL (text or binary): the triangles as they are ───────────────────────── */

export function readStlMesh(buf: Buffer): Mesh {
  const tris: number[] = []
  const binary = buf.length >= 84 && buf.length === 84 + 50 * buf.readUInt32LE(80)
  if (binary) {
    const n = buf.readUInt32LE(80)
    for (let k = 0; k < n; k++) {
      const at = 84 + 50 * k + 12
      for (let j = 0; j < 9; j++) tris.push(buf.readFloatLE(at + 4 * j))
    }
  } else {
    const nums = [...buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)].flatMap(m => [Number(m[1]), Number(m[2]), Number(m[3])])
    if (nums.some(n => !Number.isFinite(n))) throw new Error('This STL file has a number that cannot be read.')
    tris.push(...nums.slice(0, nums.length - nums.length % 9))
  }
  if (!tris.length) throw new Error('This STL file has no triangles.')
  return { tris }
}
