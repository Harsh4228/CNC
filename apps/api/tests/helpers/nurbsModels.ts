// Closed test bodies whose top face is a free-form B-spline / NURBS patch, written as STEP the way CAD programs do
// (ISO 10303-42 entities, shared edges, the rational form as a complex instance). Sizes are exact so a test can compare.
type P = [number, number, number]

export interface Patch {
  degU: number; degV: number
  /** poles[i][j], i along u (x), j along v (y). The edge rows must lie in the planes x = 0, x = W, y = 0, y = D. */
  poles: P[][]
  weights?: number[][]
  /** Distinct knots and multiplicities; leave out for a clamped uniform (Bezier when one span) vector */
  ku?: [number[], number[]]; kv?: [number[], number[]]
}

const clamped = (n: number, deg: number): [number[], number[]] => {
  const inner = n - deg - 1
  return [[0, ...Array.from({ length: inner }, (_, i) => (i + 1) / (inner + 1)), 1], [deg + 1, ...Array<number>(inner).fill(1), deg + 1]]
}

/** A box W x D under a patch: bottom at z = 0, four flat walls, the patch on top. Rational when `weights` is given. */
export function patchBlock(W: number, D: number, patch: Patch, opts: { form?: 'knots' | 'bezier' } = {}): string {
  const lines: string[] = []
  const add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const n = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v))
  const pt = (p: P) => add(`CARTESIAN_POINT('',(${p.map(n).join(',')}))`)
  const dir = (p: P) => add(`DIRECTION('',(${p.map(n).join(',')}))`)
  const place = (o: P, z: P, x: P) => add(`AXIS2_PLACEMENT_3D('',${pt(o)},${dir(z)},${dir(x)})`)
  const vertices = new Map<string, string>()
  const vertex = (p: P) => { const k = p.join(); let id = vertices.get(k); if (!id) { id = add(`VERTEX_POINT('',${pt(p)})`); vertices.set(k, id) } return id }
  const list = (xs: number[]) => `(${xs.map(n).join(',')})`
  const nu = patch.poles.length, nv = patch.poles[0].length
  const rational = !!patch.weights
  const [kuD, kuM] = patch.ku ?? clamped(nu, patch.degU)
  const [kvD, kvM] = patch.kv ?? clamped(nv, patch.degV)

  /** A B-spline curve through the given poles (and weights), as an entity */
  const curve = (deg: number, poles: P[], w: number[] | undefined, kd: number[], km: number[]) => {
    const ids = `(${poles.map(pt).join(',')})`
    if (!w) return add(`B_SPLINE_CURVE_WITH_KNOTS('',${deg},${ids},.UNSPECIFIED.,.F.,.F.,${list(km)},${list(kd)},.UNSPECIFIED.)`)
    return add(`(BOUNDED_CURVE() B_SPLINE_CURVE(${deg},${ids},.UNSPECIFIED.,.F.,.F.) B_SPLINE_CURVE_WITH_KNOTS(${list(km)},${list(kd)},.UNSPECIFIED.) CURVE() GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_CURVE(${list(w)}) REPRESENTATION_ITEM('') )`)
  }
  type Use = { id: string; fwd: boolean }
  const edges = new Map<string, string>()
  const lineEdge = (a: P, b: P): Use => {
    const fwd = a.join() < b.join()
    const [p, q] = fwd ? [a, b] : [b, a]
    const key = `L${p.join()}|${q.join()}`
    let id = edges.get(key)
    if (!id) {
      const v = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
      const l = Math.hypot(...v)
      id = add(`EDGE_CURVE('',${vertex(p)},${vertex(q)},${add(`LINE('',${pt(p)},${add(`VECTOR('',${dir(v as P)},${n(l)})`)})`)},.T.)`)
      edges.set(key, id)
    }
    return { id, fwd }
  }
  const splineEdge = (key: string, poles: P[], w: number[] | undefined, deg: number, kd: number[], km: number[]): Use => {
    let id = edges.get(key)
    if (!id) {
      id = add(`EDGE_CURVE('',${vertex(poles[0])},${vertex(poles[poles.length - 1])},${curve(deg, poles, w, kd, km)},.T.)`)
      edges.set(key, id)
    }
    return { id, fwd: true }
  }
  const rev = (u: Use): Use => ({ id: u.id, fwd: !u.fwd })
  const faces: string[] = []
  const face = (surface: string, loop: Use[], same: boolean) => {
    const oriented = loop.map(u => add(`ORIENTED_EDGE('',*,*,${u.id},.${u.fwd ? 'T' : 'F'}.)`))
    const bound = add(`FACE_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`)
    faces.push(add(`ADVANCED_FACE('',(${bound}),${surface},${same ? '.T.' : '.F.'})`))
  }
  const plane = (o: P, normal: P, x: P) => add(`PLANE('',${place(o, normal, x)})`)

  const t = (i: number, j: number) => patch.poles[i][j]
  const col = (i: number) => patch.poles[i], row = (j: number) => patch.poles.map(r => r[j])
  const wcol = (i: number) => patch.weights?.[i], wrow = (j: number) => patch.weights?.map(r => r[j])
  const t00 = t(0, 0), t10 = t(nu - 1, 0), t11 = t(nu - 1, nv - 1), t01 = t(0, nv - 1)
  const b00: P = [0, 0, 0], b10: P = [W, 0, 0], b11: P = [W, D, 0], b01: P = [0, D, 0]
  const cv0 = splineEdge('v0', row(0), wrow(0), patch.degU, kuD, kuM)
  const cv1 = splineEdge('v1', row(nv - 1), wrow(nv - 1), patch.degU, kuD, kuM)
  const cu0 = splineEdge('u0', col(0), wcol(0), patch.degV, kvD, kvM)
  const cu1 = splineEdge('u1', col(nu - 1), wcol(nu - 1), patch.degV, kvD, kvM)

  face(plane(b00, [0, -1, 0], [1, 0, 0]), [lineEdge(b00, b10), lineEdge(b10, t10), rev(cv0), lineEdge(t00, b00)], true)
  face(plane(b10, [1, 0, 0], [0, 1, 0]), [lineEdge(b10, b11), lineEdge(b11, t11), rev(cu1), lineEdge(t10, b10)], true)
  face(plane(b11, [0, 1, 0], [-1, 0, 0]), [lineEdge(b11, b01), lineEdge(b01, t01), cv1, lineEdge(t11, b11)], true)
  face(plane(b01, [-1, 0, 0], [0, -1, 0]), [lineEdge(b01, b00), lineEdge(b00, t00), cu0, lineEdge(t01, b01)], true)
  face(plane(b00, [0, 0, -1], [1, 0, 0]), [lineEdge(b00, b01), lineEdge(b01, b11), lineEdge(b11, b10), lineEdge(b10, b00)], true)

  const grid = `(${patch.poles.map(r => `(${r.map(pt).join(',')})`).join(',')})`
  const knotsPart = opts.form === 'bezier' ? '' : `${list(kuM)},${list(kvM)},${list(kuD)},${list(kvD)}`
  let surface: string
  if (opts.form === 'bezier') surface = add(`BEZIER_SURFACE('',${patch.degU},${patch.degV},${grid},.UNSPECIFIED.,.F.,.F.,.F.)`)
  else if (!rational) surface = add(`B_SPLINE_SURFACE_WITH_KNOTS('',${patch.degU},${patch.degV},${grid},.UNSPECIFIED.,.F.,.F.,.F.,${knotsPart},.UNSPECIFIED.)`)
  else {
    const wg = `(${patch.weights!.map(r => list(r)).join(',')})`
    surface = add(`(BOUNDED_SURFACE() B_SPLINE_SURFACE(${patch.degU},${patch.degV},${grid},.UNSPECIFIED.,.F.,.F.,.F.) B_SPLINE_SURFACE_WITH_KNOTS(${knotsPart},.UNSPECIFIED.) GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_SURFACE(${wg}) REPRESENTATION_ITEM('') SURFACE())`)
  }
  face(surface, [cv0, cu1, rev(cv1), rev(cu0)], true)

  const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`)
  add(`MANIFOLD_SOLID_BREP('',${shell})`)
  add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
  add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))')
  return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
}

/** A bicubic Bezier patch over W x D with evenly spaced poles: x = W u, y = D v exactly; heights h[i][j] */
export function bezierPatch(W: number, D: number, h: number[][]): Patch {
  return { degU: 3, degV: 3, poles: h.map((r, i) => r.map((z, j): P => [W * i / 3, D * j / 3, z])) }
}

/** Heights of a smooth dome: high in the middle, 10 at the rim (volume of the block = W D (sum of h) / 16) */
export const DOME_H = [
  [10, 10, 10, 10],
  [10, 22, 22, 10],
  [10, 22, 22, 10],
  [10, 10, 10, 10],
]

/** An arc, quadratic rational: centre (cx, cz), radius R, from angle a0 to a1 (radians, from +x towards +z); poles in x-z */
export function arc(cx: number, cz: number, R: number, a0: number, a1: number): { pts: [number, number][]; w: number[] } {
  const half = (a1 - a0) / 2
  const mid = (a0 + a1) / 2
  const k = R / Math.cos(half)
  return {
    pts: [[cx + R * Math.cos(a0), cz + R * Math.sin(a0)], [cx + k * Math.cos(mid), cz + k * Math.sin(mid)], [cx + R * Math.cos(a1), cz + R * Math.sin(a1)]],
    w: [1, Math.cos(half), 1],
  }
}
