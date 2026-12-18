import { describe, expect, test } from 'bun:test'
import { readIgesSolid } from '@/modules/cam/iges'
import { findFeatures } from '@/modules/cam/features'
import { meshSolid, meshVolume } from '@/modules/cam/mesh'
import { igesBlockWithHole, igesWriter } from './helpers/igesWriter'

describe('IGES reader', () => {
  test('a block with a hole: seven faces, the bore looks into the hole, the hole is found', () => {
    const s = readIgesSolid(igesBlockWithHole().text())
    expect(s.faces.length).toBe(7)
    const cyl = s.faces.find(f => f.kind === 'CYL')!
    expect(cyl.R).toBeCloseTo(5, 6)
    expect(cyl.same).toBe(false)
    const top = s.faces.filter(f => f.kind === 'PLANE').find(f => Math.abs(f.o[2] - 20) < 1e-6)!
    expect(top.same ? top.d[2] : -top.d[2]).toBeGreaterThan(0)
    const part = findFeatures(s)
    expect(part.holes.length).toBe(1)
    expect(part.holes[0].dia).toBeCloseTo(10, 3)
    expect(part.holes[0].through).toBe(true)
  })

  test('the faces close into a shell of the right volume', () => {
    const s = readIgesSolid(igesBlockWithHole().text())
    const { mesh, skipped } = meshSolid(s)
    expect(skipped).toBe(0)
    expect(meshVolume(mesh)).toBeCloseTo(100 * 60 * 20 - Math.PI * 25 * 20, -1)
  })

  test('the hole is in the middle of the block', () => {
    const part = findFeatures(readIgesSolid(igesBlockWithHole().text()))
    expect(Math.abs(part.holes[0].x) + Math.abs(part.holes[0].y)).toBeLessThan(0.01)
  })

  test('inch files are scaled to mm', () => {
    const s = readIgesSolid(igesBlockWithHole({ unit: 1, unitName: 'INCH' }, [20, 12, 4]).text())
    const xs = s.faces.flatMap(f => f.pts.map(p => p[0]))
    expect(Math.max(...xs)).toBeCloseTo(508, 3)
    expect(s.unitNote).toContain('inch')
  })

  test('units by name, and D exponents', () => {
    const s = readIgesSolid(igesBlockWithHole({ unit: 3, unitName: 'CM', dExp: true }, [100, 60, 20]).text())
    expect(Math.max(...s.faces.flatMap(f => f.pts.map(p => p[0])))).toBeCloseTo(1000, 3)
  })

  test('a transformation matrix on a boundary arc moves it', () => {
    const w = igesWriter()
    const m = w.matrix([1, 0, 0, 0, 1, 0, 0, 0, 1], [10, 0, 0])
    const s = w.plane([0, 0, 0], [0, 0, 1])
    const c = w.arc([0, 0, 0], 5, 0, 0, m)
    w.trimmed(s, w.onSurface(s, c))
    const read = readIgesSolid(w.text())
    expect(read.faces[0].circles[0].c[0]).toBeCloseTo(10, 6)
    expect(read.faces[0].circles[0].r).toBeCloseTo(5, 6)
  })

  test('a free-form patch (128) is read with its four edges as the outline', () => {
    const w = igesWriter()
    // Bilinear patch 10 x 10, degree 1 both ways: K1 = K2 = 1, M1 = M2 = 1
    w.add(128, [1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0, 0, 1, 0, 1])
    const s = readIgesSolid(w.text())
    expect(s.faces.length).toBe(1)
    expect(s.faces[0].kind).toBe('NURBS')
    expect(s.nurbs).toBe(1)
    expect(s.faces[0].nurbs!.poles.length).toBe(4)
  })

  test('refuses in plain words what it cannot read', () => {
    const w = igesWriter()
    w.add(186, [1])
    expect(() => readIgesSolid(w.text())).toThrow(/186/)
    const x = igesBlockWithHole()
    x.add(120, [1, 1, 0, 6.28])
    const s = readIgesSolid(x.text())
    expect(s.faces.length).toBe(7)
    const noOutline = igesWriter()
    noOutline.add(190, [])
    expect(() => readIgesSolid(noOutline.text())).toThrow(/No face/)
  })

  test('an outline that does not close is refused', () => {
    const w = igesWriter()
    const s = w.plane([0, 0, 0], [0, 0, 1])
    w.trimmed(s, w.onSurface(s, w.composite([w.line([0, 0, 0], [10, 0, 0]), w.line([10, 0, 0], [10, 10, 0])])))
    expect(() => readIgesSolid(w.text())).toThrow(/does not close/)
  })

  test('a text that is not IGES is refused', () => {
    expect(() => readIgesSolid('hello')).toThrow(/not an IGES/)
  })
})
