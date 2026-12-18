// Writes small IGES files the way CAD programs lay them out: 80-column records, sections S G D P T, trimmed surfaces (144)
// with their boundaries (142 on 100 / 110 / 102 curves) on planes (190) and cylinders (192).
type P = [number, number, number]
export interface IgesOptions { unit?: number; unitName?: string; dExp?: boolean }

export function igesWriter(opts: IgesOptions = {}) {
  const ents: { type: number; params: string; form: number; xf: number }[] = []
  const fmt = (v: number | string) => {
    if (typeof v === 'string') return v
    if (opts.dExp) return v.toExponential(6).replace('e', 'D')
    return Number.isInteger(v) ? `${v}.` : String(v)
  }
  const int = (n: number) => String(n)
  /** Adds an entity; returns its directory pointer (sequence number of its first directory line) */
  const add = (type: number, params: (number | string)[], form = 0, xf = 0): number => {
    ents.push({ type, params: [int(type), ...params.map(fmt)].join(',') + ';', form, xf })
    return 2 * ents.length - 1
  }
  const pt = (p: P) => add(116, p)
  const dir = (p: P) => add(123, p)
  const line = (a: P, b: P) => add(110, [...a, ...b])
  /** Counter-clockwise arc about `c` in the plane z = c[2]; start = end gives a full circle */
  const arc = (c: P, r: number, from = 0, to = from, xf = 0) => add(100, [c[2], c[0], c[1], c[0] + r * Math.cos(from), c[1] + r * Math.sin(from), c[0] + r * Math.cos(to), c[1] + r * Math.sin(to)], 0, xf)
  const composite = (curves: number[]) => add(102, [int(curves.length), ...curves.map(int)])
  const onSurface = (surface: number, curve: number) => add(142, [int(0), int(surface), int(0), int(curve), int(1)])
  const trimmed = (surface: number, outer: number, inner: number[] = []) => add(144, [int(surface), int(1), int(inner.length), int(outer), ...inner.map(int)])
  const plane = (o: P, n: P) => add(190, [int(pt(o)), int(dir(n))])
  const cylinder = (o: P, axis: P, r: number) => add(192, [int(pt(o)), int(dir(axis)), r])
  const polyline = (pts: P[]) => composite(pts.map((p, i) => line(p, pts[(i + 1) % pts.length])))
  const matrix = (r: number[], t: P) => add(124, [r[0], r[1], r[2], t[0], r[3], r[4], r[5], t[1], r[6], r[7], r[8], t[2]])

  const text = () => {
    const cut = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, 'g')) ?? ['']
    const pad = (s: string | number, n: number) => String(s).padStart(n)
    const sect = (body: string, c: string, n: number) => `${body.padEnd(72)}${c}${pad(n, 7)}`
    const S = [sect('Hand-written test file', 'S', 1)]
    const unitName = opts.unitName ?? 'MM'
    const G = [
      '1H,,1H;,4HTEST,8Htest.igs,5Hwrite,5H1.0.0,32,38,6,308,15,4HTEST,1.,' + (opts.unit ?? 2) + `,${unitName.length}H${unitName},1,0.01,13H260101.000000,0.001,1000.,,,11,0;`,
    ].flatMap(g => cut(g, 72)).map((l, i) => sect(l, 'G', i + 1))
    const D: string[] = [], Pl: string[] = []
    ents.forEach((e, i) => {
      const chunks = cut(e.params, 64)
      const first = Pl.length + 1
      chunks.forEach((c) => Pl.push(`${c.padEnd(64)}${pad(2 * i + 1, 8)}P${pad(Pl.length + 1, 7)}`))
      const f = (v: number) => pad(v, 8)
      D.push(`${f(e.type)}${f(first)}${f(0)}${f(0)}${f(0)}${f(0)}${f(e.xf)}${f(0)}${'00000000'}D${pad(2 * i + 1, 7)}`)
      D.push(`${f(e.type)}${f(0)}${f(0)}${f(chunks.length)}${f(e.form)}${f(0)}${f(0)}${f(0)}${f(0)}D${pad(2 * i + 2, 7)}`)
    })
    const T = `S${pad(S.length, 7)}G${pad(G.length, 7)}D${pad(D.length, 7)}P${pad(Pl.length, 7)}`
    return [...S, ...G, ...D, ...Pl, `${T.padEnd(72)}T${pad(1, 7)}`].join('\n') + '\n'
  }
  return { add, pt, dir, line, arc, composite, onSurface, trimmed, plane, cylinder, polyline, matrix, text }
}

/** A 100 × 60 × 20 block with a Ø10 hole through it along Z at (50, 30); seven trimmed faces */
export function igesBlockWithHole(opts: IgesOptions = {}, size: P = [100, 60, 20], at: P = [0, 0, 0]) {
  const w = igesWriter(opts)
  const [X, Y, Z] = size
  const q = (x: number, y: number, z: number): P => [at[0] + x, at[1] + y, at[2] + z]
  const hole: P = q(X / 2, Y / 2, 0)
  const face = (o: P, n: P, ring: P[], inner: number[] = []) => {
    const s = w.plane(o, n)
    return w.trimmed(s, w.onSurface(s, w.polyline(ring)), inner.map(c => w.onSurface(s, c)))
  }
  const ringAt = (z: number): P[] => [q(0, 0, z), q(X, 0, z), q(X, Y, z), q(0, Y, z)]
  face(q(0, 0, Z), [0, 0, 1], ringAt(Z), [w.arc(q(X / 2, Y / 2, Z), 5)])
  face(q(0, 0, 0), [0, 0, -1], ringAt(0), [w.arc(q(X / 2, Y / 2, 0), 5)])
  face(q(0, 0, 0), [0, -1, 0], [q(0, 0, 0), q(X, 0, 0), q(X, 0, Z), q(0, 0, Z)])
  face(q(0, Y, 0), [0, 1, 0], [q(0, Y, 0), q(X, Y, 0), q(X, Y, Z), q(0, Y, Z)])
  face(q(0, 0, 0), [-1, 0, 0], [q(0, 0, 0), q(0, Y, 0), q(0, Y, Z), q(0, 0, Z)])
  face(q(X, 0, 0), [1, 0, 0], [q(X, 0, 0), q(X, Y, 0), q(X, Y, Z), q(X, 0, Z)])
  const cyl = w.cylinder(hole, [0, 0, 1], 5)
  w.trimmed(cyl, w.onSurface(cyl, w.arc(q(X / 2, Y / 2, 0), 5)), [w.onSurface(cyl, w.arc(q(X / 2, Y / 2, Z), 5))])
  return w
}
