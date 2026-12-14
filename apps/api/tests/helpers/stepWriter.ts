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
    disc: (z: number, circles: [number, number, number][]) =>
      face(add(`PLANE('',${place([0, 0, z])})`), circles.map(([x, y, r]) => circle(x, y, z, r))),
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
  s.disc(0, [[0, 0, 30], [0, 0, 12]])
  s.disc(20, [[0, 0, 50], [0, 0, 30], ...holes.map(([x, y]) => [x, y, 4] as [number, number, number])])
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
  s.disc(0, [[0, 0, 20]])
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
  s.disc(0, [[0, 0, 48], [0, 0, 16]])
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
  s.disc(23, [[0, 0, 25], [0, 0, 23]])
  s.cylinder(23, 33, 25, true)
  s.disc(0, [[0, 0, 20]])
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
  s.disc(0, [[0, 0, 50], [35, 0, 3]])
  s.disc(5, [[0, 0, 50], [0, 0, 20], [35, 0, 3]])
  s.disc(25, [[0, 0, 50], [0, 0, 20]])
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
  s.disc(0, [[0, 0, 50], [0, 0, 4], [35, 0, 3.25]])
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
  s.disc(0, [[0, 0, 50], [30, 0, 3], [-30, 0, 5.5]])
  s.disc(6, [[-30, 0, 5.5], [-30, 0, 3.25]])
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
  s.disc(0, [[0, 0, 25]])
  s.disc(60, [[0, 0, 10]])
  return s.text()
}

/** Ø60 × 40 with a blind Ø30 × 20 bore from the bottom face only */
export function blindFromB() {
  const s = stepWriter()
  s.cylinder(0, 40, 30, true)
  s.cylinder(0, 20, 15, false)
  s.disc(0, [[0, 0, 30], [0, 0, 15]])
  s.disc(20, [[0, 0, 15]])
  s.disc(40, [[0, 0, 30]])
  return s.text()
}
