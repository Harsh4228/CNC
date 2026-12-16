import { describe, expect, test } from 'bun:test'
import { parseNc } from './ncSim'
import { MeshIndex, checkAgainstModel, checkCode, toWorld, type Frame } from './ncSimWorld'

/** A 40 × 40 × 20 block, X -20..20, Y -20..20, Z -20..0 (side A face at Z0), as 12 triangles */
const box = (): number[][] => {
  const [x1, x2, y1, y2, z1, z2] = [-20, 20, -20, 20, -20, 0]
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d]
  return [[
    ...quad([x1, y1, z2], [x2, y1, z2], [x2, y2, z2], [x1, y2, z2]), ...quad([x1, y1, z1], [x1, y2, z1], [x2, y2, z1], [x2, y1, z1]),
    ...quad([x1, y1, z1], [x2, y1, z1], [x2, y1, z2], [x1, y1, z2]), ...quad([x2, y1, z1], [x2, y2, z1], [x2, y2, z2], [x2, y1, z2]),
    ...quad([x2, y2, z1], [x1, y2, z1], [x1, y2, z2], [x2, y2, z2]), ...quad([x1, y2, z1], [x1, y1, z1], [x1, y1, z2], [x1, y2, z2]),
  ]]
}
// The part's frame: origin at its centre, axis along Z, 20 long (z -10..10 in model coordinates)
const frame: Frame = { turned: false, o: [0, 0, -10], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: -10, zMax: 10 }
const rot = { offset: 0, reverse: false }

describe('simulator against the model', () => {
  const mesh = new MeshIndex(box())

  test('inside / outside the solid, and deeper than a skin', () => {
    expect(mesh.inside([0, 0, -10])).toBe(true)
    expect(mesh.inside([0, 0, 5])).toBe(false)
    expect(mesh.inside([30, 0, -10])).toBe(false)
    expect(mesh.deepInside([0, 0, -10], 0.05)).toBe(true)
    expect(mesh.deepInside([0, 0, -0.01], 0.05)).toBe(false)
    expect(mesh.distance([0, 0, 5])).toBeCloseTo(5, 6)
  })

  test('machine positions land on the model for each kind of setup', () => {
    // frame.o is at z -10 and zMax 10: Z0 of side A is the model's z = 0 (o.z + zMax)
    expect(toWorld('MILL_A', [3, 4, -2], 0, frame, rot)).toEqual([3, 4, -2])
    expect(toWorld('MILL_B', [3, 4, -2], 0, frame, rot)).toEqual([3, -4, -18])
    expect(toWorld('LATHE_A', [5, 0, -2], 0, frame, rot)).toEqual([5, 0, -2])
    expect(toWorld('ROTARY', [0, 0, 8], 90, frame, rot).map(n => Math.round(n * 1e6) / 1e6)).toEqual([0, 8, 0])
    expect(toWorld('ROTARY', [0, 0, 8], 90, frame, { offset: 0, reverse: true }).map(n => Math.round(n * 1e6) / 1e6)).toEqual([0, -8, 0])
  })

  test('a drill that goes into the solid is flagged only where it cuts the part itself', () => {
    // Outside the block (X 30): no problem. Over the block, down 6 mm: it cuts into the finished part
    const ok = checkAgainstModel(parseNc('(X - SIDE A)\nG0 X30. Y0. Z5.\nG1 Z-6. F50\nG0 Z5.\nM30'), frame, rot, mesh)
    expect(ok.issues).toEqual([])
    const bad = checkAgainstModel(parseNc('(X - SIDE A)\nG0 X0. Y0. Z5.\nG1 Z-6. F50\nG0 Z5.\nM30'), frame, rot, mesh)
    // The cut at line 3, and the rapid back out at line 4 (there is no hole in this model)
    expect(bad.issues.map(i => [i.severity, i.line])).toEqual([['error', 3], ['error', 4]])
    expect(bad.issues[0].text).toContain('over-cut')
  })

  test('a rapid through the part is a crash; the face itself is not', () => {
    const r = checkAgainstModel(parseNc('(X - SIDE A)\nG0 X0. Y0. Z5.\nG0 Z-5.\nG1 Z0. F50\nM30'), frame, rot, mesh)
    expect(r.issues.map(i => i.text)).toEqual(['A rapid move goes through the finished part (a crash)', 'The tool cuts into the finished part (over-cut)'])
    expect(checkAgainstModel(parseNc('(X - SIDE A)\nG0 X0. Y0. Z5.\nG1 Z0. F50\nG1 X10. F50\nM30'), frame, rot, mesh).issues).toEqual([])
  })

  test('code checks: no spindle, no tool, no end', () => {
    const parsed = parseNc('G1 X5. F100\nG1 X8.')
    const text = checkCode('G1 X5. F100\nG1 X8.', parsed).map(i => i.text)
    expect(text.some(t => t.includes('spindle'))).toBe(true)
    expect(text.some(t => t.includes('No tool'))).toBe(true)
    expect(text.some(t => t.includes('no end'))).toBe(true)
  })
})
