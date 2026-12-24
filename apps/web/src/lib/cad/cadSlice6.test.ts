// Picking on the real kernel: edges and faces measured, picked, found again after the part changes; datum planes,
// sketches and holes on a picked face, draft. Volumes are checked against hand sums.
import { beforeAll, describe, expect, test } from 'bun:test'
import opencascade from 'replicad-opencascadejs'
import type { Shape3D } from 'replicad'
import type { CadDoc, EdgeRef, FaceRef, Feature, V3 } from './cadDoc'
import { buildDoc, edgeDesc, faceDesc, initKernel, meshOf, pickInfo } from './cadBuild'
import { type Box3, edgeRef, faceRef } from './cadPick'

beforeAll(async () => { await initKernel(() => (opencascade as unknown as () => Promise<unknown>)()) }, 60000)

const doc = (...features: Feature[]): CadDoc => ({ version: 1, features })
const block = (w = 40, l = 20, h = 10): Feature => ({ id: 'b', type: 'BOX', cx: 0, cy: 0, cz: 0, w, l, h, mode: 'ADD' })
const built = (d: CadDoc) => buildDoc(d)
const solid = (d: CadDoc): Shape3D => { const b = built(d); if (!b.shape) throw new Error(b.features.map(f => f.message).join('; ')); return b.shape }
const box = (s: Shape3D): Box3 => { const [min, max] = s.boundingBox.bounds; return { min: min as V3, max: max as V3 } }
const near = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6
/** Pick the edge of `s` whose middle is at `at`, as a click in the view would */
const pickEdge = (s: Shape3D, at: V3): EdgeRef => {
  const d = s.edges.map(edgeDesc).find(e => near(e.at, at))
  if (!d) throw new Error(`no edge at ${at}`)
  return edgeRef(d, box(s))
}
const pickFace = (s: Shape3D, normal: V3): FaceRef => {
  const d = s.faces.map(faceDesc).find(f => f.normal && near(f.normal, normal))
  if (!d) throw new Error(`no face facing ${normal}`)
  return faceRef(d, box(s))
}
const vol = (d: CadDoc) => { const b = built(d); const bad = b.features.find(f => !f.ok); if (bad) throw new Error(bad.message); return b.volume }
/** What a fillet of radius r takes off a square corner, per mm of edge */
const filletLoss = (r: number) => r * r - Math.PI * r * r / 4

describe('measuring edges and faces', () => {
  test('a block has 12 straight edges and 6 flat faces, each lined up with the view mesh', () => {
    const s = solid(doc(block()))
    const m = meshOf(s)
    const p = pickInfo(s, m)
    expect(p.edges).toHaveLength(12)
    expect(p.edges.every(e => e.kind === 'LINE' && e.count % 2 === 0)).toBe(true)
    expect(p.faces).toHaveLength(6)
    expect(p.faces.reduce((a, f) => a + f.count, 0)).toBe(m.triangles.length)
    const top = p.faces.find(f => f.normal?.[2] === 1)!
    expect(top.at).toEqual([0, 0, 10])
  })
  test('a hole edge is a circle around its centre; a face with a hole keeps its middle', () => {
    const s = solid(doc(block(), { id: 'h', type: 'HOLE', x: 5, y: 0, dia: 6, depth: null, face: 'TOP' }))
    const circles = s.edges.map(edgeDesc).filter(e => e.kind === 'CIRCLE')
    expect(circles).toHaveLength(2)
    expect(circles.some(c => near(c.at.map(v => Math.round(v * 1e6) / 1e6) as V3, [5, 0, 10]))).toBe(true)
    expect(Math.abs(circles[0].dir![2])).toBeCloseTo(1, 9)
    const top = s.faces.map(faceDesc).find(f => f.normal?.[2] === 1)!
    expect(top.at[0]).toBeCloseTo(0, 9); expect(top.at[2]).toBeCloseTo(10, 9)
  })
})

describe('fillet and chamfer on picked edges', () => {
  test('one picked upright edge is rounded, the rest stay sharp', () => {
    const ref = pickEdge(solid(doc(block())), [20, 10, 5])
    const v = vol(doc(block(), { id: 'f', type: 'FILLET', radius: 3, edges: 'PICKED', picked: [ref] }))
    expect(v).toBeCloseTo(8000 - filletLoss(3) * 10, 1)
  })
  test('the same pick still finds its edge after the block gets wider and longer', () => {
    const ref = pickEdge(solid(doc(block())), [20, 10, 5])
    const v = vol(doc(block(70, 35, 10), { id: 'f', type: 'FILLET', radius: 3, edges: 'PICKED', picked: [ref] }))
    expect(v).toBeCloseTo(70 * 35 * 10 - filletLoss(3) * 10, 1)
  })
  test('two picked edges chamfered', () => {
    const s = solid(doc(block()))
    const picked = [pickEdge(s, [0, -10, 10]), pickEdge(s, [-20, 0, 10])]
    const v = vol(doc(block(), { id: 'c', type: 'CHAMFER', distance: 2, edges: 'PICKED', picked }))
    // each takes a 2 x 2 triangle along its length, less the small corner piece the two share
    expect(v).toBeLessThan(8000 - 2 * 40 - 2 * 20 + 3)
    expect(v).toBeGreaterThan(8000 - 2 * 40 - 2 * 20 - 3)
  })
  test('a pick that finds nothing says so on the feature', () => {
    const gone: EdgeRef = { kind: 'CIRCLE', at: [0, 0, 10], u: [0.5, 0.5, 1], dir: [0, 0, 1], len: 20 }
    const b = built(doc(block(), { id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED', picked: [gone] }))
    const f = b.features.find(x => x.id === 'f')!
    expect(f.ok).toBe(false)
    expect(f.message).toMatch(/gone/)
    // the block itself is still there
    expect(b.volume).toBeCloseTo(8000, 3)
  })
  test('PICKED with nothing picked asks for a click', () => {
    const b = built(doc(block(), { id: 'f', type: 'FILLET', radius: 1, edges: 'PICKED' }))
    expect(b.features[1].message).toMatch(/Click the edges/)
  })
})

describe('shell and draft on picked faces', () => {
  test('shelling with the picked top face open matches shelling with "top"', () => {
    const top = pickFace(solid(doc(block())), [0, 0, 1])
    const a = vol(doc(block(), { id: 's', type: 'SHELL', thickness: 2, open: 'PICKED', faces: [top] }))
    const b = vol(doc(block(), { id: 's', type: 'SHELL', thickness: 2, open: 'TOP' }))
    expect(a).toBeCloseTo(b, 3)
    expect(a).toBeCloseTo(8000 - 36 * 16 * 8, 0)
  })
  test('two picked side faces open: a channel', () => {
    const s = solid(doc(block()))
    const v = vol(doc(block(), { id: 's', type: 'SHELL', thickness: 2, open: 'PICKED', faces: [pickFace(s, [1, 0, 0]), pickFace(s, [-1, 0, 0])] }))
    expect(v).toBeCloseTo(8000 - 40 * 16 * 6, 0)
  })
  test('drafting the four sides tapers the block from its foot', () => {
    const s = solid(doc(block()))
    const sides = ([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] as V3[]).map(n => pickFace(s, n))
    const b = built(doc(block(), { id: 'd', type: 'DRAFT', angle: 5, faces: sides, plane: 'XY', offset: 0 }))
    expect(b.features[1]).toEqual({ id: 'd', ok: true })
    const t = Math.tan(5 * Math.PI / 180)
    // the faces keep their size on z = 0 and lean in going up: the volume of that frustum
    expect(b.volume).toBeCloseTo(8000 - 6000 * t + (4000 / 3) * t * t, 0)
  })
})

describe('datum planes', () => {
  test('a sketch on a datum plane 20 above XY', () => {
    const b = built(doc(block(), { id: 'd', type: 'DATUM', base: 'XY', offset: 20 },
      { id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, datum: 'd', outer: { kind: 'CIRCLE', cx: 0, cy: 0, r: 5 } }, depth: 5, mode: 'ADD' }))
    expect(b.features.every(f => f.ok)).toBe(true)
    expect(b.bounds!.max[2]).toBeCloseTo(25, 6)
    expect(b.datums).toEqual([{ id: 'd', frame: { o: [0, 0, 20], x: [1, 0, 0], n: [0, 0, 1] } }])
  })
  test('tilted 90° about its X axis it faces -Y; "other way" extrudes towards +Y', () => {
    const e = (reverse: boolean): Feature => ({ id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, datum: 'd', outer: { kind: 'RECT', cx: 0, cy: 5, w: 4, h: 4 } }, depth: 6, mode: 'ADD', reverse })
    const datum: Feature = { id: 'd', type: 'DATUM', base: 'XY', offset: 0, angle: 90, about: 'X' }
    const fwd = built(doc(datum, e(false))), back = built(doc(datum, e(true)))
    expect(fwd.bounds!.min[1]).toBeCloseTo(-6, 6); expect(fwd.bounds!.max[1]).toBeCloseTo(0, 6)
    expect(back.bounds!.min[1]).toBeCloseTo(0, 6); expect(back.bounds!.max[1]).toBeCloseTo(6, 6)
    // the sketch's Y runs up the tilted plane
    expect(fwd.bounds!.min[2]).toBeCloseTo(3, 6); expect(fwd.bounds!.max[2]).toBeCloseTo(7, 6)
  })
  test('a datum plane 5 above the picked top face', () => {
    const top = pickFace(solid(doc(block())), [0, 0, 1])
    const b = built(doc(block(), { id: 'd', type: 'DATUM', base: 'FACE', face: top, offset: 5 }))
    expect(b.datums[0].frame.o[2]).toBeCloseTo(15, 9)
  })
  test('a sketch on a datum that is not there', () => {
    const b = built(doc(block(), { id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, datum: 'nope', outer: { kind: 'CIRCLE', cx: 0, cy: 0, r: 5 } }, depth: 5, mode: 'ADD' }))
    expect(b.features[1].ok).toBe(false)
  })
})

describe('sketches and holes on a picked face', () => {
  test('a boss on the top face; a cut on it goes into the block', () => {
    const top = pickFace(solid(doc(block())), [0, 0, 1])
    const circle = { kind: 'CIRCLE', cx: 0, cy: 0, r: 5 } as const
    const boss = built(doc(block(), { id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, face: top, outer: circle }, depth: 5, mode: 'ADD' }))
    expect(boss.bounds!.max[2]).toBeCloseTo(15, 6)
    const pocket = built(doc(block(), { id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, face: top, outer: circle }, depth: 3, mode: 'CUT' }))
    expect(pocket.features[1].ok).toBe(true)
    expect(pocket.bounds!.max[2]).toBeCloseTo(10, 6)
    expect(pocket.volume).toBeCloseTo(8000 - Math.PI * 25 * 3, 1)
  })
  test('on the front face: X runs right and Y up from its middle, and the boss grows towards -Y', () => {
    const front = pickFace(solid(doc(block())), [0, -1, 0])
    const b = built(doc(block(), { id: 'e', type: 'EXTRUDE', profile: { plane: 'XY', offset: 0, face: front, outer: { kind: 'RECT', cx: 10, cy: 2, w: 4, h: 2 } }, depth: 4, mode: 'ADD' }))
    expect(b.features[1].ok).toBe(true)
    expect(b.bounds!.min[1]).toBeCloseTo(-14, 6)
    expect(b.volume).toBeCloseTo(8000 + 4 * 2 * 4, 3)
    const s = b.shape!
    // the boss sits at x 8..12, z 6..8
    const bossFace = s.faces.map(faceDesc).find(f => f.normal && near(f.normal, [0, -1, 0]) && f.at[1] < -13)!
    expect(bossFace.at[0]).toBeCloseTo(10, 6); expect(bossFace.at[2]).toBeCloseTo(7, 6)
  })
  test('a through hole drilled square into the picked right face', () => {
    const right = pickFace(solid(doc(block())), [1, 0, 0])
    const v = vol(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 6, depth: null, face: 'PICKED', on: right }))
    expect(v).toBeCloseTo(8000 - Math.PI * 9 * 40, 1)
  })
  test('a blind countersunk hole into the front face takes more than the plain one', () => {
    const front = pickFace(solid(doc(block())), [0, -1, 0])
    const h = (extra: object): Feature => ({ id: 'h', type: 'HOLE', x: 5, y: 0, dia: 4, depth: 8, face: 'PICKED', on: front, ...extra })
    const plain = vol(doc(block(), h({})))
    expect(plain).toBeCloseTo(8000 - Math.PI * 4 * 8, 1)
    const csk = vol(doc(block(), h({ csk: { dia: 8, angle: 90 } })))
    // a 90° countersink from Ø8 to Ø4 is 2 deep: the cone ring around the hole
    const ring = Math.PI * 2 / 3 * (16 + 8 + 4) - Math.PI * 4 * 2
    expect(csk).toBeCloseTo(plain - ring, 1)
  })
  test('picked-face holes need a face, and a flat one', () => {
    expect(built(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 4, depth: null, face: 'PICKED' })).features[1].message).toMatch(/Click the flat face/)
    const round: FaceRef = { kind: 'CYLINDER', at: [0, 0, 5], u: [0.5, 0.5, 0.5] }
    expect(built(doc(block(), { id: 'h', type: 'HOLE', x: 0, y: 0, dia: 4, depth: null, face: 'PICKED', on: round })).features[1].message).toMatch(/flat/)
  })
  test('holes from the top and bottom are drilled as before', () => {
    const top = vol(doc(block(), { id: 'h', type: 'HOLE', x: 5, y: 0, dia: 6, depth: 4, face: 'TOP', csk: { dia: 10, angle: 90 } }))
    const bottom = vol(doc(block(), { id: 'h', type: 'HOLE', x: 5, y: 0, dia: 6, depth: 4, face: 'BOTTOM', csk: { dia: 10, angle: 90 } }))
    expect(top).toBeCloseTo(bottom, 3)
    const ring = Math.PI * 2 / 3 * (25 + 15 + 9) - Math.PI * 9 * 2
    expect(top).toBeCloseTo(8000 - Math.PI * 9 * 4 - ring, 1)
  })
})
