// The faces of a STEP solid → triangles for the 3D view, plus what a picked face is and how far apart two are.
// Every face keeps its exact surface, so sizes come from the model, not from the triangles.
import { ShapeUtils, Vector2 } from 'three'
import type { CamDimension, CamFace, Point3 } from '@/lib/api/cam'

type V = Point3
/** A point on a surface: round the axis (u), and along it or round the tube (v) */
type UV = [number, number]

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const size = (a: V) => Math.sqrt(dot(a, a))

const TURN = 2 * Math.PI
const STEP = Math.PI / 18
const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0
/** The same angle, within half a turn of `near` */
const nearTo = (a: number, near: number) => a - TURN * Math.round((a - near) / TURN)

function frame(d: V) {
  const ref: V = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const x0 = sub(ref, mul(d, dot(ref, d)))
  const x = mul(x0, 1 / size(x0))
  return { x, y: cross(d, x) }
}

export interface FaceMesh { face: number; positions: number[]; normals: number[] }

/** A plane or a surface of revolution in its own (u, v) coordinates */
function surfaceOf(f: CamFace) {
  const { x, y } = frame(f.d)
  const out = (u: number) => add(mul(x, Math.cos(u)), mul(y, Math.sin(u)))
  const flip = f.same ? 1 : -1
  const params = (p: V, lastU: number): UV => {
    const w = sub(p, f.o)
    if (f.kind === 'PLANE') return [dot(w, x), dot(w, y)]
    const h = dot(w, f.d), across = sub(w, mul(f.d, h)), radial = size(across)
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
function unwrap(f: CamFace, loop: V[], params: (p: V, lastU: number) => UV) {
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
  // The height where the cut crosses, between the last point and the first one a turn later
  const span = first[0] + TURN - last[0]
  const v = span > 1e-9 ? last[1] + (first[1] - last[1]) * (TURN - last[0]) / span : first[1]
  const all: UV[] = [[0, v], ...pts.filter(p => p[0] > 1e-6 && p[0] < TURN - 1e-6), [TURN, v]]
  return all.map(([u, h]) => [u + from, h])
}

function triangles(contour: UV[], holes: UV[][]): [UV, UV, UV][] {
  const clean = (ring: UV[]) => ring.filter((p, i) => {
    const q = ring[(i + 1) % ring.length]
    return Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9
  })
  const rings = [clean(contour), ...holes.map(clean)].filter(r => r.length >= 3)
  if (!rings.length) return []
  const all = rings.flat()
  const toVector = (r: UV[]) => r.map(([u, v]) => new Vector2(u, v))
  return ShapeUtils.triangulateShape(toVector(rings[0]), rings.slice(1).map(toVector)).map(([a, b, c]) => [all[a], all[b], all[c]])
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

/** Cut triangles into strips of 10° round the surface, so curved faces look curved */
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

/**
 * A free-form face: the server read its B-spline surface, cut it by its outline and sent the triangles (a face that could not be
 * trimmed safely comes without, and shows as a gap, with the reason in `refused`). Normals are those of each flat triangle,
 * turned to look the way the face looks.
 */
function nurbsMesh(f: CamFace, face: number): FaceMesh {
  const positions: number[] = [], normals: number[] = []
  const t = f.tris ?? []
  for (let i = 0; i + 8 < t.length; i += 9) {
    const a: V = [t[i], t[i + 1], t[i + 2]], b: V = [t[i + 3], t[i + 4], t[i + 5]], c: V = [t[i + 6], t[i + 7], t[i + 8]]
    const n = cross(sub(b, a), sub(c, a)), l = size(n) || 1
    for (const p of [a, b, c]) { positions.push(...p); normals.push(n[0] / l, n[1] / l, n[2] / l) }
  }
  return { face, positions, normals }
}

/** Triangles of one face. A face that cannot be laid out flat gives none. */
export function meshFace(f: CamFace, face: number): FaceMesh {
  if (f.kind === 'NURBS') return nurbsMesh(f, face)
  const { params, point, normal } = surfaceOf(f)
  const loops = f.loops.filter(l => l.length >= 2).map(l => unwrap(f, l, params))
  const rings = loops.filter(l => l.winding !== 0)
  const closed = loops.filter(l => l.winding === 0 && l.ring.length >= 3).map(l => l.ring)
  let tris: [UV, UV, UV][] = []

  if (rings.length) {
    // Bands: the face goes all round. Cut it open where no hole is, and close it with the second ring or the tip.
    const busy = closed.map(r => ({ lo: Math.min(...r.map(p => p[0])), hi: Math.max(...r.map(p => p[0])) }))
    const free = (u: number) => !busy.some(b => ((u - b.lo) % TURN + TURN) % TURN <= b.hi - b.lo + 0.02)
    const cut = Array.from({ length: 72 }, (_, i) => -Math.PI + i * TURN / 72).find(free) ?? -Math.PI
    const first = laidOut(rings[0].ring, cut)
    let second: UV[] | null = rings[1] ? laidOut(rings[1].ring, cut) : null
    // Round a tube, −180° and 180° are the same place: bring the second ring to the same side as the first
    if (second && f.kind === 'TORUS') {
      const shift = nearTo(second[0][1], first[0][1]) - second[0][1]
      second = second.map(([u, v]): UV => [u, v + shift])
    }
    if (!second) {
      const tip = f.kind === 'CONE' && Math.abs(Math.tan(f.semi)) > 1e-9 ? -f.R / Math.tan(f.semi)
        : f.kind === 'SPHERE' ? Math.PI / 2 * (first[0][1] >= 0 ? 1 : -1) : null
      // The tip is one point, given at every angle so each triangle stays narrow
      if (tip !== null) second = first.map(([u]): UV => [u, tip])
    }
    if (second) {
      const holes = closed.map(r => { const shift = nearTo(middle(r), cut + Math.PI) - middle(r); return r.map(([u, v]): UV => [u + shift, v]) })
      tris = holes.length ? triangles([...first, ...[...second].reverse()], holes) : zip(first, second)
    }
  } else if (closed.length) {
    const [outer, ...rest] = [...closed].sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))
    const holes = f.kind === 'PLANE' ? rest : rest.map(r => { const shift = nearTo(middle(r), middle(outer)) - middle(r); return r.map(([u, v]): UV => [u + shift, v]) })
    tris = triangles(outer, holes)
  }

  if (f.kind !== 'PLANE') tris = slice(tris, 0)
  if (f.kind === 'TORUS' || f.kind === 'SPHERE') tris = slice(tris, 1)
  const positions: number[] = [], normals: number[] = []
  for (const tri of tris) for (const uv of tri) { positions.push(...point(uv)); normals.push(...normal(uv)) }
  return { face, positions, normals }
}

export const meshShape = (faces: CamFace[]) => faces.map(meshFace)

/* ── What a picked face is ─────────────────────────────────────────────── */

export interface FaceInfo {
  title: string
  rows: [string, string][]
  /** Sizes of this face that a drawing dimension could be giving */
  sizes: { types: string[]; value: number }[]
}

const pointsOf = (f: CamFace) => f.loops.flat()
const along = (f: CamFace) => pointsOf(f).map(p => dot(sub(p, f.o), f.d))
const extent = (values: number[]) => values.length ? Math.max(...values) - Math.min(...values) : 0

export function describeFace(f: CamFace): FaceInfo {
  if (f.kind === 'NURBS') {
    const pts = f.tris ?? []
    const spans = [0, 1, 2].map(k => { const xs = pts.filter((_, i) => i % 3 === k); return xs.length ? round3(Math.max(...xs) - Math.min(...xs)) : 0 }).sort((a, b) => b - a)
    return { title: 'Free-form surface', rows: [['Size', spans.slice(0, 2).join(' × ')], ['Triangles', `${Math.floor(pts.length / 9)}`], ...(f.refused ? [['Not drawn', f.refused] as [string, string]] : [])], sizes: [] }
  }
  if (f.kind === 'CYL') {
    const dia = round3(2 * f.R), length = round3(extent(along(f)))
    return {
      title: f.same ? 'Outside diameter' : 'Hole / bore',
      rows: [['Diameter', `Ø${dia}`], ['Radius', `R${round3(f.R)}`], ['Length', `${length}`]],
      sizes: [{ types: ['DIAMETER', 'THREAD'], value: dia }, { types: ['RADIUS'], value: round3(f.R) }, { types: ['LENGTH', 'DEPTH'], value: length }],
    }
  }
  if (f.kind === 'CONE') {
    const radii = along(f).map(h => Math.abs(f.R + h * Math.tan(f.semi)))
    const big = round3(2 * Math.max(0, ...radii)), small = round3(2 * (radii.length ? Math.min(...radii) : 0))
    const angle = round3(Math.abs(f.semi) * 180 / Math.PI), height = round3(extent(along(f)))
    return {
      title: 'Chamfer / taper',
      rows: [['Angle to axis', `${angle}°`], ['Diameter', `Ø${small} to Ø${big}`], ['Height', `${height}`]],
      sizes: [{ types: ['ANGLE', 'CHAMFER'], value: angle }, { types: ['CHAMFER'], value: height }, { types: ['DIAMETER'], value: big }, { types: ['DIAMETER'], value: small }],
    }
  }
  if (f.kind === 'TORUS') {
    return { title: 'Radius (fillet)', rows: [['Radius', `R${round3(f.r2)}`], ['On diameter', `Ø${round3(2 * f.R)}`]], sizes: [{ types: ['RADIUS'], value: round3(f.r2) }] }
  }
  if (f.kind === 'SPHERE') {
    return { title: 'Ball surface', rows: [['Radius', `R${round3(f.R)}`]], sizes: [{ types: ['RADIUS'], value: round3(f.R) }] }
  }
  // Flat: a round one by its diameters, any other by its length and width along the part's own directions
  const pts = pointsOf(f)
  const centre = mul(pts.reduce(add, [0, 0, 0] as V), 1 / Math.max(pts.length, 1))
  const rings = f.loops.map(loop => {
    const c = mul(loop.reduce(add, [0, 0, 0] as V), 1 / Math.max(loop.length, 1))
    const radii = loop.map(p => size(sub(p, c)))
    return { c, r: Math.max(...radii), round: loop.length > 8 && extent(radii) < 0.01 }
  }).sort((a, b) => b.r - a.r)
  if (rings[0]?.round) {
    const outer = round3(2 * rings[0].r)
    const bore = rings.slice(1).find(r => r.round && size(sub(r.c, rings[0].c)) < 0.01)
    return {
      title: 'Flat face (round)',
      rows: [['Diameter', `Ø${outer}`], ...(bore ? [['Hole in the middle', `Ø${round3(2 * bore.r)}`] as [string, string]] : []), ['Openings', `${rings.length - 1}`]],
      sizes: [{ types: ['DIAMETER'], value: outer }],
    }
  }
  const spans = [0, 1, 2].map(k => round3(extent(pts.map(p => p[k] - centre[k])))).filter(x => x > 0.001).sort((a, b) => b - a)
  return {
    title: 'Flat face',
    rows: [['Size', spans.slice(0, 2).join(' × ')], ['Openings', `${Math.max(0, f.loops.length - 1)}`]],
    sizes: spans.map(value => ({ types: ['LENGTH', 'DEPTH'], value })),
  }
}

/** Distance (or angle) between two picked faces, the way an inspector would take it */
export function measure(a: CamFace, b: CamFace, at: [V, V]): { label: string; value: number; unit: 'mm' | '°' } {
  const parallel = Math.abs(dot(a.d, b.d)) > 0.99999
  const offAxis = (p: V, f: CamFace) => { const w = sub(p, f.o); return size(sub(w, mul(f.d, dot(w, f.d)))) }
  if (a.kind === 'PLANE' && b.kind === 'PLANE') {
    if (parallel) return { label: 'Between the two faces', value: round3(Math.abs(dot(sub(b.o, a.o), a.d))), unit: 'mm' }
    return { label: 'Angle between the faces', value: round3(Math.acos(Math.min(1, Math.abs(dot(a.d, b.d)))) * 180 / Math.PI), unit: '°' }
  }
  if (a.kind === 'CYL' && b.kind === 'CYL' && parallel) {
    const apart = offAxis(b.o, a)
    if (apart < 0.01) return { label: 'Wall between the two diameters', value: round3(Math.abs(a.R - b.R)), unit: 'mm' }
    return { label: 'Centre to centre', value: round3(apart), unit: 'mm' }
  }
  const [plane, cyl] = a.kind === 'PLANE' ? [a, b] : [b, a]
  if (plane.kind === 'PLANE' && cyl.kind === 'CYL' && Math.abs(dot(plane.d, cyl.d)) < 0.00001) {
    return { label: 'Centre line to face', value: round3(Math.abs(dot(sub(cyl.o, plane.o), plane.d))), unit: 'mm' }
  }
  return { label: 'Between the two points clicked', value: round3(size(sub(at[0], at[1]))), unit: 'mm' }
}

export interface Match { balloonNo: string | null; name: string; nominal: number; upper: number | null; lower: number | null; model: number; inside: boolean }

/** Drawing dimensions that give one of these sizes, and whether the model is inside their limits */
export function balloonMatches(sizes: FaceInfo['sizes'], dimensions: CamDimension[]): Match[] {
  const found: Match[] = []
  for (const d of dimensions) {
    const nominal = Number.parseFloat(d.nominal ?? '')
    if (!Number.isFinite(nominal)) continue
    const hit = sizes.find(s => s.types.includes(d.type) && Math.abs(s.value - nominal) <= 0.05)
    if (!hit) continue
    const number = (v: string | null) => { const n = Number.parseFloat(v ?? ''); return Number.isFinite(n) ? n : null }
    const upper = number(d.upper), lower = number(d.lower)
    const inside = upper !== null && lower !== null ? hit.value >= lower - 0.0005 && hit.value <= upper + 0.0005 : Math.abs(hit.value - nominal) < 0.0005
    found.push({ balloonNo: d.balloonNo, name: d.name, nominal, upper, lower, model: hit.value, inside })
  }
  return found
}

export interface Check { balloonNo: string | null; name: string; type: string; nominal: number; face: number | null; model: number | null; inside: boolean }

/** Every diameter and radius on the drawing, against the nearest one in the model */
export function checkDrawing(faces: CamFace[], dimensions: CamDimension[]): Check[] {
  const sizes = faces.flatMap((f, face) => describeFace(f).sizes.map(s => ({ ...s, face })))
  return dimensions.filter(d => d.type === 'DIAMETER' || d.type === 'RADIUS').flatMap((d): Check[] => {
    const nominal = Number.parseFloat(d.nominal ?? '')
    if (!Number.isFinite(nominal)) return []
    const near = sizes.filter(s => s.types.includes(d.type) && Math.abs(s.value - nominal) <= 0.5)
      .sort((a, b) => Math.abs(a.value - nominal) - Math.abs(b.value - nominal))[0]
    const match = near && balloonMatches([near], [d])[0]
    return [{ balloonNo: d.balloonNo, name: d.name, type: d.type, nominal, face: near?.face ?? null, model: near?.value ?? null, inside: !!match?.inside }]
  }).sort((a, b) => Number(a.balloonNo ?? 1e9) - Number(b.balloonNo ?? 1e9))
}
