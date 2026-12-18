import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import { lathePrograms, type LatheSettings } from '@/modules/cam/lathe'
import { barFeedDefault, subSpindleDefault, barAdvance } from '@/modules/cam/latheSub'
import { stepWriter } from './helpers/stepWriter'

const lathe: LatheSettings = {
  stockDia: null, stockPerSide: 2, preHoleDia: null, depthOfCut: 1, retract: 0.5, finishX: 0.5, finishZ: 0.15,
  roughFeed: 0.25, finishFeed: 0.12, cuttingSpeed: 150, maxRpm: 800, maxSpeedCode: 'G92', home: 'G30', noseComp: true, programNo: 1000,
  tools: { roughOd: 'T0101', finishOd: 'T0505', roughBore: 'T0303', finishBore: 'T0707', grooveOd: 'T0909', grooveBore: 'T1010', threadOd: 'T1111', threadBore: 'T1212' },
  groove: { cut: true, width: 3, feed: 0.06, peck: 2, reach: 10 }, threads: [], threadSpeed: 80,
}
const none = { outer: new Map<number, number>(), inner: new Map<number, number>() }
const shaft = () => {
  const s = stepWriter()
  s.cylinder(0, 60, 25, true)
  s.disc(0, [[0, 0, 25]], false)
  s.disc(60, [[0, 0, 25]])
  return findFeatures(readStepSolid(s.text()))
}
const po = (over = {}) => ({ on: true, end: 'A' as const, tool: 'T1010', width: 3, reach: 30, allowance: 2, feed: 0.08, slowFeed: 0.04, slowRadius: 4, peck: 0, retract: 0.5, chamfer: 0, catcherOut: '', catcherIn: '', ...over })
const bar = (over = {}) => ({ ...barFeedDefault, on: true, feedCode: 'M60', chuckOpen: 'M10', chuckClose: 'M11', ...over })
const sub = (over = {}) => ({ ...subSpindleDefault, on: true, syncOn: 'M200', syncOff: 'M201', subChuckClose: 'M210', subChuckOpen: 'M211', subStart: 'M303', subStop: 'M305', gripLength: 15, axisAtZ0: 100, axisDir: 1 as const, workAxis: 300, ...over })
const zero = { A: { from: 'FACE' as const, depth: 0, word: 'G54' as const }, B: { from: 'FACE' as const, depth: 0, word: 'G55' as const } }
const run = (over: Partial<LatheSettings>, plan?: Parameters<typeof lathePrograms>[4]) => lathePrograms(shaft(), { ...lathe, ...over }, none, 'Part', plan)

describe('bar feed', () => {
  test('off leaves programs byte for byte as they were', () => {
    const base = run({ partOff: po({ end: 'B' }) }).map(s => s.code)
    expect(run({ partOff: po({ end: 'B' }), barFeed: { ...barFeedDefault, feedCode: 'M60' }, subSpindle: { ...subSpindleDefault, syncOn: 'M200' } }).map(s => s.code)).toEqual(base)
  })
  test('advance = face stock + part + left on + blade, written after parting off, with the parts per bar', () => {
    expect(barAdvance(2, 60, 0, 3)).toBe(65)
    const b = run({ partOff: po({ end: 'B', allowance: 0 }), barFeed: bar({ barLength: 3000, remnant: 150 }) })[1]
    const c = b.code.split('\n')
    expect(c.indexOf('(BAR FEED)')).toBeGreaterThan(c.indexOf('(PART OFF)'))
    expect(c.join('\n')).toContain('(ADVANCE 65 MM = FACE 2 + PART 60 + LEFT ON 0 + BLADE 3)')
    expect(c).toContain('M60')
    expect(b.steps.at(-1)!.key).toBe('BAR_FEED')
    expect(b.notes.join(' ')).toContain('about 43 part(s)')
  })
  test('refuses in words: no parting off, missing words, over the stroke, bar too short, not the last step', () => {
    expect(() => run({ partOff: po({ on: false }), barFeed: bar() })).toThrow('switch Part off on')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar({ feedCode: '' }) })).toThrow('make the feeder advance the bar')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar({ mode: 'PULL' }) })).toThrow('bar puller tool')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar({ maxAdvance: 50 }) })).toThrow('at most 50 mm')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar({ barLength: 100, remnant: 50 }) })).toThrow('less than the')
    const steps = run({ partOff: po({ end: 'B' }), barFeed: bar() })[1].steps.map(s => ({ key: s.key }))
    const swap = steps.filter(s => s.key !== 'BAR_FEED' && s.key !== 'PART_OFF')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar() }, { B: [...swap, { key: 'BAR_FEED' }, { key: 'PART_OFF' }] })).toThrow('must come after parting off')
    expect(() => run({ partOff: po({ end: 'B' }), barFeed: bar() }, { B: [...swap, { key: 'BAR_FEED' }] })).toThrow('parting off is left out')
  })
  test('bar pull writes touch, grab, pull', () => {
    const b = run({ partOff: po({ end: 'B' }), barFeed: bar({ mode: 'PULL', pullTool: 'T0909', grabCode: 'M70', releaseCode: 'M71' }) })[1]
    expect(b.code).toContain('(BAR PULL)')
    expect(b.code).toContain('M70')
    expect(b.code).toContain('G01 Z-65. F1500.')
  })
})

describe('sub-spindle', () => {
  const base = { partOff: po(), zero, subSpindle: sub() }
  test('end A: grip, part off, retract in that order; end B uses the sub-spindle words', () => {
    const [a, b] = run(base)
    expect(a.steps.map(s => s.key).slice(-3)).toEqual(['SUB_GRIP', 'PART_OFF', 'SUB_RETRACT'])
    const t = a.code
    expect(t.indexOf('M200')).toBeLessThan(t.indexOf('(PART OFF)'))
    expect(t.indexOf('M210')).toBeLessThan(t.indexOf('(PART OFF)'))
    expect(t.indexOf('M201')).toBeGreaterThan(t.indexOf('(PART OFF)'))
    expect(t).toContain('G01 B85. F1000.')
    expect(t).toContain('G00 B300.')
    expect(b.code).toContain('(RUN IN THE SUB SPINDLE')
    expect(b.code).toContain('M303')
    expect(b.code).not.toContain('M03')
    expect(b.code).toContain('G55')
  })
  test('with a bar feeder the feed comes last, after the retract', () => {
    const [a] = run({ ...base, barFeed: bar() })
    expect(a.steps.map(s => s.key).slice(-4)).toEqual(['SUB_GRIP', 'PART_OFF', 'SUB_RETRACT', 'BAR_FEED'])
  })
  test('refused in plain words', () => {
    expect(() => run({ ...base, subSpindle: sub({ syncOn: '' }) })).toThrow('synchronise the spindles')
    expect(() => run({ ...base, partOff: po({ end: 'B' }) })).toThrow('part off must be at end A')
    expect(() => run({ ...base, partOff: po({ on: false }) })).toThrow('Part off must be switched on')
    expect(() => run({ ...base, partOff: po({ allowance: 0 }) })).toThrow('left on')
    expect(() => run({ ...base, zero: { ...zero, B: { ...zero.B, word: 'NONE' as const } } })).toThrow('own work offset')
    expect(() => run({ ...base, zero: { A: zero.B, B: zero.B } })).toThrow('different work offsets')
    expect(() => run({ ...base, subSpindle: sub({ gripLength: 59 }) })).toThrow('within 2 mm of the cut')
    expect(() => run({ ...base, subSpindle: sub({ gripMin: 10, gripMax: 40 }) })).toThrow('jaw range')
    expect(() => run({ ...base, subSpindle: sub({ axisMin: 0, axisMax: 200 }) })).toThrow('outside its travel')
    expect(() => run({ ...base, subSpindle: sub({ axis: 'W' as 'B' }) })).toThrow('incremental Z')
  })
  test('unsafe step orders are refused', () => {
    const keys = run(base)[0].steps.map(s => s.key)
    const rest = keys.filter(k => !k.startsWith('SUB_') && k !== 'PART_OFF').map(key => ({ key }))
    expect(() => run(base, { A: [...rest, { key: 'PART_OFF' }, { key: 'SUB_GRIP' }, { key: 'SUB_RETRACT' }] })).toThrow('must come before parting off')
    expect(() => run(base, { A: [...rest, { key: 'SUB_GRIP' }, { key: 'SUB_RETRACT' }, { key: 'PART_OFF' }] })).toThrow('must come after parting off')
    expect(() => run(base, { A: [...rest, { key: 'PART_OFF' }] })).toThrow('go together')
    expect(() => run(base, { A: [{ key: 'SUB_GRIP' }, ...rest, { key: 'PART_OFF' }, { key: 'SUB_RETRACT' }] })).toThrow('after the sub-spindle holds the part')
  })
})

describe('fixture for the simulator', () => {
  test('write the programs when asked', async () => {
    if (!process.env.WRITE_SUB_FIXTURES) return
    const [a, b] = run({ partOff: po(), zero, subSpindle: sub(), barFeed: bar() })
    const fs = await import('node:fs')
    fs.writeFileSync('../web/src/lib/fixtures/lathe_sub_A.nc', a.code)
    fs.writeFileSync('../web/src/lib/fixtures/lathe_sub_B.nc', b.code)
  })
})
