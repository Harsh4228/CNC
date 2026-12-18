// Small solids for the 3D CAM tests (surface roughing and 3+2 positioning), written as STEP the way CAD programs do.
// Sizes are exact so a test can compare the code with the model.
type P = [number, number, number]
export type Mat = [P, P, P]

export function entities() {
  const lines: string[] = []
  const add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const n = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v))
  const point = (p: P) => add(`CARTESIAN_POINT('',(${p.map(n).join(',')}))`)
  const dir = (p: P) => add(`DIRECTION('',(${p.map(n).join(',')}))`)
  const place = (o: P, z: P = [0, 0, 1], x: P = [1, 0, 0]) => add(`AXIS2_PLACEMENT_3D('',${point(o)},${dir(z)},${dir(x)})`)
  const vertex = (p: P) => add(`VERTEX_POINT('',${point(p)})`)
  const faces: string[] = []
  const face = (surface: string, loops: string[][], same = true) => {
    const bounds = loops.map((edges) => {
      const oriented = edges.map(e => add(`ORIENTED_EDGE('',*,*,${e},.T.)`))
      return add(`FACE_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`)
    })
    faces.push(add(`ADVANCED_FACE('',(${bounds.join(',')}),${surface},${same ? '.T.' : '.F.'})`))
  }
  const text = () => {
    const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`)
    add(`MANIFOLD_SOLID_BREP('',${shell})`)
    add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
    add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))')
    return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
  }
  return { add, n, point, dir, place, vertex, face, faces, text }
}

/** A full ball cut at its middle: the upper half (radius R, base at z = 0) on a flat base disc */
export function dome(R: number) {
  const e = entities()
  const circle = (z: number, r: number) => {
    const curve = e.add(`CIRCLE('',${e.place([0, 0, z])},${e.n(r)})`)
    const v = e.vertex([r, 0, z])
    return e.add(`EDGE_CURVE('',${v},${v},${curve},.T.)`)
  }
  const equator = circle(0, R)
  e.face(e.add(`SPHERICAL_SURFACE('',${e.place([0, 0, 0])},${e.n(R)})`), [[equator]], true)
  e.face(e.add(`PLANE('',${e.place([0, 0, 0])})`), [[equator]], false)
  return e.text()
}

/** Turn every point and direction of a STEP text by the matrix, then move the points by `shift`: a part set on a slope */
export function moveStep(text: string, m: Mat, shift: P = [0, 0, 0]): string {
  const rot = (p: P): P => [0, 1, 2].map(i => m[i][0] * p[0] + m[i][1] * p[1] + m[i][2] * p[2]) as P
  const fix = (kind: 'CARTESIAN_POINT' | 'DIRECTION', move: boolean) =>
    (src: string) => src.replace(new RegExp(`${kind}\\('',\\(([^)]*)\\)\\)`, 'g'), (_, body: string) => {
      const p = body.split(',').map(Number) as P
      const q = rot(p)
      const out = move ? q.map((v, i) => v + shift[i]) : q
      return `${kind}('',(${out.map(v => String(Math.round(v * 1e9) / 1e9)).join(',')}))`
    })
  return fix('DIRECTION', false)(fix('CARTESIAN_POINT', true)(text))
}

export const rotX = (deg: number): Mat => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [[1, 0, 0], [0, c, -s], [0, s, c]]
}
export const rotY = (deg: number): Mat => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]]
}
export const rotZ = (deg: number): Mat => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]]
}

/* ── A solid with shared edges: flat polygons and round holes ────────────────────────────────────── */

const sub3 = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: P, k: number): P => [a[0] * k, a[1] * k, a[2] * k]
const unit3 = (a: P): P => scale3(a, 1 / Math.hypot(...a))

export function solidBuilder() {
  const e = entities()
  const vertices = new Map<string, string>()
  const vertex = (p: P) => { const k = p.map(v => v.toFixed(6)).join(); let id = vertices.get(k); if (!id) { id = e.vertex(p); vertices.set(k, id) } return id }
  const lines = new Map<string, string>()
  const line = (a: P, b: P) => {
    const ka = a.map(v => v.toFixed(6)).join(), kb = b.map(v => v.toFixed(6)).join()
    const forward = ka < kb
    const [p, q] = forward ? [a, b] : [b, a]
    const key = `${p.map(v => v.toFixed(6)).join()}|${q.map(v => v.toFixed(6)).join()}`
    let id = lines.get(key)
    if (!id) {
      const curve = e.add(`LINE('',${e.point(p)},${e.add(`VECTOR('',${e.dir(unit3(sub3(q, p)))},1.)`)})`)
      id = e.add(`EDGE_CURVE('',${vertex(p)},${vertex(q)},${curve},.T.)`)
      lines.set(key, id)
    }
    return { id, forward }
  }
  const circles = new Map<string, string>()
  /** A whole circle: centre, the direction it looks along, a direction in its plane */
  const circle = (c: P, axis: P, x: P, r: number) => {
    const key = `${c.map(v => v.toFixed(6)).join()}|${axis.map(v => v.toFixed(6)).join()}|${r}`
    let id = circles.get(key)
    if (!id) {
      const curve = e.add(`CIRCLE('',${e.place(c, axis, x)},${e.n(r)})`)
      const v = vertex(add3(c, scale3(x, r)))
      id = e.add(`EDGE_CURVE('',${v},${v},${curve},.T.)`)
      circles.set(key, id)
    }
    return { id, forward: true }
  }
  type Way = { id: string; forward: boolean }
  const face = (surface: string, loops: Way[][], same: boolean) => {
    const bounds = loops.map((ways) => {
      const oriented = ways.map(w => e.add(`ORIENTED_EDGE('',*,*,${w.id},.${w.forward ? 'T' : 'F'}.)`))
      return e.add(`FACE_BOUND('',${e.add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`)
    })
    e.faces.push(e.add(`ADVANCED_FACE('',(${bounds.join(',')}),${surface},${same ? '.T.' : '.F.'})`))
  }
  const ring = (pts: P[]): Way[] => pts.map((p, i) => line(p, pts[(i + 1) % pts.length]))
  /** A flat face: outline, round holes [centre, radius], the way it looks (outward) */
  const flat = (outline: P[], normal: P, holes: { c: P; r: number }[] = []) => {
    const x = unit3(sub3(outline[1], outline[0]))
    face(e.add(`PLANE('',${e.place(outline[0], normal, x)})`), [ring(outline), ...holes.map(h => [circle(h.c, normal, x, h.r)])], true)
  }
  /** A round hole from `mouth` into the part along -normal, `depth` deep, with a flat bottom; the faces of the wall and the bottom */
  const hole = (mouth: P, normal: P, r: number, depth: number, x: P) => {
    const bottom = sub3(mouth, scale3(normal, depth))
    const wall = e.add(`CYLINDRICAL_SURFACE('',${e.place(bottom, normal, x)},${e.n(r)})`)
    face(wall, [[circle(mouth, normal, x, r)], [circle(bottom, normal, x, r)]], false)
    face(e.add(`PLANE('',${e.place(bottom, normal, x)})`), [[circle(bottom, normal, x, r)]], true)
  }
  return { flat, hole, circle, text: e.text, entities: e }
}

/**
 * A block 100 long (X), 60 wide (Y) with a sloping face: the profile in X-Z is (0,0) (100,0) (100,30) (60,50) (0,50).
 * Two Ø6 holes 15 deep go straight down from the top face. One Ø8 hole 10 deep goes into the sloping face, square to it.
 * The sloping face looks along (0.4472, 0, 0.8944), 26.565° from vertical about Y.
 */
export function wedge() {
  const b = solidBuilder()
  const P = (x: number, y: number, z: number): P => [x, y, z]
  const profile: [number, number][] = [[0, 0], [100, 0], [100, 30], [60, 50], [0, 50]]
  const front = profile.map(([x, z]) => P(x, 0, z)), back = profile.map(([x, z]) => P(x, 60, z)).reverse()
  b.flat(front, [0, -1, 0])
  b.flat(back, [0, 1, 0])
  b.flat([P(0, 0, 0), P(0, 60, 0), P(100, 60, 0), P(100, 0, 0)], [0, 0, -1])
  b.flat([P(100, 0, 0), P(100, 60, 0), P(100, 60, 30), P(100, 0, 30)], [1, 0, 0])
  b.flat([P(0, 0, 0), P(0, 0, 50), P(0, 60, 50), P(0, 60, 0)], [-1, 0, 0])
  const top = [[20, 15], [40, 45]] as const
  b.flat([P(0, 0, 50), P(60, 0, 50), P(60, 60, 50), P(0, 60, 50)], [0, 0, 1], top.map(([x, y]) => ({ c: P(x, y, 50), r: 3 })))
  for (const [x, y] of top) b.hole(P(x, y, 50), [0, 0, 1], 3, 15, [1, 0, 0])
  const n: P = unit3([20, 0, 40])
  const mouth = P(80, 30, 40)
  b.flat([P(100, 0, 30), P(100, 60, 30), P(60, 60, 50), P(60, 0, 50)], n, [{ c: mouth, r: 4 }])
  b.hole(mouth, n, 4, 10, [0, 1, 0])
  return b.text()
}
