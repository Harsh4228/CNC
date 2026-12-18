import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures, type PartFeatures } from '@/modules/cam/features'
import { lathePrograms, type LatheSettings } from '@/modules/cam/lathe'
import { latheHandSchema } from '@/modules/cam/cam.validation'
import { defaultGenerateInput } from '@/modules/cam/cam.defaults'
import { FACE_SOURCES, faceMillDefault, planFace, type FaceMillItem } from '@/modules/cam/latheFace'
import { flange, stepWriter } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
/** A plain Ã˜50 shaft, 60 long */
const shaft = () => {
  const s = stepWriter()
  s.cylinder(0, 60, 25, true)
  s.disc(0, [[0, 0, 25]], false)
  s.disc(60, [[0, 0, 25]])
  return findFeatures(readStepSolid(s.text()))
}
/** Ã˜50 shaft that steps to Ã˜40 at 30 */
const stepped = () => {
  const s = stepWriter()
  s.cylinder(0, 30, 20, true)
  s.disc(30, [[0, 0, 25], [0, 0, 20]], false)
  s.cylinder(30, 60, 25, true)
  s.disc(0, [[0, 0, 20]], false)
  s.disc(60, [[0, 0, 25]])
  return findFeatures(readStepSolid(s.text()))
}
const live = { on: false, tool: 'T1414', drillDia: null, driveOn: 'M154', driveOff: 'M155', spindleOn: 'M13', spindleOff: 'M15', cClamp: 'M10', cUnclamp: 'M11', rpm: 2000, feedRev: 0.05, peck: 0, cOffset: 0, cReverse: false }
const run = (over: Partial<LatheSettings>, p: PartFeatures = shaft()) => lathePrograms(p, { ...lathe, live, ...over }, none, 'Part')
const face = (items: FaceMillItem[], over = {}, ctl: 'FANUC' | 'HAAS' | 'MITSUBISHI' = 'FANUC') => ({ controller: ctl, faceMill: { ...faceMillDefault, on: true, dia: 8, items, ...over } })
const pocket: FaceMillItem = { face: 'END', end: 'A', cx: 8, cy: 3, c: 0, zc: 0, length: 20, width: 12, depth: 3 }
const od: FaceMillItem = { face: 'OD', end: 'A', cx: 0, cy: 4, c: 90, zc: 30, length: 20, width: 12, depth: 21 }
const block = (code: string) => { const c = code.split('\n'); const i = c.indexOf('(LIVE TOOL POCKETS)'); return c.slice(i, c.indexOf('M01', i)) }

describe('lathe pockets with the Y axis or polar interpolation', () => {
  test('off, or no items, leaves the programs byte for byte as they were', () => {
    const base = run({}).map(s => s.code)
    expect(run({ faceMill: { ...faceMillDefault, items: [pocket] } }).map(s => s.code)).toEqual(base)
    expect(run(face([])).map(s => s.code)).toEqual(base)
  })
  test('Y axis, end face: plain G01 moves, plane G17 then G18, rows stepped across, X written as diameters', () => {
    const [a] = run(face([pocket], { mode: 'Y_AXIS' }))
    expect(a.steps.find(s => s.key === 'LIVE_FACE')!.kind).toBe('LIVE')
    const b = block(a.code)
    expect(b).toContain('G17'); expect(b).toContain('G18'); expect(b).toContain('M154')
    expect(b.some(l => /G0?[23]\b/.test(l))).toBe(false)
    expect(b.some(l => /G4[12]\b/.test(l.replace(/\(.*\)/, '')))).toBe(false)
    // tool centre X from 8-6=2 to 8+6=14 mm radius = diameters 4 and 28; rows from Y 3-2 to 3+2
    expect(b.join('\n')).toContain('G00 X4. Y1.')
    expect(b.filter(l => l.startsWith('G01 X')).map(l => /X([\d.]+)/.exec(l)![1])).toContain('28.')
    expect(b.filter(l => /^G01 Y/.test(l)).map(l => /Y([\d.]+)/.exec(l)![1]).slice(0, 1)).toEqual(['5.'])
  })
  test('polar mode, Fanuc / Mitsubishi: G12.1 and G13.1 each alone in a block, hypothetical axis C, X in diameters, tool at C0 first', () => {
    for (const ctl of ['FANUC', 'MITSUBISHI'] as const) {
      const b = block(run(face([pocket], { mode: 'POLAR' }, ctl))[0].code)
      expect(b).toContain('G12.1'); expect(b).toContain('G13.1')
      expect(b.join('\n')).toContain('(POLAR X IN DIAMETER)')
      const on = b.indexOf('G12.1')
      expect(b[on - 2]).toMatch(/^G00 X4\. C0\./)
      expect(b.filter(l => /^G01 C/.test(l)).length).toBeGreaterThan(1)
      expect(b.some(l => /G96/.test(l))).toBe(false)
    }
  })
  test('polar mode, Haas: G112 / G113 with Y, plane G17, X as radius', () => {
    const b = block(run(face([pocket], { mode: 'POLAR' }, 'HAAS'))[0].code)
    expect(b).toContain('G112'); expect(b).toContain('G113'); expect(b).toContain('G17'); expect(b).toContain('(POLAR X IN RADIUS)')
    expect(b.join('\n')).toContain('G00 X2. C0.')
    expect(b.some(l => /^G01 Y/.test(l))).toBe(true)
  })
  test('outside pocket with the Y axis uses plane G19, off the centre line', () => {
    const b = block(run(face([od], { mode: 'Y_AXIS' }))[0].code)
    expect(b).toContain('G19'); expect(b.at(-4)).toBeDefined()
    expect(b.join('\n')).toContain('G00 C90.')
    expect(b.filter(l => /^G01 X/.test(l)).length).toBeGreaterThan(1)
  })
  test('refused in plain words', () => {
    expect(() => run(face([{ ...pocket, width: 6 }]))).toThrow('smaller than the Ø8 mm tool')
    expect(() => run(face([{ ...pocket, length: 10, width: 12 }]))).toThrow('give the long side as the length')
    expect(() => run(face([{ ...pocket, depth: 12 }], { reach: 10 }))).toThrow('reaches 10 mm')
    expect(() => run(face([{ ...pocket, cx: 20 }]))).toThrow('far corner')
    expect(() => run(face([{ ...pocket, cx: 0 }], { mode: 'Y_AXIS' }))).toThrow('below the centre line')
    expect(() => run(face([pocket], { yTravel: 2 }))).toThrow('Y axis travels')
    expect(() => run(face([od], { mode: 'POLAR' }))).toThrow('end face only')
    expect(() => run(face([{ ...od, depth: 24.9 }]))).toThrow('only')
    expect(() => run(face([{ ...od, cy: 11 }]))).toThrow('narrower')
    expect(() => run(face([pocket], { stepover: 9 }))).toThrow('not more than the tool diameter')
    expect(() => run({ ...face([pocket]), live: { ...live, driveOn: '' } })).toThrow('needs the M-code to engage the live tool')
  })
  test('a pocket across the axis is made in polar mode (X goes negative) and refused with the Y axis unless the machine can go below centre', () => {
    const across = { ...pocket, cx: 0, cy: 0 }
    expect(block(run(face([across], { mode: 'POLAR' }))[0].code).join('\n')).toContain('X-')
    expect(() => run(face([across], { mode: 'Y_AXIS' }))).toThrow('below the centre line')
    expect(block(run(face([across], { mode: 'Y_AXIS', xBelow: 10 }))[0].code).join('\n')).toContain('X-')
  })
  test('would break into a bore: refused', () => {
    const t = stepWriter()
    t.cylinder(0, 60, 25, true); t.cylinder(0, 60, 20, false)
    t.disc(0, [[0, 0, 25], [0, 0, 20]], false); t.disc(60, [[0, 0, 25], [0, 0, 20]])
    const tube = findFeatures(readStepSolid(t.text()))
    expect(() => run(face([{ ...pocket, cx: 10, cy: 0 }]), tube)).toThrow('break into the bore')
  })
  test('planFace gives rows that end exactly on the pocket walls', () => {
    const rad = { outer: () => 25, inner: () => 0 }
    const p = planFace(pocket, { ...faceMillDefault, on: true }, rad, 60)
    expect(p.rows.map(r => r.b)).toEqual([1, 5])
    expect(p.levels).toEqual([-1, -2, -3])
  })
})

describe('live tool G83 front drilling: Haas only', () => {
  const flangePart = findFeatures(readStepSolid(flange()))
  const g = (axialCycle: 'MOVES' | 'G83', ctl: 'FANUC' | 'HAAS' | 'MITSUBISHI', peck = 0) =>
    lathePrograms(flangePart, { ...lathe, controller: ctl, live: { ...live, on: true, axialCycle, peck } }, none, 'Part')
  test('Haas: G83 X C Q R Z F with absolute R and Z, then G80; no peck word on a shallow hole uses G81', () => {
    const code = g('G83', 'HAAS', 4)[0].code
    expect(code).toMatch(/G81 X80\. C0\. R-23\. Z-43\.4 F100/)
    const deep = lathePrograms(findFeatures(readStepSolid(flange())), { ...lathe, controller: 'HAAS', live: { ...live, on: true, axialCycle: 'G83', peck: 4, drillDia: 8 } }, none, 'Part')[0].code
    expect(deep).toContain('G80')
    expect(g('MOVES', 'HAAS')[0].code).not.toContain('G81 X')
  })
  test('Fanuc and Mitsubishi: refused in words', () => {
    expect(() => g('G83', 'FANUC')).toThrow('Haas control only')
    expect(() => g('G83', 'MITSUBISHI')).toThrow('Haas control only')
  })
  test('the schema accepts only the two choices', () => {
    expect(latheHandSchema.shape.lathe.shape.live.safeParse({ ...live, axialCycle: 'G83' }).success).toBe(true)
    expect(latheHandSchema.shape.lathe.shape.live.safeParse({ ...live, axialCycle: 'G84' }).success).toBe(false)
  })
})

describe('sources', () => { test('every word has a source and a confidence', () => { expect(FACE_SOURCES.length).toBeGreaterThan(4); expect(FACE_SOURCES.every(s => s.source && s.url.startsWith('https://') && s.confidence)).toBe(true) }) })
