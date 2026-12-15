// Builds small STEP files with exactly known sizes, the way CAD programs write solids (faces, surfaces, edges).
// The axis is Z. Used by the CAM tests.
type P = [number, number, number]

export function stepWriter() {
  const lines: string[] = []
  const add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const n = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v))
  const point = (p: P) => add(`CARTESIAN_POINT('',(${p.map(n).join(',')}))`)
  const dir = (p: P) => add(`DIRECTION('',(${p.map(n).join(',')}))`)
  const place = (o: P, z: P = [0, 0, 1]) => add(`AXIS2_PLACEMENT_3D('',${point(o)},${dir(z)},${dir([1, 0, 0])})`)
  const vertex = (p: P) => add(`VERTEX_POINT('',${point(p)})`)
  const faces: string[] = []

  /** A full circle about the Z direction, as one closed edge or as two halves (both are common) */
  const circle = (cx: number, cy: number, z: number, r: number, halves = false) => {
    const curve = add(`CIRCLE('',${place([cx, cy, z])},${n(r)})`)
    const a = vertex([cx + r, cy, z])
    if (!halves) return [add(`EDGE_CURVE('',${a},${a},${curve},.T.)`)]
    const b = vertex([cx - r, cy, z])
    return [add(`EDGE_CURVE('',${a},${b},${curve},.T.)`), add(`EDGE_CURVE('',${b},${a},${curve},.T.)`)]
  }
  const face = (surface: string, loops: string[][], same = true) => {
    const bounds = loops.map(edges => {
      const oriented = edges.map(e => add(`ORIENTED_EDGE('',*,*,${e},.T.)`))
      return add(`FACE_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`)
    })
    faces.push(add(`ADVANCED_FACE('',(${bounds.join(',')}),${surface},${same ? '.T.' : '.F.'})`))
  }

  const api = {
    cylinder: (z1: number, z2: number, r: number, outside: boolean, at: [number, number] = [0, 0], halves = false) =>
      face(add(`CYLINDRICAL_SURFACE('',${place([at[0], at[1], z1])},${n(r)})`), [circle(at[0], at[1], z1, r, halves), circle(at[0], at[1], z2, r, halves)], outside),
    cone: (z1: number, r1: number, z2: number, r2: number, outside: boolean, at: [number, number] = [0, 0]) => {
      const axis: P = r2 > r1 ? [0, 0, 1] : [0, 0, -1]
      const surface = add(`CONICAL_SURFACE('',${place([at[0], at[1], z1], axis)},${n(r1)},${Math.atan(Math.abs((r2 - r1) / (z2 - z1)))})`)
      face(surface, [...(r1 > 0 ? [circle(at[0], at[1], z1, r1)] : []), ...(r2 > 0 ? [circle(at[0], at[1], z2, r2)] : [])], outside)
    },
    /** A radius: torus about Z with its tube centre at (zc, rc), running between the two end circles */
    fillet: (zc: number, rc: number, R: number, from: [number, number], to: [number, number]) =>
      face(add(`TOROIDAL_SURFACE('',${place([0, 0, zc])},${n(rc)},${n(R)})`), [circle(0, 0, from[0], from[1]), circle(0, 0, to[0], to[1])]),
    /** A flat face at z bounded by circles [cx, cy, r] */
    disc: (z: number, circles: [number, number, number][], up = true) =>
      face(add(`PLANE('',${place([0, 0, z])})`), circles.map(([x, y, r]) => circle(x, y, z, r)), up),
    text: () => {
      const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`)
      add(`MANIFOLD_SOLID_BREP('',${shell})`)
      add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
      add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))')
      return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
    },
  }
  return api
}

/**
 * A flange, 60 long: Ø60 spigot (z 0-20), Ø100 flange (20-35), Ø50 hub (35-60) with a 2 × 45° chamfer; bore Ø24
 * with a Ø36 counterbore from z 30; four Ø8 holes through the flange on Ø80 and one blind Ø6.5 × 10 hole.
 */
export function flange() {
  const s = stepWriter()
  s.cylinder(0, 20, 30, true, [0, 0], true)
  s.cylinder(20, 35, 50, true)
  s.cylinder(35, 58, 25, true)
  s.cone(58, 25, 60, 23, true)
  s.cylinder(0, 30, 12, false)
  s.cylinder(30, 60, 18, false, [0, 0], true)
  const holes: [number, number][] = [[40, 0], [0, 40], [-40, 0], [0, -40]]
  for (const at of holes) s.cylinder(20, 35, 4, false, at)
  s.cylinder(25, 35, 3.25, false, [28.284, 28.284])
  s.cone(23.047, 0, 25, 3.25, false, [28.284, 28.284])
  s.disc(0, [[0, 0, 30], [0, 0, 12]], false)
  s.disc(20, [[0, 0, 50], [0, 0, 30], ...holes.map(([x, y]) => [x, y, 4] as [number, number, number])], false)
  s.disc(30, [[0, 0, 18], [0, 0, 12]])
  s.disc(35, [[0, 0, 50], [0, 0, 25], [28.284, 28.284, 3.25], ...holes.map(([x, y]) => [x, y, 4] as [number, number, number])])
  s.disc(60, [[0, 0, 23], [0, 0, 18]])
  return s.text()
}

/** A solid stepped shaft: Ø40 with an R2 fillet into a Ø60 collar that has an R3 rounded corner */
export function radiusShaft() {
  const s = stepWriter()
  s.cylinder(0, 28, 20, true)
  s.fillet(28, 22, 2, [28, 20], [30, 22])
  s.disc(30, [[0, 0, 30], [0, 0, 22]])
  s.cylinder(30, 45, 30, true)
  s.fillet(45, 27, 3, [45, 30], [48, 27])
  s.disc(48, [[0, 0, 27]])
  s.disc(0, [[0, 0, 20]], false)
  return s.text()
}

/** Ø100 × 20 disc, 2 × 45° chamfers on both outside edges, Ø30 bore with 1 × 45° chamfers on both ends */
export function chamferDisc() {
  const s = stepWriter()
  s.cone(0, 48, 2, 50, true)
  s.cylinder(2, 18, 50, true)
  s.cone(18, 50, 20, 48, true)
  s.cone(0, 16, 1, 15, false)
  s.cylinder(1, 19, 15, false)
  s.cone(19, 15, 20, 16, false)
  s.disc(0, [[0, 0, 48], [0, 0, 16]], false)
  s.disc(20, [[0, 0, 48], [0, 0, 16]])
  return s.text()
}

/** Shaft Ø40 with a groove whose far side is an R8 sweep up to Ø46, then a Ø50 collar */
export function groovedShaft() {
  const s = stepWriter()
  s.cylinder(0, 10, 20, true)
  s.disc(10, [[0, 0, 20], [0, 0, 15]])
  s.cylinder(10, 15, 15, true)
  s.fillet(15, 23, 8, [15, 15], [23, 23])
  s.disc(23, [[0, 0, 25], [0, 0, 23]], false)
  s.cylinder(23, 33, 25, true)
  s.disc(0, [[0, 0, 20]], false)
  s.disc(33, [[0, 0, 25]])
  return s.text()
}

/** Two Ø100 flanges on a Ø40 neck; one Ø6 hole through the flange at the bottom end */
export function spool() {
  const s = stepWriter()
  s.cylinder(0, 5, 50, true)
  s.cylinder(5, 25, 20, true)
  s.cylinder(25, 30, 50, true)
  s.cylinder(0, 5, 3, false, [35, 0])
  s.disc(0, [[0, 0, 50], [35, 0, 3]], false)
  s.disc(5, [[0, 0, 50], [0, 0, 20], [35, 0, 3]])
  s.disc(25, [[0, 0, 50], [0, 0, 20]], false)
  s.disc(30, [[0, 0, 50]])
  return s.text()
}

/** Ø100 × 20 disc with a Ø6.5 through hole counterbored Ø11 × 6, and an Ø8 bore on the axis */
export function counterbored() {
  const s = stepWriter()
  s.cylinder(0, 20, 50, true)
  s.cylinder(0, 20, 4, false)
  s.cylinder(0, 14, 3.25, false, [35, 0])
  s.cylinder(14, 20, 5.5, false, [35, 0])
  s.disc(0, [[0, 0, 50], [0, 0, 4], [35, 0, 3.25]], false)
  s.disc(14, [[35, 0, 5.5], [35, 0, 3.25]])
  s.disc(20, [[0, 0, 50], [0, 0, 4], [35, 0, 5.5]])
  return s.text()
}

/** Ø100 × 20 disc with a Ø6 hole countersunk at the top and a Ø6.5 hole counterbored at the bottom */
export function sunkHoles() {
  const s = stepWriter()
  s.cylinder(0, 20, 50, true)
  s.cylinder(0, 18, 3, false, [30, 0])
  s.cone(18, 3, 20, 5, false, [30, 0])
  s.cylinder(0, 6, 5.5, false, [-30, 0])
  s.cylinder(6, 20, 3.25, false, [-30, 0])
  s.disc(0, [[0, 0, 50], [30, 0, 3], [-30, 0, 5.5]], false)
  s.disc(6, [[-30, 0, 5.5], [-30, 0, 3.25]], false)
  s.disc(20, [[0, 0, 50], [30, 0, 5], [-30, 0, 3.25]])
  return s.text()
}

/**
 * A screw, 60 long: Ø50 collar (z 0-20) with a 4 wide seal groove to Ø44 (z 8-12), a 5 wide relief to Ø20
 * (z 20-25), and an M24 x 2 diameter (z 25-58) with a 2 mm chamfer at the end.
 */
export function screw() {
  const s = stepWriter()
  s.cylinder(0, 8, 25, true)
  s.cylinder(8, 12, 22, true)
  s.cylinder(12, 20, 25, true)
  s.cylinder(20, 25, 10, true)
  s.cylinder(25, 58, 12, true)
  s.cone(58, 12, 60, 10, true)
  s.disc(0, [[0, 0, 25]], false)
  s.disc(60, [[0, 0, 10]])
  return s.text()
}

/** Ø60 × 40 with a blind Ø30 × 20 bore from the bottom face only */
export function blindFromB() {
  const s = stepWriter()
  s.cylinder(0, 40, 30, true)
  s.cylinder(0, 20, 15, false)
  s.disc(0, [[0, 0, 30], [0, 0, 15]], false)
  s.disc(20, [[0, 0, 15]], false)
  s.disc(40, [[0, 0, 30]])
  return s.text()
}

/* ── Blocks with pockets: edges are shared between the faces that meet, as CAD writes them ──────── */

/** A corner of an outline; with `arc`, the way from here to the next corner is round (about c) */
export interface Corner { at: [number, number]; arc?: { c: [number, number]; ccw: boolean } }
type Edge = { id: string; forward: boolean }
type Way = { from: P; to: P; arc?: { c: [number, number]; ccw: boolean } }

function solidWriter() {
  const lines: string[] = []
  const add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const n = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v))
  const point = (p: P) => add(`CARTESIAN_POINT('',(${p.map(n).join(',')}))`)
  const dir = (p: P) => add(`DIRECTION('',(${p.map(n).join(',')}))`)
  const place = (o: P, z: P = [0, 0, 1]) => add(`AXIS2_PLACEMENT_3D('',${point(o)},${dir(z)},${dir(Math.abs(z[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0])})`)
  const vertices = new Map<string, string>()
  const vertex = (p: P) => vertices.get(p.join()) ?? vertices.set(p.join(), add(`VERTEX_POINT('',${point(p)})`)).get(p.join())!
  const edges = new Map<string, string>()
  const faces: string[] = []

  const edge = ({ from, to, arc }: Way): Edge => {
    // An arc is stored the way its circle runs: counter clockwise about +Z
    const forward = arc ? arc.ccw : from.join() < to.join()
    const [a, b] = forward ? [from, to] : [to, from]
    const key = `${a.join()}|${b.join()}|${arc?.c.join() ?? ''}`
    let id = edges.get(key)
    if (!id) {
      const curve = arc
        ? add(`CIRCLE('',${place([arc.c[0], arc.c[1], a[2]])},${n(Math.hypot(a[0] - arc.c[0], a[1] - arc.c[1]))})`)
        : add(`LINE('',${point(a)},${add(`VECTOR('',${dir([b[0] - a[0], b[1] - a[1], b[2] - a[2]])},1.)`)})`)
      id = add(`EDGE_CURVE('',${vertex(a)},${vertex(b)},${curve},.T.)`)
      edges.set(key, id)
    }
    return { id, forward }
  }
  const face = (surface: string, loops: Way[][], same: boolean) => {
    const bounds = loops.map(loop => {
      const oriented = loop.map(edge).map(e => add(`ORIENTED_EDGE('',*,*,${e.id},.${e.forward ? 'T' : 'F'}.)`))
      return add(`FACE_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`)
    })
    faces.push(add(`ADVANCED_FACE('',(${bounds.join(',')}),${surface},${same ? '.T.' : '.F.'})`))
  }
  const ring = (corners: Corner[], z: number): Way[] => corners.map((c, i) => {
    const next = corners[(i + 1) % corners.length]
    return { from: [c.at[0], c.at[1], z], to: [next.at[0], next.at[1], z], arc: c.arc }
  })
  /** The upright faces between two heights under an outline that has the space to remove on its left */
  const walls = (corners: Corner[], low: number, high: number, count = corners.length) => {
    for (const [i, bottom] of ring(corners, low).slice(0, count).entries()) {
      const top = ring(corners, high)[i]
      const back: Way = { from: top.to, to: top.from, arc: top.arc && { c: top.arc.c, ccw: !top.arc.ccw } }
      const loop: Way[] = [bottom, { from: bottom.to, to: top.to }, back, { from: top.from, to: bottom.from }]
      if (bottom.arc) face(add(`CYLINDRICAL_SURFACE('',${place([bottom.arc.c[0], bottom.arc.c[1], low])},${n(Math.hypot(bottom.from[0] - bottom.arc.c[0], bottom.from[1] - bottom.arc.c[1]))})`), [loop], !bottom.arc.ccw)
      else {
        const dx = bottom.to[0] - bottom.from[0], dy = bottom.to[1] - bottom.from[1], l = Math.hypot(dx, dy)
        face(add(`PLANE('',${place(bottom.from, [-dy / l, dx / l, 0])})`), [loop], true)
      }
    }
  }
  const flat = (z: number, loops: Corner[][], up: boolean) => face(add(`PLANE('',${place([0, 0, z])})`), loops.map(l => ring(l, z)), up)
  const side = (from: [number, number], to: [number, number], normal: P, heights: [number, number][]) => {
    const pts: P[] = [[from[0], from[1], 0], [to[0], to[1], 0], ...heights.map(([x, z]): P => (normal[1] ? [x, from[1], z] : [from[0], x, z]))]
    face(add(`PLANE('',${place(pts[0], normal)})`), [pts.map((p, i) => ({ from: p, to: pts[(i + 1) % pts.length] }))], true)
  }
  const text = () => {
    const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`)
    add(`MANIFOLD_SOLID_BREP('',${shell})`)
    add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
    return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
  }
  return { walls, flat, side, text }
}

export const rect = (x1: number, y1: number, x2: number, y2: number): Corner[] => [{ at: [x1, y1] }, { at: [x2, y1] }, { at: [x2, y2] }, { at: [x1, y2] }]
export const roundRect = (x1: number, y1: number, x2: number, y2: number, r: number): Corner[] => [
  { at: [x1 + r, y1] }, { at: [x2 - r, y1], arc: { c: [x2 - r, y1 + r], ccw: true } }, { at: [x2, y1 + r] }, { at: [x2, y2 - r], arc: { c: [x2 - r, y2 - r], ccw: true } },
  { at: [x2 - r, y2] }, { at: [x1 + r, y2], arc: { c: [x1 + r, y2 - r], ccw: true } }, { at: [x1, y2 - r] }, { at: [x1, y1 + r], arc: { c: [x1 + r, y1 + r], ccw: true } },
]
export const obround = (x1: number, x2: number, y: number, r: number): Corner[] => [
  { at: [x1, y - r] }, { at: [x2, y - r], arc: { c: [x2, y], ccw: true } }, { at: [x2, y + r] }, { at: [x1, y + r], arc: { c: [x1, y], ccw: true } },
]
const clockwise = (corners: Corner[]): Corner[] => corners.map((_, i) => {
  const from = corners[(corners.length - i) % corners.length], before = corners[(corners.length - i - 1) % corners.length]
  return { at: from.at, arc: before.arc && { c: before.arc.c, ccw: !before.arc.ccw } }
})

/** A 100 × 60 × 20 block with blind pockets (with islands) and through openings cut into its top */
export function block(pockets: { outline: Corner[]; floor: number; islands?: Corner[][] }[], through: Corner[][] = []) {
  const s = solidWriter()
  for (const p of pockets) {
    s.walls(p.outline, p.floor, 20)
    for (const island of p.islands ?? []) { s.walls(clockwise(island), p.floor, 20); s.flat(20, [island], true) }
    s.flat(p.floor, [p.outline, ...(p.islands ?? []).map(clockwise)], true)
  }
  for (const t of through) s.walls(t, 0, 20)
  s.flat(20, [rect(0, 0, 100, 60), ...pockets.map(p => p.outline), ...through], true)
  s.flat(0, [rect(0, 0, 100, 60), ...through], false)
  s.side([0, 0], [100, 0], [0, -1, 0], [[100, 20], [0, 20]])
  s.side([100, 0], [100, 60], [1, 0, 0], [[60, 20], [0, 20]])
  s.side([100, 60], [0, 60], [0, 1, 0], [[0, 20], [100, 20]])
  s.side([0, 60], [0, 0], [-1, 0, 0], [[0, 20], [60, 20]])
  return s.text()
}

/** The same block with its right end stepped down to half height: open on three sides */
export function stepped() {
  const s = solidWriter()
  s.flat(20, [rect(0, 0, 60, 60)], true)
  s.flat(10, [rect(60, 0, 100, 60)], true)
  s.walls([{ at: [60, 60] }, { at: [60, 0] }], 10, 20, 1)
  s.flat(0, [rect(0, 0, 100, 60)], false)
  s.side([0, 0], [100, 0], [0, -1, 0], [[100, 10], [60, 10], [60, 20], [0, 20]])
  s.side([100, 0], [100, 60], [1, 0, 0], [[60, 10], [0, 10]])
  s.side([100, 60], [0, 60], [0, 1, 0], [[0, 20], [60, 20], [60, 10], [100, 10]])
  s.side([0, 60], [0, 0], [-1, 0, 0], [[0, 20], [60, 20]])
  return s.text()
}

/** A 100 × 60 plate, 10 thick, with a 30 × 20 boss standing 10 high in the middle of it */
export function bossPlate() {
  const s = solidWriter()
  const boss = rect(35, 20, 65, 40)
  s.walls(clockwise(boss), 10, 20)
  s.flat(20, [boss], true)
  s.flat(10, [rect(0, 0, 100, 60), clockwise(boss)], true)
  s.flat(0, [rect(0, 0, 100, 60)], false)
  s.side([0, 0], [100, 0], [0, -1, 0], [[100, 10], [0, 10]])
  s.side([100, 0], [100, 60], [1, 0, 0], [[60, 10], [0, 10]])
  s.side([100, 60], [0, 60], [0, 1, 0], [[0, 10], [100, 10]])
  s.side([0, 60], [0, 0], [-1, 0, 0], [[0, 10], [60, 10]])
  return s.text()
}

/** A ring 50 long: Ø40 bore 20 deep from the top with a 1 mm lead-in chamfer, then Ø30 through */
export function chamferedBore() {
  const s = stepWriter()
  s.cylinder(0, 50, 35, true)
  s.cylinder(0, 30, 15, false)
  s.cylinder(30, 49, 20, false)
  s.cone(49, 20, 50, 21, false)
  s.disc(0, [[0, 0, 35], [0, 0, 15]], false)
  s.disc(30, [[0, 0, 20], [0, 0, 15]])
  s.disc(50, [[0, 0, 35], [0, 0, 21]])
  return s.text()
}
