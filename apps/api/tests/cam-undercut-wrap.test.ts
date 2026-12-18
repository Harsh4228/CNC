import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, type ManualOperation } from '@/modules/cam/manual'
import { cutterProblem, undercutPlan } from '@/modules/cam/undercut'
import { floorError, moveFeed, wrapSetupProblem } from '@/modules/cam/wrap'
import { checkDialect } from '@/modules/cam/handReport'
import { cam as camSchema } from './helpers/camSchemaPick'
import { block, type Corner } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
// A 100 x 60 x 20 block (work X -50..50, Y -30..30, outer face Z0). One closed pocket, 12 deep: a 16 x 16 square at X -38..-22
// (the relief) with an 8 mm wide throat slot running from it to X 30.
const T = (x: number, y: number): [number, number] => [x + 50, y + 30]
const pocket: Corner[] = [T(-38, -8), T(-22, -8), T(-22, -4), T(30, -4), T(30, 4), T(-22, 4), T(-22, 8), T(-38, 8)].map(at => ({ at }))
const P = findFeatures(readStepSolid(block([{ outline: pocket, floor: 8 }])))
const make = (ops: ManualOperation[], over: Partial<MillSettings> & { machineRotary?: string } = {}) => manualPrograms(P, ops, { ...mill, ...over } as MillSettings, 'Block')

const mt = (): ManualOperation => ({ kind: 'MILL', features: ['P0'], toolNo: 1, toolDia: 6 })
const slot = (o: Partial<ManualOperation> = {}, u: Partial<NonNullable<ManualOperation['undercut']>> = {}): ManualOperation => ({
  kind: 'T_SLOT', features: [], toolNo: 7, toolDia: 12, side: 'A',
  undercut: { axis: 'X', across: 0, from: -30, to: 15, entry: 'RELIEF', throatWidth: 8, depth: 10, headWidth: 12, throatDepth: 4, neckDia: 7, headThick: 5, neckLength: 12, ...u }, ...o,
})
const word = (l: string, k: string) => { const m = l.match(new RegExp(`(?:^| )${k}(-?\\d*\\.?\\d+|-?\\d+\\.)`)); return m ? Number(m[1]) : undefined }

describe('T-slot and dovetail: the cutter against the slot (numbers only)', () => {
  const u = slot().undercut!
  test('a cutter that fits is accepted', () => expect(cutterProblem('T_SLOT', 12, u)).toBeNull())
  test('a neck that does not pass the throat is refused', () => expect(cutterProblem('T_SLOT', 12, { ...u, neckDia: 7.9 })).toMatch(/does not pass the throat/))
  test('a head wider than the slot head is refused', () => expect(cutterProblem('T_SLOT', 14, u)).toMatch(/wider than the slot head/))
  test('a head the neck cannot reach sideways is refused with the widest head that can be made', () => {
    const why = cutterProblem('T_SLOT', 12, { ...u, headWidth: 20 })
    expect(why).toMatch(/cannot make a slot head 20 mm wide/)
    expect(why).toMatch(/widest head is 12\.8 mm/)
  })
  test('a head thicker than the slot head is refused', () => expect(cutterProblem('T_SLOT', 12, { ...u, headThick: 7 })).toMatch(/only 6 mm high/))
  test('a neck that is too short to reach the bottom is refused', () => expect(cutterProblem('T_SLOT', 12, { ...u, neckLength: 5 })).toMatch(/neck is 5 mm long/))
  test('no undercut is refused', () => expect(cutterProblem('T_SLOT', 8, { ...u, headWidth: 8 })).toMatch(/must be wider than the throat/))
  const d = { ...u, angle: 30, flankAngle: 30, headThick: 12, depth: 6, throatWidth: 10, neckDia: 7 }
  // floor = 10 + 2 x 6 x tan 30 = 16.93
  test('a dovetail cutter with the right angle is accepted', () => expect(cutterProblem('DOVETAIL', 16.9, d)).toBeNull())
  test('a flank angle that does not match is refused', () => expect(cutterProblem('DOVETAIL', 16.9, { ...d, flankAngle: 45 })).toMatch(/flank is 45° but the dovetail wall is 30°/))
  test('a cutter wider than the dovetail floor is refused', () => expect(cutterProblem('DOVETAIL', 18, d)).toMatch(/wider than the floor/))
  test('a cutting flank shorter than the wall is refused', () => expect(cutterProblem('DOVETAIL', 16.9, { ...d, headThick: 5 })).toMatch(/cutting height of the cutter \(5 mm\)/))
  test('levels climb in overlapping bands up to the roof of the head, passes cover the head width', () => {
    const p = undercutPlan('T_SLOT', 10, { ...u, headThick: 2, headWidth: 12 }, 0)
    expect(p.levels[0]).toBe(-10)
    expect(p.levels[p.levels.length - 1]).toBe(-6)                  // roof of the head -4, minus the 2 mm head
    expect(p.levels.every((z, i) => i === 0 || z - p.levels[i - 1] <= 1.6 + 1e-6)).toBe(true)
    expect(p.offsets[0]).toBe(-1); expect(p.offsets[p.offsets.length - 1]).toBe(1)
  })
})

describe('T-slot program on a model', () => {
  const run = (o: Partial<ManualOperation> = {}, u: Partial<NonNullable<ManualOperation['undercut']>> = {}) => make([mt(), slot(o, u)])
  test('enters through the relief, cuts along the throat and draws the slot', () => {
    const progs = run()
    expect(progs).toHaveLength(1)
    const code = progs[0].code.split('\n')
    const from = code.findIndex(l => /T-SLOT CUTTER 12 NECK 7/.test(l))
    expect(from).toBeGreaterThan(0)
    const cuts = code.slice(from).filter(l => /^G01 X/.test(l))
    expect(cuts.length).toBeGreaterThan(0)
    for (const l of cuts) expect(word(l, 'X')).toBe(15)
    const zs = [...new Set(code.slice(from).filter(l => /^G01 Z/.test(l)).map(l => word(l, 'Z')))]
    expect(Math.min(...(zs as number[]))).toBe(-10)                    // the bottom of the slot
    expect(progs[0].paths.length).toBeGreaterThan(0)
    expect(progs[0].notes.join(' ')).toMatch(/T-slot: throat 8 wide, head 12 wide/)
  })
  test('refuses a neck that cannot pass the throat, in words with the operation number', () => {
    expect(() => run({}, { neckDia: 7.9 })).toThrow(/Operation 2 \(T-slot milling\): the neck \(Ø7\.9\) does not pass the throat/)
  })
  test('refuses when the throat is not milled by an earlier operation', () => {
    expect(() => make([slot()])).toThrow(/there is no relief/)
  })
  test('refuses a slot that runs past the end of the throat in the model', () => {
    expect(() => run({}, { to: 40 })).toThrow(/the throat is not there/)
  })
  test('refuses a relief that is not under the slot start', () => {
    expect(() => run({}, { from: -10 })).toThrow(/there is no relief/)
  })
  test('open-end entry must start outside the part', () => {
    expect(() => run({}, { entry: 'OPEN_END', from: -30 })).toThrow(/must start outside the part/)
  })
  test('a head that would break out of the side of the part is refused', () => {
    expect(() => run({}, { across: 26 })).toThrow(/break out of the side/)
  })
  test('a turned model is refused', () => {
    expect(() => run({ side: undefined })).toThrow(/choose the side/)
  })
})

describe('dovetail program on a model', () => {
  const dv = (u: Partial<NonNullable<ManualOperation['undercut']>> = {}): ManualOperation => ({
    kind: 'DOVETAIL', features: [], toolNo: 8, toolDia: 14.9, side: 'A',
    undercut: { axis: 'X', across: 0, from: -30, to: 15, entry: 'RELIEF', throatWidth: 8, depth: 6, angle: 30, neckDia: 6, headThick: 8, neckLength: 10, flankAngle: 30, ...u },
  })
  test('one full-depth pass on the centre line when the cutter is as wide as the floor', () => {
    const [p] = make([mt(), dv()])
    const lines = p.code.split('\n'), at = lines.findIndex(l => /DOVETAIL CUTTER 14\.9 NECK 6/.test(l))
    expect(at).toBeGreaterThan(0)
    expect(lines.slice(at).filter(l => /^G01 Z/.test(l)).map(l => word(l, 'Z'))).toEqual([-6])
    expect(p.notes.join(' ')).toMatch(/Dovetail 30°: opening 8 wide, floor 14\.928 wide/)
  })
  test('a cutter angle that does not match the wall is refused with the operation number', () => {
    expect(() => make([mt(), dv({ flankAngle: 45 })])).toThrow(/Operation 2 \(dovetail milling\): the cutter flank is 45° but the dovetail wall is 30°/)
  })
})

describe('4th-axis wrapping', () => {
  const rotary = { rotary: 'A' as const, maxFeed: 3000, rapidRate: 10000, toolChangeSec: 6 }
  const wt = (o: Partial<ManualOperation> = {}, w: Partial<NonNullable<ManualOperation['wrap']>> = {}): ManualOperation => ({
    kind: 'WRAP_TEXT', features: [], toolNo: 3, toolDia: 0.5, wrap: { axis: 'A', diameter: 40, depth: 0.2, startAngle: 10, startAlong: 5, text: 'AB1', height: 4, ...w }, ...o,
  })
  const wp = (w: Partial<NonNullable<ManualOperation['wrap']>> = {}): ManualOperation => ({
    kind: 'WRAP_PATH', features: [], toolNo: 4, toolDia: 3, wrap: { axis: 'A', diameter: 40, depth: 2, startAngle: 0, startAlong: 10, path: [[0, 0], [30, 0]], ...w },
  })
  const run = (ops: ManualOperation[], machine: { rotary: string } | null = rotary) => make(ops, { ...(machine ? { machineRotary: machine.rotary } : {}) })

  test('text is written as plain G01 moves of X and A together, no wrap words, own program with the 4TH AXIS header', () => {
    const [p] = run([wt()])
    expect(p.side).toBe('R')
    expect(p.code).toMatch(/4TH AXIS WRAP A/)
    expect(p.code).not.toMatch(/G93|G107|G07\.1|G12\.1|TRACYL|TRANSMIT/)
    const cuts = p.code.split('\n').filter(l => /^G01 X/.test(l))
    expect(cuts.length).toBeGreaterThan(10)
    for (const l of cuts) expect(word(l, 'A')).toBeDefined()
    // The depth is a radius: Z = R - depth, with the axis at Z0
    expect(p.code).toMatch(/G01 Z19\.8 F/)
  })
  test('a straight line along the circle is exact: the A angle is arc length over radius', () => {
    const [p] = run([wp({ path: [[0, 0], [20 * Math.PI / 2, 0]] })])        // a quarter of the circumference of a Ø40
    const as = p.code.split('\n').filter(l => /^G01 X/.test(l)).map(l => word(l, 'A')!)
    expect(as).toHaveLength(1); expect(Math.abs(as[as.length - 1] - 90)).toBeLessThan(0.001)
  })
  test('the feed is scaled for a combined move and never raised', () => {
    expect(moveFeed(100, 10, 0, 20)).toBe(100)                               // along only
    expect(moveFeed(100, 0, 90, 20)).toBe(100)                               // R 20: one degree is 0.35 mm, scaling up is not allowed
    const big = moveFeed(100, 0, 90, 100)                                    // R 100: one degree is 1.75 mm, so the control would feed too fast: scaled down
    expect(big).toBeLessThan(100)
    expect(Math.abs(big - 100 / (100 * Math.PI / 180))).toBeLessThan(0.2)
  })
  test('reverse turns the angles the other way', () => {
    const [p] = run([wp({ path: [[0, 0], [20, 0]] })].map(o => o), rotary)
    const [q] = make([wp({ path: [[0, 0], [20, 0]] })], { machineRotary: 'A', rotary: { offset: 0, reverse: true } })
    const a = p.code.split('\n').filter(l => /^G01 X/.test(l)).map(l => word(l, 'A')!), b = q.code.split('\n').filter(l => /^G01 X/.test(l)).map(l => word(l, 'A')!)
    expect(a[a.length - 1]).toBeGreaterThan(0); expect(b[b.length - 1]).toBeCloseTo(-a[a.length - 1], 2)
  })
  test('refuses a machine that has no A axis, and no machine chosen', () => {
    expect(() => run([wt()], { ...rotary, rotary: 'B' })).toThrow(/has no A axis/)
    expect(() => run([wt()], { ...rotary, rotary: 'NONE' })).toThrow(/has no A axis/)
    expect(() => run([wt()], null)).toThrow(/choose the machine/)
  })
  test('B on an A-only machine and a B wrap on a B machine', () => {
    expect(() => run([wt({}, { axis: 'B' })])).toThrow(/has no B axis/)
    const [p] = run([wp({ axis: 'B' })], { ...rotary, rotary: 'B' })
    expect(p.code).toMatch(/4TH AXIS WRAP B/)
    expect(p.code.split('\n').some(l => /^G01 Y[-\d.]+ B[-\d.]+ F/.test(l))).toBe(true)
  })
  test('control other than Fanuc is refused in words, before any code', () => {
    expect(wrapSetupProblem('SIEMENS', 'AB', 'A')).toMatch(/Fanuc only/)
    expect(() => checkDialect([{ kind: 'WRAP_TEXT' }], 'HAAS')).toThrow(/Operation 1: wrapping is written for Fanuc only/)
    expect(() => checkDialect([{ kind: 'WRAP_PATH' }], 'HEIDENHAIN_ISO')).toThrow(/Fanuc only/)
    expect(() => checkDialect([{ kind: 'WRAP_PATH' }], 'FANUC')).not.toThrow()
    expect(() => checkDialect([{ kind: 'MILL' }], 'HAAS')).not.toThrow()
  })
  test('a tool too wide for the cylinder, a work that goes round more than once, a depth to the axis are refused', () => {
    expect(floorError(40, 3)).toBeCloseTo(0.0563, 3)
    expect(() => run([wp({ diameter: 10 })].map(o => ({ ...o, toolDia: 6 })))).toThrow(/too wide for a Ø10 cylinder/)
    expect(() => run([wp({ path: [[0, 0], [300, 0]] })])).toThrow(/round the part/)
    expect(() => run([wp({ depth: 19.5 })])).toThrow(/leave at least 1 mm to the axis/)
  })
  test('the program is its own program after the side programs and a tool number cannot change meaning', () => {
    const progs = run([wt(), wp()])
    expect(progs.map(x => x.side)).toEqual(['R', 'R'])
    expect(() => run([wt(), { ...wp(), toolNo: 3 }])).toThrow(/T3 is already a different tool/)
  })
})

describe('the request schema', () => {
  const body = (o: object) => ({ mill: { ...mill, machineRotary: 'A' }, operations: [o] })
  test('accepts a T-slot, a dovetail and wraps; refuses missing cutter data', () => {
    const ok = (o: object) => camSchema.safeParse(body(o)).success
    expect(ok(slot())).toBe(true)
    expect(ok({ ...slot(), undercut: { ...slot().undercut, neckDia: undefined } })).toBe(false)
    expect(ok({ ...slot(), kind: 'DOVETAIL' })).toBe(false)                            // no angle
    expect(ok({ kind: 'WRAP_TEXT', features: [], toolNo: 1, toolDia: 0.5, wrap: { axis: 'A', diameter: 40, depth: 0.2, startAngle: 0, startAlong: 0, text: 'A', height: 4 } })).toBe(true)
    expect(ok({ kind: 'WRAP_TEXT', features: [], toolNo: 1, toolDia: 0.5, wrap: { axis: 'C', diameter: 40, depth: 0.2, startAngle: 0, startAlong: 0, text: 'A', height: 4 } })).toBe(false)
    expect(ok({ kind: 'WRAP_PATH', features: [], toolNo: 1, toolDia: 3, wrap: { axis: 'A', diameter: 40, depth: 1, startAngle: 0, startAlong: 0, path: [[0, 0]] } })).toBe(false)
  })
})
