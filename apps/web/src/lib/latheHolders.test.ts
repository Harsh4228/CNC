import { describe, expect, test } from 'bun:test'
import { parseNc } from './ncSim'
import { StockGrid, StockRun, bodyPoints } from './ncSimStock'
import { LATHE_HOLDERS, holderById, holderOutline, latheToolDims } from './latheHolders'

const rot = { offset: 0, reverse: false }

describe('lathe tool holder shapes', () => {
  test('the library is marked typical, and holds external holders and boring bars', () => {
    expect(LATHE_HOLDERS.length).toBeGreaterThanOrEqual(6)
    expect(LATHE_HOLDERS.every(h => h.typical === true)).toBe(true)
    for (const id of ['PCLNR2525M12', 'MCLNN2525M12', 'SDJCR2525M11']) expect(holderById(id)?.kind).toBe('EXTERNAL')
    expect(LATHE_HOLDERS.filter(h => h.kind === 'BORING').length).toBeGreaterThanOrEqual(2)
    expect(holderById('NOPE')).toBeNull()
  })
  test('an external outline leans back by the approach angle; a bar lies towards the axis', () => {
    const o = holderOutline(holderById('PCLNR2525M12')!)
    expect(o[1][0]).toBeCloseTo(25 * Math.tan(5 * Math.PI / 180), 5)
    expect(Math.max(...o.map(p => p[0]))).toBe(150)
    const bar = holderOutline(holderById('S20RPCLNR')!)
    expect(Math.max(...bar.map(p => p[1]))).toBeLessThan(0)
    expect(Math.min(...bar.map(p => p[1]))).toBe(-20)
  })
  test('without a holder the tool is the nose alone, as before', () => {
    const d = latheToolDims(0.8, '', 'A')
    expect(d.nose).toBe(true)
    expect('lathe' in d).toBe(false)
    expect(bodyPoints([10, 0, 0], [1, 0, 0], d)).toHaveLength(1)
  })
  test('the holder points lie behind the nose, away from the chuck, and flip at end B', () => {
    const a = bodyPoints([10, 0, 0], [1, 0, 0], latheToolDims(0.8, 'PCLNR2525M12', 'A'))
    expect(a.length).toBeGreaterThan(20)
    expect(a.slice(1).every(p => p.part === 'holder' && p.p[2] >= 0 && p.p[0] > 10)).toBe(true)
    expect(Math.max(...a.map(p => p.p[2]))).toBeCloseTo(150, 0)
    const b = bodyPoints([10, 0, 0], [1, 0, 0], latheToolDims(0.8, 'PCLNR2525M12', 'B'))
    expect(b.slice(1).every(p => p.p[2] <= 0)).toBe(true)
  })
  // A bar of Ø40 along local z (x = y = radius). Turning at radius 15 with a pass that starts at z = 10 and cuts towards -z.
  const stock = () => new StockGrid([-40, -40, -60], [40, 40, 60], 1, true, 20)
  const pass = (holder: string, code: string) => {
    const sim = new StockRun({ segs: parseNc(code, 'LATHE_A').segs, toLocalPoint: q => q, mode: 'LATHE_A', rot, grid: stock(), fixtures: [], toolFor: () => latheToolDims(0.8, holder, 'A') })
    sim.advance(1e9, 5000)
    return sim
  }
  test('a holder that sits over a bigger diameter behind the nose is reported', () => {
    // The nose cuts down to radius 15 at z = 0 while the bar behind (z > 0) is still radius 20: the shank lies in it
    const code = 'G00 X44 Z30\nG00 X30 Z0\nG01 Z-10 F0.2\nG00 X44\n'
    const bad = pass('PCLNR2525M12', code)
    expect(bad.issues.some(i => i.kind === 'stock' && /holder/.test(i.text))).toBe(true)
  })
  test('the nose alone reports nothing for the same moves', () => {
    expect(pass('', 'G00 X44 Z30\nG00 X30 Z0\nG01 Z-10 F0.2\nG00 X44\n').issues.some(i => /holder/.test(i.text))).toBe(false)
  })
})
