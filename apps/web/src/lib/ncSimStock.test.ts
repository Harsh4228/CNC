import { describe, expect, test } from 'bun:test'
import { parseNc } from './ncSim'
import {
  StockGrid, StockRun, autoStock, bodyPoints, buildFixtures, compareStock, defaultFixtureSettings, diameterFromLabel, distToFixture,
  fillModel, stockFromCode, type ToolDims,
} from './ncSimStock'

const rot = { offset: 0, reverse: false }
const endMill: ToolDims = { cutDia: 6, cutLen: 15, shankDia: 6, shankLen: 30, holderDia: 40, holderLen: 40 }
// A 40 x 40 x 20 block of stock, local x -20..20, y -20..20, z -20..0 (the top face is Z0 of side A)
const block = () => new StockGrid([-20, -20, -20], [20, 20, 0], 1, false, 0)
const run = (code: string, grid: StockGrid, extra: Partial<ConstructorParameters<typeof StockRun>[0]> = {}) => {
  const sim = new StockRun({ segs: parseNc(code, 'MILL_A').segs, toLocalPoint: q => q, mode: 'MILL_A', rot, grid, fixtures: [], toolFor: () => endMill, ...extra })
  sim.advance(1e9, 5000)
  return sim
}

describe('stock grid', () => {
  test('a flat cutter takes a cylinder out of the stock', () => {
    const g = block()
    const before = g.count()
    expect(before).toBe(40 * 40 * 20)
    // Down to 5 mm below the top, 3 mm radius: a hole of about pi r^2 h
    const removed = g.cut([0, 0, -5], [0, 0, 1], 3, 15, false)
    expect(removed).toBeGreaterThan(Math.PI * 9 * 5 * 0.85)
    expect(removed).toBeLessThan(Math.PI * 9 * 5 * 1.15)
    expect(g.count()).toBe(before - removed)
    g.reset()
    expect(g.count()).toBe(before)
  })

  test('a round stock is a cylinder, not a box', () => {
    const g = new StockGrid([-10, -10, 0], [10, 10, 10], 0.5, true, 10)
    expect(g.occupied([9.5, 0, 5])).toBe(true)
    expect(g.occupied([9, 9, 5])).toBe(false)
    expect(g.count() * g.cellVolume).toBeGreaterThan(Math.PI * 100 * 10 * 0.95)
  })

  test('touching the surface is not being inside it', () => {
    const g = block()
    expect(g.deepOccupied([0, 0, -0.5], 0.6)).toBe(false)
    expect(g.deepOccupied([0, 0, -5], 0.6)).toBe(true)
  })
})

describe('cutting a program', () => {
  test('feed moves cut the stock; rapids do not', () => {
    const g = block()
    const sim = run('(X - SIDE A)\nT1 M6\nM3 S3000\nG0 X0. Y0. Z5.\nG1 Z-4. F100\nG1 X10. F100\nG0 Z5.\nM30', g)
    expect(sim.removed).toBeGreaterThan(300)
    expect(g.occupied([5, 0, -2])).toBe(false)           // cut
    expect(g.occupied([5, 0, -8])).toBe(true)            // below the cut
    expect(sim.issues).toEqual([])
  })

  test('a rapid into uncut material is reported with its line', () => {
    const sim = run('(X - SIDE A)\nG0 X0. Y0. Z5.\nG0 Z-6.\nM30', block())
    expect(sim.issues.map(i => [i.kind, i.line])).toEqual([['stock', 3]])
    expect(sim.issues[0].text).toContain('rapid')
  })

  test('a rapid back out of a hole the tool made itself is fine', () => {
    const sim = run('(X - SIDE A)\nG0 X0. Y0. Z2.\nG1 Z-6. F50\nG0 Z5.\nM30', block())
    expect(sim.issues).toEqual([])
  })

  test('the holder rubs the material when the cutter is too short for the pocket', () => {
    // Cutter 15 long, shank 30 long, but the stock is raised 20 mm round the tool: use a tall block
    const tall = new StockGrid([-30, -30, -60], [30, 30, 0], 1, false, 0)
    const bad = run('(X - SIDE A)\nG0 X0. Y0. Z2.\nG1 Z-12. F50\nG1 X10. F50\nM30', tall, { toolFor: () => ({ ...endMill, cutLen: 5, shankDia: 3, shankLen: 4 }) })
    expect(bad.issues.some(i => i.kind === 'stock' && /holder|shank/.test(i.text))).toBe(true)
  })

  test('the stock is not cut when the tool misses it', () => {
    const g = block()
    const sim = run('(X - SIDE A)\nG0 X40. Y0. Z5.\nG1 Z-4. F100\nM30', g)
    expect(sim.removed).toBe(0)
  })

  test('advance stops at the budget and carries on', () => {
    const g = block()
    const lines = ['(X - SIDE A)', 'G0 X0. Y0. Z5.']
    for (let i = 0; i < 40; i++) lines.push(`G1 X${i % 2 ? 10 : 0}. Z${-1 - (i % 3)}. F100`)
    const sim = new StockRun({ segs: parseNc(lines.join('\n'), 'MILL_A').segs, toLocalPoint: q => q, mode: 'MILL_A', rot, grid: g, fixtures: [], toolFor: () => endMill })
    sim.advance(10, 5000)
    expect(sim.cursor).toBe(10)
    sim.advance(1e9, 5000)
    expect(sim.finished).toBe(true)
    sim.reset()
    expect(sim.cursor).toBe(0)
    expect(g.count()).toBe(40 * 40 * 20)
  })
})

describe('fixtures', () => {
  const stock = autoStock({ lo: [-15, -15, -15], hi: [15, 15, 0], R: 21 }, false, 2, null)
  const part = { lo: [-15, -15, -15] as [number, number, number], hi: [15, 15, 0] as [number, number, number] }

  test('distance to boxes and cylinders', () => {
    expect(distToFixture([0, 0, 5], { name: 'b', kind: 'box', lo: [-1, -1, -1], hi: [1, 1, 1] })).toBe(4)
    expect(distToFixture([0, 0, 0], { name: 'b', kind: 'box', lo: [-1, -1, -1], hi: [1, 1, 1] })).toBe(0)
    expect(distToFixture([8, 0, 5], { name: 'c', kind: 'cyl', r: 5, z0: 0, z1: 10 })).toBe(3)
    expect(distToFixture([0, 0, 12], { name: 'c', kind: 'cyl', r: 5, z0: 0, z1: 10 })).toBe(2)
  })

  test('a vice sits under side A and a chuck behind a lathe part', () => {
    const settings = defaultFixtureSettings(stock, 15)
    const vice = buildFixtures('MILL_A', stock, part, settings)
    expect(vice.map(f => f.name)).toEqual(['vice base', 'vice jaw', 'vice jaw'])
    // The base is below the part's back face, jaws reach `viceGrip` up from it
    const base = vice[0] as Extract<typeof vice[0], { kind: 'box' }>
    expect(base.hi[2]).toBe(-15)
    expect(buildFixtures('MILL_A', stock, part, { ...settings, on: false })).toEqual([])
    const round = autoStock({ lo: [-20, -20, -50], hi: [20, 20, 0], R: 20 }, true, 3, null)
    const lathe = buildFixtures('LATHE_A', round, { lo: [-20, -20, -50], hi: [20, 20, 0] }, defaultFixtureSettings(round, 50))
    expect(lathe.map(f => f.name)).toEqual(['jaws', 'chuck'])
    const jaws = lathe[0] as Extract<typeof lathe[0], { kind: 'cyl' }>
    expect(jaws.z0).toBe(-30)                            // 20 mm of grip from the part's back end
    expect(jaws.z1).toBeLessThan(jaws.z0)                // jaws lie behind the face, away from the tool
    // Side B mirrors it
    const b = buildFixtures('LATHE_B', round, { lo: [-20, -20, -50], hi: [20, 20, 0] }, defaultFixtureSettings(round, 50))[0] as typeof jaws
    expect(b.z0).toBe(-20)
    expect(b.z1).toBeGreaterThan(b.z0)
  })

  test('the holder hits the vice jaw on a rapid; the cutter alone would not', () => {
    const g = new StockGrid([-17, -17, -17], [17, 17, 0], 1, false, 0)
    const fixtures = buildFixtures('MILL_A', stock, part, defaultFixtureSettings(stock, 15))
    // Down beside the stock, in the jaw's footprint (x 17..42): the 6 mm cutter goes between nothing but the jaw is there
    const sim = run('(X - SIDE A)\nG0 X30. Y0. Z20.\nG0 Z-12.\nM30', g, { fixtures })
    expect(sim.issues.some(i => i.kind === 'fixture' && i.line === 3 && i.text.includes('vice jaw'))).toBe(true)
    // Over the middle at a safe height: no fixture hit
    const safe = run('(X - SIDE A)\nG0 X0. Y0. Z20.\nG0 X5.\nM30', new StockGrid([-17, -17, -17], [17, 17, 0], 1, false, 0), { fixtures })
    expect(safe.issues).toEqual([])
  })

  test('the finished part is checked with the tool body, not just the tip', () => {
    const g = new StockGrid([-17, -17, -17], [17, 17, 0], 1, false, 0)
    const sim = run('(X - SIDE A)\nG0 X0. Y0. Z5.\nG1 Z-2. F100\nM30', g, { inPart: p => p[2] > 3 && p[2] < 30 })
    expect(sim.issues.some(i => i.kind === 'part' && i.line === 3)).toBe(true)
  })
})

describe('material left and over-cut', () => {
  // The model is the block's middle 20 x 20 x 10 (top at -5): everything outside it is to be removed
  const model = (grid: StockGrid) => {
    const m = new Uint8Array(grid.data.length)
    fillModel(grid, m, p => Math.abs(p[0]) < 10 && Math.abs(p[1]) < 10 && p[2] < -5, 0, grid.data.length)
    return m
  }

  test('uncut stock is material left; cutting away the excess leaves none', () => {
    const g = block()
    const m = model(g)
    const before = compareStock(g, m)
    expect(before.overCells).toBe(0)
    expect(before.leftCells).toBeGreaterThan(40 * 40 * 20 - 20 * 20 * 15 - 2500)
    // Take the top 15 mm layer off
    g.cut([0, 0, -5], [0, 0, 1], 40, 10, false)
    // A layer of the cylinder-cleared cells; what stays: below -5 of the block, i.e. the 15 mm below. Now the model is inside it
    const after = compareStock(g, m)
    expect(after.overCells).toBe(0)
    expect(after.leftVolume).toBeLessThan(before.leftVolume)
  })

  test('cutting into the model is over-cut, deeper than one voxel from its surface', () => {
    const g = block()
    const m = model(g)
    g.cut([0, 0, -12], [0, 0, 1], 4, 12, false)           // a hole in the middle of the model
    const c = compareStock(g, m)
    expect(c.overCells).toBeGreaterThan(100)
    expect(c.overVolume).toBeCloseTo(c.overCells * g.cellVolume, 9)
    // The model's own surface is within a voxel of the stock face: not counted either way
    const none = compareStock(block(), model(block()))
    expect(none.overCells).toBe(0)
  })
})

describe('small helpers', () => {
  test('the stock a lathe program says', () => {
    expect(stockFromCode('%\n(STOCK DIA 62 - LENGTH 105.5)\nG0')).toEqual({ dia: 62, length: 105.5 })
    expect(stockFromCode('G0 X1')).toBeNull()
    const s = autoStock({ lo: [-20, -20, -50], hi: [20, 20, 0], R: 20 }, true, 3, { dia: 62, length: 110 })
    expect(s.R).toBe(31)
    expect([s.lo[2], s.hi[2]]).toEqual([-80, 30])
  })

  test('the cutter diameter from a tool label', () => {
    expect(diameterFromLabel('T1 D10 flat end mill')).toBe(10)
    expect(diameterFromLabel('DRILL 6.5 MM')).toBe(6.5)
    expect(diameterFromLabel('Ø12 ball nose')).toBe(12)
    expect(diameterFromLabel('face mill')).toBeNull()
  })

  test('the tool body runs tip to holder', () => {
    const pts = bodyPoints([0, 0, 0], [0, 0, 1], endMill)
    expect(pts[0].part).toBe('cut')
    expect(pts[pts.length - 1].h).toBe(85)
    expect(pts[pts.length - 1].r).toBe(20)
    expect(bodyPoints([1, 2, 3], [1, 0, 0], { ...endMill, nose: true, cutDia: 1.6 })).toHaveLength(1)
  })
})
