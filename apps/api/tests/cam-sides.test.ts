// More clampings on a 3-axis machine for the sides of a part (indexed.ts → reclampSetups).
import { describe, expect, test } from 'bun:test'
import { findFeatures, type Hole } from '@/modules/cam/features'
import { reclampSetups, toModel } from '@/modules/cam/indexed'
import type { MillSettings } from '@/modules/cam/mill'
import { readStepSolid } from '@/modules/cam/step'
import { flange } from './helpers/stepWriter'
import { solidBuilder } from './helpers/surfaceModels'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const settings = { mill, holderDia: 40, stickOut: 50 }
type P = [number, number, number]

/** A block 100 × 60 × 40: two Ø6 holes 15 deep from the top, a Ø8 hole 20 deep into the +X side, a Ø5 hole 12 deep into the front (-Y) */
function sideBlock() {
  const b = solidBuilder()
  const P = (x: number, y: number, z: number): P => [x, y, z]
  b.flat([P(0, 0, 0), P(0, 60, 0), P(100, 60, 0), P(100, 0, 0)], [0, 0, -1])
  const top = [[20, 15], [80, 45]] as const
  b.flat([P(0, 0, 40), P(100, 0, 40), P(100, 60, 40), P(0, 60, 40)], [0, 0, 1], top.map(([x, y]) => ({ c: P(x, y, 40), r: 3 })))
  for (const [x, y] of top) b.hole(P(x, y, 40), [0, 0, 1], 3, 15, [1, 0, 0])
  b.flat([P(100, 0, 0), P(100, 60, 0), P(100, 60, 40), P(100, 0, 40)], [1, 0, 0], [{ c: P(100, 30, 20), r: 4 }])
  b.hole(P(100, 30, 20), [1, 0, 0], 4, 20, [0, 1, 0])
  b.flat([P(0, 0, 0), P(0, 0, 40), P(0, 60, 40), P(0, 60, 0)], [-1, 0, 0])
  b.flat([P(0, 0, 0), P(100, 0, 0), P(100, 0, 40), P(0, 0, 40)], [0, -1, 0], [{ c: P(50, 0, 20), r: 2.5 }])
  b.hole(P(50, 0, 20), [0, -1, 0], 2.5, 12, [1, 0, 0])
  b.flat([P(0, 60, 0), P(0, 60, 40), P(100, 60, 40), P(100, 60, 0)], [0, 1, 0])
  return b.text()
}

describe('a block with holes in its sides', () => {
  const solid = readStepSolid(sideBlock())
  const part = findFeatures(solid)

  test('the side holes are not drilled from the two ends', () => {
    expect(part.turned).toBe(false)
    expect(part.holes.filter(h => h.side !== 'R').map(h => h.dia)).toEqual([6, 6])
    expect(part.holes.filter(h => h.side === 'R').map(h => h.dia).sort()).toEqual([5, 8])
  })

  const { setups, warnings } = reclampSetups(solid, part, settings, 'BLOCK')

  test('one clamping per side, each with its hole', () => {
    expect(warnings).toEqual([])
    expect(setups.map(s => s.holes.map(h => h.dia))).toEqual(expect.arrayContaining([[8], [5]]))
    expect(setups).toHaveLength(2)
    for (const s of setups) expect(s.refused).toEqual([])
  })

  test('the side\'s X Y Z give the hole back in the model; zero at the part\'s corner and top', () => {
    const ring = (p: P, q: P) => { for (let i = 0; i < 3; i++) expect(p[i]).toBeCloseTo(q[i], 3) }
    for (const s of setups) {
      const h = s.holes[0]
      const want: [P, P] = h.dia === 8 ? [[100, 30, 20], [80, 30, 20]] : [[50, 0, 20], [50, 12, 20]]
      ring(toModel(s.frame, [h.x, h.y, h.top]), want[0])
      ring(toModel(s.frame, [h.x, h.y, h.bottom]), want[1])
      expect(h).toMatchObject({ top: 0, bottom: h.dia === 8 ? -20 : -12, through: false, flat: true, side: 'A' })
      // Every point of the part is at X ≥ 0, Y ≥ 0 and Z ≤ 0 in this clamping
      expect(h.x).toBeGreaterThan(0)
      expect(h.y).toBeGreaterThan(0)
    }
  })

  test('each program is plain 3-axis code on G54 that says how to clamp and where zero is', () => {
    for (const s of setups) {
      const code = s.program!.code
      expect(code).toContain('G54 G00')
      expect(code).toContain('LEFT FRONT CORNER OF THE PART SEEN FROM ABOVE')
      expect(code).not.toMatch(/G68|CYCLE800|\bA-?\d|G00 C/)
      expect(s.program!.notes[0]).toContain('setup A\'s top face towards the back')
      expect(s.label).toMatch(/^side [+-][XY]$/)
    }
    // Different program numbers; the title names the clamping
    expect(new Set(setups.map(s => /^O(\d+)/m.exec(s.program!.code)?.[1])).size).toBe(2)
    expect(setups.map(s => /^O\d+ \((.*)\)$/m.exec(s.program!.code)?.[1]).sort()).toEqual(expect.arrayContaining([expect.stringMatching(/^BLOCK C\d - SIDE (PLUS|MINUS) [XY] MILLING AND DRILLING$/)]))
    const siemens = reclampSetups(solid, part, { ...settings, mill: { ...mill, dialect: 'SIEMENS' } }, 'BLOCK')
    expect(siemens.setups[0].program!.code.split('\n')[0]).toMatch(/^; BLOCK C1 - SIDE (PLUS|MINUS) [XY] MILLING AND DRILLING$/)
  })
})

describe('a turned part\'s radial holes, with no 4th axis', () => {
  const base = findFeatures(readStepSolid(flange()))
  // Two Ø6 cross holes through the Ø50 hub 12 from end A, at 0° and 90° (as features.ts gives radial holes)
  const radial = (angle: number): Hole => ({ dia: 6, x: -12, y: 25, top: 0, bottom: -13, through: true, flat: false, side: 'R', angle, note: null })
  const part = { ...base, holes: [...base.holes, radial(0), radial(90), radial(90.04), { ...radial(30), note: 'Angled hole: not drilled by this program' }] }
  const { setups, warnings } = reclampSetups(readStepSolid(flange()), part, settings, 'FLANGE')

  test('one V-block clamping per angle; a noted hole is left out', () => {
    expect(warnings).toEqual([])
    expect(setups.map(s => [s.label, s.holes.length])).toEqual([['radial 0°', 1], ['radial 90°', 2]])
  })

  test('the hole in the clamping\'s X Y Z: X from end A, Y on the axis, Z from the top of the largest diameter', () => {
    const h = setups[0].holes[0]
    expect(h).toMatchObject({ x: 12, y: 0, top: -25, bottom: -38, side: 'A', angle: null })
    const mouth = toModel(setups[0].frame, [h.x, h.y, h.top])
    for (let i = 0; i < 3; i++) expect(mouth[i]).toBeCloseTo(h.mouth[i], 6)
    expect(setups[0].zero).toBe('X0 = end A face, Y0 = part axis, Z0 = top of the largest diameter (Ø100)')
    expect(setups[0].program!.code).toContain('TOP OF THE LARGEST DIAMETER')
    expect(setups[1].program!.code).toContain('(FLANGE C2 - RADIAL 90 DEG MILLING AND DRILLING)')
  })
})
