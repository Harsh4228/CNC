// The solid's faces → what a shop machines: the turned profile (outside and bore) about the main axis, and holes.
import { across, findPockets, type Pocket } from './pockets'
import { type Face, type Solid, type V, add, cross, dot, len, mul, sub } from './step'

const TOL = 0.005

/** One meridian piece: radius r as a function of the position z along the axis (a line, or an arc) */
export interface Seg { z1: number; z2: number; r1: number; r2: number; arc?: { zc: number; rc: number; R: number; up: boolean } }
export interface Piece { z1: number; z2: number; seg: Seg }

export const rAt = (s: Seg, z: number) => s.arc
  ? s.arc.rc + (s.arc.up ? 1 : -1) * Math.sqrt(Math.max(0, s.arc.R ** 2 - (z - s.arc.zc) ** 2))
  : s.z2 === s.z1 ? s.r2 : s.r1 + (s.r2 - s.r1) * (z - s.z1) / (s.z2 - s.z1)

export interface Hole {
  dia: number
  /** Position across the machining direction */
  x: number; y: number
  /** Heights along the machining direction, from the outermost face of that side (0, negative into the part) */
  top: number; bottom: number
  through: boolean
  /** Blind with a flat bottom in the model (not a drill point) */
  flat: boolean
  /** A / B: drilled along the main axis from that end · R: radial or angled (needs a rotary / second setup) */
  side: 'A' | 'B' | 'R'
  angle: number | null
  note: string | null
  /** A chamfer or countersink right at the drilled end: its diameter at the face and its included angle (degrees) */
  csink?: { dia: number; angle: number }
}

export interface PartFeatures {
  turned: boolean
  /** Size of the part along the axis */
  length: number
  zMin: number
  zMax: number
  maxDia: number
  outer: Piece[]
  inner: Piece[]
  holes: Hole[]
  pockets: Pocket[]
  /** Size across the axis: X and Y as seen from end A */
  extent: { x: [number, number]; y: [number, number] }
  /** The part's machining frame in the model's own coordinates: origin on the main axis, direction, and X / Y across it */
  frame: { o: V; d: V; u: V; v: V }
  warnings: string[]
}

interface Axis { o: V; d: V; faces: Face[] }

const canonical = (d: V): V => {
  const first = [2, 0, 1].find(k => Math.abs(d[k]) > 1e-6) ?? 2
  return d[first] < 0 ? mul(d, -1) : d
}
const offLine = (p: V, a: Axis) => { const w = sub(p, a.o); return len(sub(w, mul(a.d, dot(w, a.d)))) }

function axesOf(faces: Face[]): Axis[] {
  const axes: Axis[] = []
  for (const f of faces) {
    if (f.kind !== 'CYL' && f.kind !== 'CONE' && f.kind !== 'TORUS') continue
    const d = canonical(f.d)
    const found = axes.find(a => Math.abs(dot(a.d, d)) > 0.99999 && offLine(f.o, a) < 0.01)
    if (found) found.faces.push(f)
    else axes.push({ o: f.o, d, faces: [f] })
  }
  return axes
}

const radiusAt = (f: Face, p: V) => f.kind === 'CONE' ? f.R + dot(sub(p, f.o), f.d) * Math.tan(f.semi) : f.R
const faceRadius = (f: Face) => f.kind === 'CONE' ? Math.max(0, ...f.pts.map(p => radiusAt(f, p))) : f.R

/** The meridian piece a face of the main axis leaves in the (z, r) half plane */
function segmentOf(f: Face, axis: Axis): Seg | null {
  const zOf = (p: V) => dot(sub(p, axis.o), axis.d)
  if (f.kind === 'CYL' || f.kind === 'CONE') {
    const zs = [...f.pts.map(zOf), ...f.circles.filter(c => offLine(c.c, axis) < 0.01).map(c => zOf(c.c))]
    if (!zs.length) return null
    const z1 = Math.min(...zs), z2 = Math.max(...zs)
    if (z2 - z1 < TOL) return null
    const r = (z: number) => Math.abs(radiusAt(f, add(axis.o, mul(axis.d, z))))
    return { z1, z2, r1: r(z1), r2: r(z2) }
  }
  if (f.kind === 'TORUS' || f.kind === 'SPHERE') {
    const zc = zOf(f.o), rc = f.kind === 'TORUS' ? f.R : 0, R = f.kind === 'TORUS' ? f.r2 : f.R
    const angles = f.pts.map(p => ({ z: zOf(p), r: offLine(p, axis) }))
      .map(p => Math.atan2(p.r - rc, p.z - zc))
    if (!angles.length || R <= 0) return null
    let a = Math.min(...angles), b = Math.max(...angles)
    // Two ends more than half a turn apart: the arc goes the short way, through ±180°
    if (b - a > Math.PI + 0.01) [a, b] = [b, a + 2 * Math.PI]
    if (b - a < 0.01) return null
    const zs = [zc + R * Math.cos(a), zc + R * Math.cos(b)]
    const z1 = Math.min(...zs), z2 = Math.max(...zs)
    if (z2 - z1 < TOL) return null
    const up = Math.sin((a + b) / 2) >= 0
    const seg: Seg = { z1, z2, r1: 0, r2: 0, arc: { zc, rc, R, up } }
    seg.r1 = rAt(seg, z1); seg.r2 = rAt(seg, z2)
    return seg
  }
  return null
}

/** The outline along z: at every position the outermost (max) or innermost (min) piece */
function envelope(segs: Seg[], pick: 'max' | 'min'): Piece[] {
  const cuts = [...new Set(segs.flatMap(s => [s.z1, s.z2]).map(z => Math.round(z * 1000) / 1000))].sort((a, b) => a - b)
  const out: Piece[] = []
  for (let i = 0; i + 1 < cuts.length; i++) {
    const z1 = cuts[i], z2 = cuts[i + 1], mid = (z1 + z2) / 2
    if (z2 - z1 < TOL) continue
    const here = segs.filter(s => s.z1 <= mid && s.z2 >= mid)
    if (!here.length) continue
    const best = here.reduce((a, b) => (pick === 'max' ? rAt(b, mid) > rAt(a, mid) : rAt(b, mid) < rAt(a, mid)) ? b : a)
    const last = out.at(-1)
    if (last && last.seg === best && Math.abs(last.z2 - z1) < TOL) last.z2 = z2
    else out.push({ z1, z2, seg: best })
  }
  return out
}

export function findFeatures(solid: Solid): PartFeatures {
  const warnings: string[] = []
  const { faces } = solid
  if (!faces.length) throw new Error('No machinable faces were found in this model. Export it as a solid in STEP AP214 or AP242.')
  if (solid.solids > 1) warnings.push(`The file has ${solid.solids} solids — export one part only, the result may mix them.`)
  if (solid.freeform) warnings.push(`${solid.freeform} free-form face(s) are not read. Check those areas; they need CAM software.`)

  const axes = axesOf(faces)
  const outward = (a: Axis) => Math.max(0, ...a.faces.filter(f => f.same && f.kind !== 'TORUS').map(faceRadius))
  const main = [...axes].sort((a, b) => outward(b) - outward(a))[0]

  // A turned part: the outermost round face of one axis is about as big as the part itself across that axis
  let turned = false
  const allPts = faces.flatMap(f => f.pts)
  if (main && outward(main) > 0) {
    const across = Math.max(...allPts.map(p => offLine(p, main)))
    turned = outward(main) >= across * 0.7
    // Near the line the reading may be wrong: a turned part with big lugs, or a block with a large round boss
    const share = outward(main) / across
    if (share >= 0.55 && share < 0.85) {
      const pct = Math.round(share * 100)
      warnings.push(turned
        ? `Read as a turned part, but its largest outside diameter (Ø${round3(2 * outward(main))}) reaches only ${pct}% of the part's size across that axis: something sticks out (lugs, flats, bosses). If it is milled from a block, the lathe code is wrong — check the route.`
        : `Read as a milled part, though a round outside face (Ø${round3(2 * outward(main))}) reaches ${pct}% of the part's size across its axis. If the part is turned first, check the model and the route.`)
    }
  }
  // Not turned: drill along the direction most holes share, from the middle of the part's outline
  const axis: Axis = turned ? main! : boxAxis(faces, allPts)
  const zOf = (p: V) => dot(sub(p, axis.o), axis.d)
  const zs = allPts.map(zOf)
  const zMin = Math.min(...zs), zMax = Math.max(...zs)

  let outer: Piece[] = [], inner: Piece[] = []
  if (turned) {
    const onAxis = [...axis.faces, ...faces.filter(f => f.kind === 'SPHERE' && offLine(f.o, axis) < 0.01)]
    const withSeg = onAxis.map(f => ({ f, s: segmentOf(f, axis) })).filter((x): x is { f: Face; s: Seg } => !!x.s)
    const straight = withSeg.filter(x => x.f.kind === 'CYL' || x.f.kind === 'CONE')
    const curved = withSeg.filter(x => x.f.kind === 'TORUS' || x.f.kind === 'SPHERE')
    const outerSegs = straight.filter(x => x.f.same).map(x => x.s)
    const innerSegs = straight.filter(x => !x.f.same).map(x => x.s)
    // A fillet belongs to the bore when an outside diameter covers the same position further out
    for (const { s } of curved) {
      const mid = (s.z1 + s.z2) / 2
      const covered = outerSegs.some(o => o.z1 <= mid && o.z2 >= mid && rAt(o, mid) > rAt(s, mid) + TOL)
      ;(covered ? innerSegs : outerSegs).push(s)
    }
    outer = envelope(outerSegs, 'max')
    inner = envelope(innerSegs, 'min')
    for (let i = 1; i < outer.length; i++) {
      if (outer[i].z1 - outer[i - 1].z2 > 0.05) warnings.push(`The outside profile has a gap at ${(outer[i - 1].z2 - zMax).toFixed(2)} to ${(outer[i].z1 - zMax).toFixed(2)} from end A — check that area on the drawing.`)
    }
    if (!outer.length) turned = false
  }

  if (turned && (outer[0].z1 - zMin > 0.05 || zMax - outer.at(-1)!.z2 > 0.05)) warnings.push('Something sticks out past the turned end faces (a boss or lug). The lathe code would cut it — check before using it.')

  // Is there metal above a hole's mouth, so a tool cannot come from that end?
  const covered = (mouth: number, r: number, dir: 1 | -1, drillR: number) => turned && outer.some(p => {
    const from = Math.max(p.z1, dir > 0 ? mouth + 0.05 : zMin), to = Math.min(p.z2, dir > 0 ? zMax : mouth - 0.05)
    if (to - from < 0.01) return false
    const mid = (from + to) / 2
    const bore = inner.find(x => x.z1 <= mid && x.z2 >= mid)
    return rAt(p.seg, mid) > r - drillR + 0.05 && (!bore || rAt(bore.seg, mid) < r + drillR - 0.05)
  })

  const milled = findPockets(solid, { o: axis.o, d: axis.d, zMin, zMax }, turned)
  warnings.push(...milled.warnings)
  const found = findHoles(faces.filter(f => !milled.walls.has(f)), axis, turned, zMin, zMax, covered, warnings)
  const holes = fromTheNearSide(found, zMax - zMin)
  const { u, v } = across(axis.d)
  const range = (d: V): [number, number] => { const all = allPts.map(p => dot(sub(p, axis.o), d)); return [round3(Math.min(...all)), round3(Math.max(...all))] }
  const maxDia = turned ? 2 * Math.max(...outer.flatMap(p => [rAt(p.seg, p.z1), rAt(p.seg, p.z2), rAt(p.seg, (p.z1 + p.z2) / 2)])) : 0
  return { turned, length: zMax - zMin, zMin, zMax, maxDia, outer, inner, holes, pockets: milled.pockets, extent: { x: range(u), y: range(v) }, frame: { o: axis.o, d: axis.d, u, v }, warnings }
}

function boxAxis(faces: Face[], pts: V[]): Axis {
  const directions: { d: V; n: number }[] = []
  for (const f of faces.filter(x => x.kind === 'CYL' && !x.same)) {
    const d = canonical(f.d)
    const found = directions.find(x => Math.abs(dot(x.d, d)) > 0.99999)
    if (found) found.n++
    else directions.push({ d, n: 1 })
  }
  const d = directions.sort((a, b) => b.n - a.n)[0]?.d ?? largestFlat(faces) ?? [0, 0, 1]
  const o = [0, 1, 2].map(k => (Math.min(...pts.map(p => p[k])) + Math.max(...pts.map(p => p[k]))) / 2) as V
  return { o, d, faces: [] }
}

function largestFlat(faces: Face[]): V | undefined {
  const spread = (f: Face) => [0, 1, 2].map(k => Math.max(...f.pts.map(p => p[k])) - Math.min(...f.pts.map(p => p[k]))).sort((a, b) => b - a)
  const best = faces.filter(f => f.kind === 'PLANE' && f.pts.length > 1).map(f => ({ d: f.d, size: spread(f)[0] * spread(f)[1] })).sort((a, b) => b.size - a.size)[0]
  return best && canonical(best.d)
}

/**
 * A through hole is drilled from the end where the drill meets it first: from the other one it would start deep
 * inside the part's outline (under a spigot or a boss). Only when that end is drilled anyway (no extra setup is
 * made for it), and never for a hole that shares its centre with another.
 */
function fromTheNearSide(holes: Hole[], length: number): Hole[] {
  const shared = (h: Hole) => holes.some(o => o !== h && o.side !== 'R' && h.side !== 'R' && Math.abs(o.x - h.x) < 0.02 && Math.abs(o.y - (o.side === h.side ? h.y : -h.y)) < 0.02)
  return holes.map((h) => {
    if (h.side === 'R' || !h.through || h.note || shared(h)) return h
    if (!holes.some(o => o.side !== 'R' && o.side !== h.side && !o.through)) return h
    // Heights are measured from each end's outermost face
    const top = round3(-length - h.bottom), bottom = round3(-length - h.top)
    return Math.abs(top) < Math.abs(h.top) - 0.01 ? { ...h, side: h.side === 'A' ? 'B' : 'A', y: round3(-h.y) || 0, top, bottom } : h
  })
}

type Covered = (mouth: number, r: number, dir: 1 | -1, drillR: number) => boolean

/** One diameter (or one chamfer) on a hole's centre line, with where it starts and ends along the drilling direction */
interface Step { lo: number; hi: number; r: number; cone: boolean; /** A cone's half angle, radians */ semi?: number }

/** From one end of a hole outward through the coaxial chamfers and bigger diameters that open it up */
function mouthOf(end: number, R: number, dir: 1 | -1, steps: Step[]) {
  let mouth = end, face = end
  const passed: Step[] = []
  for (;;) {
    const next = steps.find(x => !passed.includes(x) && x.r >= R - 0.01
      && Math.abs((dir > 0 ? x.lo : x.hi) - mouth) < 0.05 && dir * ((dir > 0 ? x.hi : x.lo) - mouth) > 0.01)
    if (!next) return { mouth, face, passed }
    const beyond = dir > 0 ? next.hi : next.lo
    if (next.cone && face === mouth) face = beyond
    mouth = beyond
    passed.push(next)
  }
}

function findHoles(faces: Face[], main: Axis, turned: boolean, zMin: number, zMax: number, covered: Covered, warnings: string[]): Hole[] {
  const onMain = (f: Face) => turned && Math.abs(dot(canonical(f.d), main.d)) > 0.99999 && offLine(f.o, main) < 0.01
  const bores = faces.filter(f => f.kind === 'CYL' && !f.same && !onMain(f))
  const chamfers = faces.filter(f => f.kind === 'CONE' && !f.same && !onMain(f))
  const groups: { axis: Axis; R: number }[] = []
  for (const f of bores) {
    const d = canonical(f.d)
    const found = groups.find(g => Math.abs(g.R - f.R) < 0.01 && Math.abs(dot(g.axis.d, d)) > 0.99999 && offLine(f.o, g.axis) < 0.01)
    if (found) found.axis.faces.push(f)
    else groups.push({ axis: { o: f.o, d, faces: [f] }, R: f.R })
  }

  // Frame across the main axis: X and Y as seen from end A
  const { u, v } = across(main.d)

  const holes: Hole[] = []
  const counterbores = new Set<string>()
  const keyOf = (w: V, R: number) => `${round3(dot(w, u))},${round3(dot(w, v))},${round3(R)}`
  let partial = 0, chamfered = 0, farChamfer = 0, explained = 0
  for (const { axis, R } of groups) {
    const tOf = (p: V) => dot(sub(p, axis.o), axis.d)
    // Full circle at one end at least, else it is the rounded end of a slot or pocket
    const byEnd = new Map<number, number>()
    for (const f of axis.faces) for (const c of f.circles) {
      if (Math.abs(c.r - R) < 0.01 && offLine(c.c, axis) < 0.01) {
        const key = Math.round(tOf(c.c) * 100)
        byEnd.set(key, (byEnd.get(key) ?? 0) + c.sweep)
      }
    }
    const cylinderSurface = axis.faces.length >= 2 || axis.faces.some(f => f.pts.length >= 4)
    if (![...byEnd.values()].some(x => x > 2 * Math.PI - 0.1) && !(byEnd.size === 0 && cylinderSurface)) { partial++; continue }
    const ts = axis.faces.flatMap(f => f.pts.map(tOf))
    const t1 = Math.min(...ts), t2 = Math.max(...ts)

    // A closed end: a flat disc of the hole's size, or a drill point
    const closedAt = (t: number): 'FLAT' | 'POINT' | null => {
      for (const f of faces) {
        if (f.kind === 'PLANE' && f.loops === 1 && f.circles.length > 0 && f.circles.every(c => Math.abs(c.r - R) < 0.01 && offLine(c.c, axis) < 0.01 && Math.abs(tOf(c.c) - t) < 0.01)) return 'FLAT'
        if (f.kind === 'CONE' && f.loops === 1 && offLine(f.o, axis) < 0.01 && Math.abs(dot(f.d, axis.d)) > 0.99999) {
          const rs = f.pts.map(p => ({ t: tOf(p), r: offLine(p, axis) }))
          if (rs.some(p => Math.abs(p.t - t) < 0.01 && Math.abs(p.r - R) < 0.01) && rs.every(p => p.r <= R + 0.01)) return 'POINT'
        }
      }
      return null
    }
    const closed1 = closedAt(t1), closed2 = closedAt(t2)
    const parallel = Math.abs(dot(axis.d, main.d)) > 0.99999
    let side: Hole['side'] = 'R'
    let top = 0, bottom = -(t2 - t1), x: number, y: number, angle: number | null = null, note: string | null = null
    let csink: Hole['csink']
    const w = sub(add(axis.o, mul(axis.d, (t1 + t2) / 2)), main.o)
    if (parallel) {
      // Positions of the two ends along the main axis
      const zOf = (p: V) => dot(sub(p, main.o), main.d)
      const za = zOf(add(axis.o, mul(axis.d, t1))), zb = zOf(add(axis.o, mul(axis.d, t2)))
      const lo = Math.min(za, zb), hi = Math.max(za, zb)
      const closedLow = za < zb ? closed1 : closed2, closedHigh = za < zb ? closed2 : closed1
      const sameLine = (f: Face) => offLine(f.o, axis) < 0.01 && Math.abs(dot(f.d, axis.d)) > 0.99999
      const step = (fs: Face[], r: number, cone: boolean): Step => {
        const zs = fs.flatMap(f => f.pts.map(zOf))
        return { lo: Math.min(...zs), hi: Math.max(...zs), r, cone, ...(cone && { semi: fs[0].semi }) }
      }
      const steps = [
        ...groups.filter(g => g.axis !== axis && sameLine(g.axis.faces[0])).map(g => step(g.axis.faces, g.R, false)),
        ...chamfers.filter(sameLine).map(f => step([f], Math.max(...f.pts.map(p => offLine(p, axis))), true)),
      ]
      const up = mouthOf(hi, R, 1, steps), down = mouthOf(lo, R, -1, steps)
      for (const bigger of [...up.passed, ...down.passed]) if (!bigger.cone && bigger.r > R + 0.05) counterbores.add(keyOf(w, bigger.r))
      if (up.face !== hi || down.face !== lo) chamfered++

      // Drilled from the open end, from the counterbored one when there is a counterbore
      const r = len(sub(w, mul(main.d, dot(w, main.d))))
      const openA = !closedHigh && !covered(up.mouth, r, 1, R), openB = !closedLow && !covered(down.mouth, r, -1, R)
      x = dot(w, u)
      y = dot(w, v)
      if (openA || openB) {
        const boredBelow = down.passed.some(p => !p.cone && p.r > R + 0.05)
        side = openB && (boredBelow || !openA) ? 'B' : 'A'
        top = side === 'A' ? up.face - zMax : zMin - down.face
        bottom = side === 'A' ? lo - zMax : zMin - hi
        if (side === 'B') y = -y
        // A cone right at the drilled end (no bigger diameter before it): the hole's chamfer or countersink
        const first = (side === 'A' ? up : down).passed[0]
        if (first?.cone && first.semi !== undefined) csink = { dia: round3(2 * first.r), angle: Math.round(2 * first.semi * 1800 / Math.PI) / 10 }
        // A chamfer at the far end of a through hole needs a back-chamfer tool or the part turned over
        const far = (side === 'A' ? down : up).passed.some(p => p.cone)
        if (far) farChamfer++
        if (far || csink) explained++
      } else {
        bottom = -(hi - lo)
        note = 'Metal is in the way from both ends — needs another set-up or a long reach tool'
      }
    } else if (turned && Math.abs(dot(axis.d, main.d)) < 1e-4 && Math.abs(dot(sub(axis.o, main.o), cross(main.d, axis.d))) < 0.05) {
      // A radial hole: drilled from outside at its angle round the part. One that crosses the bore is two holes, 180° apart.
      const rho0 = dot(sub(axis.o, main.o), axis.d)
      const reach = axis.faces.map((f) => { const t = f.pts.map(tOf); return { lo: Math.min(...t), hi: Math.max(...t) } })
      const sides = [1, -1].flatMap((sign) => {
        const mine = reach.filter(r => sign * (rho0 + (r.lo + r.hi) / 2) >= 0)
        if (!mine.length) return []
        const rs = mine.flatMap(r => [sign * (rho0 + r.lo), sign * (rho0 + r.hi)])
        return [{ sign, outer: Math.max(...rs), inner: Math.min(...rs) }]
      })
      const x0 = dot(sub(axis.o, main.o), main.d) - zMax
      for (const e of sides) {
        const dir = mul(axis.d, e.sign)
        const capped = closedAt(e.sign * e.inner - rho0)
        holes.push({
          dia: round3(2 * R), x: round3(x0), y: round3(e.outer), top: 0, bottom: round3(-(e.outer - e.inner)), through: !capped, flat: capped === 'FLAT',
          side: 'R', angle: Math.round(Math.atan2(dot(dir, v), dot(dir, u)) * 1800 / Math.PI) / 10, note: null,
        })
      }
      continue
    } else {
      x = dot(w, main.d) - zMax
      y = len(sub(w, mul(main.d, dot(w, main.d))))
      angle = Math.round(Math.atan2(dot(w, v), dot(w, u)) * 1800 / Math.PI) / 10
      note = 'Angled hole: not drilled by this program'
    }
    holes.push({ dia: round3(2 * R), x: round3(x), y: round3(y), top: round3(top), bottom: round3(bottom), through: !closed1 && !closed2, flat: closed1 === 'FLAT' || closed2 === 'FLAT', side, angle, note, ...(csink && { csink }) })
  }
  if (partial) warnings.push(`${partial} partly round face group(s) are not drilled or milled: check them on the drawing.`)
  // 90° chamfers and countersinks at the drilled end are cut by the VMC program (mill.ts); the others are said
  const odd = holes.filter(h => h.csink && Math.abs(h.csink.angle - 90) > 1)
  if (odd.length) warnings.push(`${odd.length} hole(s) have a countersink of another angle than 90° (${[...new Set(odd.map(h => `${h.csink!.angle}°`))].join(', ')}): it is not in the program. Countersink them with a tool of that angle.`)
  if (farChamfer) warnings.push(`${farChamfer} hole(s) have a chamfer at their far end: it is not in the program (a back-chamfer tool, or turn the part over).`)
  const unplaced = chamfered - explained
  if (unplaced > 0) warnings.push(`${unplaced} hole(s) have a chamfer or countersink in the model that is not in the program: check them on the drawing.`)
  // A diameter that opens up a smaller hole is not drilled
  for (const h of holes) {
    const yA = h.side === 'B' ? -h.y : h.y
    if (h.side === 'R' || !counterbores.has(`${h.x},${round3(yA)},${round3(h.dia / 2)}`)) continue
    const under = holes.filter(o => o !== h && Math.abs(o.x - h.x) < 0.02 && Math.abs((o.side === 'B' ? -o.y : o.y) - yA) < 0.02 && o.dia < h.dia)
    h.note = `Counterbore over Ø${Math.min(...under.map(o => o.dia))} — milled, not drilled`
    h.through = false
  }
  return holes.sort((a, b) => a.side.localeCompare(b.side) || a.dia - b.dia || Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x))
}

export const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0
