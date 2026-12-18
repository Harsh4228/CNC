import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures, type PartFeatures } from '@/modules/cam/features'
import { lathePrograms, type LatheSettings } from '@/modules/cam/lathe'
import { latheHandSchema } from '@/modules/cam/cam.validation'
import { defaultGenerateInput } from '@/modules/cam/cam.defaults'
import { liveMillDefault, liveTapDefault, fillTemplate, type LiveMillItem, type LiveTapItem } from '@/modules/cam/latheLive'
import { stepWriter } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
/** A plain Ø50 shaft, 60 long */
const shaft = () => {
  const s = stepWriter()
  s.cylinder(0, 60, 25, true)
  s.disc(0, [[0, 0, 25]], false)
  s.disc(60, [[0, 0, 25]])
  return findFeatures(readStepSolid(s.text()))
}
/** Ø50 shaft that steps to Ø40 at 30 */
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
const run = (over: Partial<LatheSettings>, p: PartFeatures = shaft(), plan?: Parameters<typeof lathePrograms>[4]) => lathePrograms(p, { ...lathe, live, ...over }, none, 'Part', plan)
const mill = (items: LiveMillItem[], over = {}) => ({ liveMill: { ...liveMillDefault, on: true, dia: 30, items, ...over } })
const slot: LiveMillItem = { kind: 'SLOT', end: 'A', c: 90, z1: 5, z2: 35, floor: 20, width: 30 }
const flat: LiveMillItem = { kind: 'FLAT', end: 'A', c: 0, z1: 5, z2: 35, floor: 22, width: 0 }
const tapWords = { ...liveTapDefault, on: true, spindleTap: 'M13', cycleAxial: 'G84 X{X} C{C} Z{Z} R{R} F{F}', cycleRadial: 'G88 X{X} C{C} Z{Z} R{R} F{F}', cancel: 'G80' }
const tap = (items: LiveTapItem[], over = {}) => ({ liveTap: { ...tapWords, items, ...over } })
const axialTap: LiveTapItem = { face: 'AXIAL', end: 'A', c: 45, radius: 15, z: 0, dia: 8, pitch: 1.25, depth: 12 }
const radialTap: LiveTapItem = { face: 'RADIAL', end: 'A', c: 180, radius: 0, z: 30, dia: 6, pitch: 1, depth: 10 }

describe('lathe live tooling: flats and slots', () => {
  test('off, or no items, leaves the programs byte for byte as they were', () => {
    const base = run({}).map(s => s.code)
    expect(run({ liveMill: { ...liveMillDefault, items: [slot] }, liveTap: { ...liveTapDefault, items: [axialTap] } }).map(s => s.code)).toEqual(base)
    expect(run(mill([])).map(s => s.code)).toEqual(base)
  })
  test('a slot is written as plain moves at its C angle, stepped down to the floor, between the tool centres', () => {
    const [a] = run(mill([slot]))
    expect(a.steps.map(s => s.key)).toContain('LIVE_MILL')
    expect(a.steps.find(s => s.key === 'LIVE_MILL')!.kind).toBe('LIVE')
    const c = a.code.split('\n')
    const start = c.indexOf('(LIVE TOOL FLATS AND SLOTS)')
    const block = c.slice(start, c.indexOf('M01', start))
    expect(block).toContain('M154')
    expect(block).toContain('G00 C90.')
    // centre travel: 5 + 15 = 20 from the face to 35 - 15 = 20 -> a slot exactly as long as the tool + 0 means from -20 to -20
    expect(block.join('\n')).toContain('G00 Z-20.')
    expect(block.filter(l => l.startsWith('G01 X')).map(l => Number(/X([\d.]+)/.exec(l)![1]))).toEqual([48, 46, 44, 42, 40])
    expect(block.at(-3)).toContain('M15')
    expect(a.notes.join(' ')).toContain('Live tool flats and slots: 1 made')
  })
  test('a longer slot cuts along Z at the feed, back and forth between levels', () => {
    const [a] = run(mill([{ ...slot, z2: 45 }]))
    const c = a.code.split('\n')
    const moves = c.slice(c.indexOf('(LIVE TOOL FLATS AND SLOTS)')).filter(l => /^G01 Z/.test(l))
    expect(moves.map(l => /Z(-?[\d.]+)/.exec(l)![1])).toEqual(['-30.', '-20.', '-30.', '-20.', '-30.'])
    expect(moves.every(l => l.endsWith('F200.'))).toBe(true)
  })
  test('a flat narrower than the tool is made; the floor is a plane at the given distance', () => {
    const [a] = run(mill([flat]))
    expect(a.code).toContain('G01 X44. F60.')
  })
  test('refused in plain words', () => {
    expect(() => run(mill([{ ...flat, floor: 18 }]))).toThrow('can only make a flat narrower than itself')
    expect(() => run(mill([{ ...slot, width: 20 }]))).toThrow('they must match within 0.05 mm')
    expect(() => run(mill([{ ...slot, z2: 20 }]))).toThrow('shorter than the Ø30 mm tool')
    expect(() => run(mill([{ ...slot, z2: 70 }]))).toThrow('the part is 60 mm long')
    expect(() => run(mill([{ ...slot, floor: 24.9 }]))).toThrow('only')
    expect(() => run(mill([{ ...slot, floor: 5 }], { reach: 10 }))).toThrow('reaches 10 mm')
    expect(() => run(mill([{ ...slot, z1: 20, z2: 50 }]), stepped())).toThrow('outside diameter changes along it')
  })
  test('the M-codes are the machine\'s: a missing one refuses', () => {
    expect(() => run({ ...mill([slot]), live: { ...live, driveOn: '' } })).toThrow('needs the M-code to engage the live tool')
    expect(() => run({ ...mill([slot]), live: { ...live, cClamp: 'clamp' } })).toThrow('clamp / rigid tapping words')
  })
  test('would break into a bore: refused', () => {
    const t = stepWriter()
    t.cylinder(0, 60, 25, true); t.cylinder(0, 60, 20, false)
    t.disc(0, [[0, 0, 25], [0, 0, 20]], false); t.disc(60, [[0, 0, 25], [0, 0, 20]])
    const tube = findFeatures(readStepSolid(t.text()))
    expect(() => run(mill([{ ...slot, floor: 20.2 }]), tube)).toThrow('break into the bore')
  })
  test('it must come after finish outside', () => {
    const keys = run(mill([slot]))[0].steps.map(s => s.key)
    const before = ['LIVE_MILL', ...keys.filter(k => k !== 'LIVE_MILL')].map(key => ({ key }))
    expect(() => run(mill([slot]), shaft(), { A: before })).toThrow('must come after finish outside')
  })
  test('the work zero moves every Z of it', () => {
    const base = run(mill([{ ...slot, z2: 45 }]))[0].code
    const z = run({ ...mill([{ ...slot, z2: 45 }]), zero: { A: { from: 'STOCK', depth: 0, word: 'NONE' }, B: { from: 'FACE', depth: 0, word: 'NONE' } } })[0].code
    const pick = (t: string) => t.split('\n').filter(l => /^G01 Z/.test(l)).map(l => Number(/Z(-?[\d.]+)/.exec(l)![1]))
    expect(pick(z).map((v, i) => Math.round((v - pick(base)[i]) * 1000) / 1000)).toEqual(pick(z).map(() => -2))
  })
})

describe('lathe live tooling: tapping with the machine\'s own words', () => {
  test('axial: positions, then the typed cycle line with our numbers, then the typed cancel', () => {
    const [a] = run(tap([axialTap]))
    const c = a.code.split('\n')
    const i = c.findIndex(l => l.startsWith('G84'))
    expect(c[i]).toBe('G84 X30. C45. Z-12. R2. F1.25')
    expect(c[i + 1]).toBe('G80')
    expect(c.slice(c.indexOf('(LIVE TOOL TAPPING, END FACE)'))).toContain('G99')
    expect(c.join('\n')).toContain('G97 S500 M13')
    expect(a.steps.map(s => s.key)).toContain('LIVE_TAP_AXIAL')
    expect(a.notes.join(' ')).toContain('Drill the holes first')
  })
  test('radial, and the feed per minute mode', () => {
    const [a] = run(tap([radialTap], { feedMode: 'PER_MIN', rigidOn: 'M29', rigidOff: 'M28' }))
    const c = a.code.split('\n')
    const i = c.findIndex(l => l.startsWith('G88'))
    expect(c[i]).toBe('G88 X30. C180. Z-30. R54. F500.')
    expect(c).toContain('M29')
    expect(c).toContain('M28')
    expect(c).toContain('G98')
  })
  test('refused when the words are not set', () => {
    expect(() => run(tap([axialTap], { cycleAxial: '' }))).toThrow("needs the machine's tapping cycle line")
    expect(() => run(tap([radialTap], { cycleRadial: '' }))).toThrow("needs the machine's tapping cycle line")
    expect(() => run(tap([axialTap], { cancel: '' }))).toThrow('word that cancels the tapping cycle')
    expect(() => run(tap([axialTap], { spindleTap: '' }))).toThrow('start the live tool for tapping')
    expect(() => run(tap([axialTap], { rigidOn: 'M29' }))).toThrow('both the rigid tapping on and off')
    expect(() => run(tap([axialTap], { cycleAxial: 'G84 X{Q}' }))).toThrow('is not accepted')
    expect(() => run({ ...tap([axialTap]), live: { ...live, spindleOff: '' } })).toThrow('stop the live tool')
  })
  test('refused when the thread would not sit in metal', () => {
    expect(() => run(tap([{ ...axialTap, radius: 22 }]))).toThrow('less than 0.5 mm of wall')
    expect(() => run(tap([{ ...axialTap, radius: 2 }]))).toThrow('too near it')
    expect(() => run(tap([{ ...axialTap, depth: 59.5 }]))).toThrow('less than 1 mm to the back')
    expect(() => run(tap([{ ...radialTap, z: 2 }]))).toThrow('too near an end')
    expect(() => run(tap([{ ...radialTap, z: 31 }]), stepped())).toThrow('not one plain diameter')
    expect(() => run(tap([{ ...radialTap, depth: 3 }]))).toThrow('less than one diameter')
    expect(() => run(tap([{ ...radialTap, depth: 26 }]))).toThrow('passes the axis')
  })
  test('the template filler accepts only G-word lines', () => {
    const v = { X: '1.', C: '2.', Z: '3.', R: '4.', F: '5.', S: '6' }
    expect(fillTemplate('g84 x{X} z{Z}', 'end face', v)).toBe('G84 X1. Z3.')
    expect(() => fillTemplate('M03; rm', 'end face', v)).toThrow('is not accepted')
    expect(() => fillTemplate('G84 Z{Z} (hack)', 'end face', v)).toThrow('is not accepted')
  })
})

describe('saved lathe lists keep the new options', () => {
  test('a saved lathe list with flats and tapping passes the same check the code maker uses, and the words are kept as typed', () => {
    const base = defaultGenerateInput()
    const payload = { ...base, lathe: { ...base.lathe, liveMill: { ...liveMillDefault, on: true, items: [slot] }, liveTap: { ...tapWords, items: [axialTap] } }, plan: { A: [{ key: 'LIVE_MILL' }, { key: 'LIVE_TAP_AXIAL' }] } }
    const r = latheHandSchema.parse(payload)
    expect(r.lathe.liveMill.items).toEqual([slot])
    expect(r.lathe.liveTap.cycleAxial).toBe('G84 X{X} C{C} Z{Z} R{R} F{F}')
    expect(r.plan.A?.map(x => x.key)).toEqual(['LIVE_MILL', 'LIVE_TAP_AXIAL'])
  })
  test('an old saved list without them still loads, with both off', () => {
    const base = defaultGenerateInput()
    const old = JSON.parse(JSON.stringify(base)) as Record<string, Record<string, unknown>>
    delete old.lathe.liveMill; delete old.lathe.liveTap
    const r = latheHandSchema.parse({ ...old, plan: {} })
    expect(r.lathe.liveMill.on).toBe(false)
    expect(r.lathe.liveTap.on).toBe(false)
  })
  test('a tapping line with something else in it is refused at the door', () => {
    const base = defaultGenerateInput()
    const bad = { ...base, lathe: { ...base.lathe, liveTap: { ...tapWords, cycleAxial: 'G84 Z{Z}; M30', items: [] } }, plan: {} }
    expect(latheHandSchema.safeParse(bad).success).toBe(false)
  })
})
