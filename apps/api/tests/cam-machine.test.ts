import { describe, expect, test } from 'bun:test'
import { checkProgram, programCost, type MachineSpec } from '@/modules/cam/machineCheck'
import { insertProbing, fillTemplate, ProbingError } from '@/modules/cam/probing'
import { createMachineSchema, probingSchema, reviewSchema } from '@/modules/cam/camMachines.validation'
import { readCodeTime } from '@/modules/cam/codeTime'

const vmc: MachineSpec = { name: 'VMC-1', travelX: 500, travelY: 400, travelZ: 300, coordSign: 'NEGATIVE', maxRpm: 8000, maxFeed: 5000, rapidRate: 24000, toolChangeSec: 6, toolPockets: 12, rotary: 'NONE' }
const PROG = [
  'O1000', 'G90 G54 G17', 'T1 M6', 'S3000 M3', 'G00 X10 Y20', 'G43 H1 Z5', 'G01 Z-5 F300', 'G01 X60 Y20 F600', 'G00 Z50', 'M30',
].join('\n')
const reasons = (c: ReturnType<typeof checkProgram>, level = 'refuse') => c.findings.filter(f => f.level === level).map(f => f.text)

describe('travel check from the work zero', () => {
  test('refuses to check the travel without the machine position of the work offset', () => {
    const c = checkProgram(PROG, vmc, null)
    expect(c.travelChecked).toBe(false)
    expect(c.ok).toBe(false)
    expect(reasons(c)[0]).toContain('machine position of the work offset is needed')
  })
  test('a program inside the travel passes', () => {
    // zero at X-300 Y-200 Z-100: machine X runs -300+10 .. -300+60, inside -500..0
    const c = checkProgram(PROG, vmc, { x: -300, y: -200, z: -100 })
    expect(c.travelChecked).toBe(true)
    expect(reasons(c)).toEqual([])
    expect(c.reach.x).toEqual([10, 60])
    expect(c.reach.z).toEqual([-5, 50])
    expect(c.tools).toEqual([1])
  })
  test('refuses X past the plus end, with the amount and the line', () => {
    const c = checkProgram(PROG, vmc, { x: -30, y: -200, z: -100 })   // machine X = -30 + 60 = +30: 30 past home end
    expect(c.ok).toBe(false)
    expect(reasons(c).join(' ')).toContain('X goes to 60 from work zero (line 8), which is 30 mm past the end')
  })
  test('refuses Z past the minus end', () => {
    const c = checkProgram(PROG, vmc, { x: -300, y: -200, z: -298 })  // Z-5 -> -303, 3 past -300
    expect(reasons(c).join(' ')).toContain('Z goes to -5')
    expect(reasons(c).join(' ')).toContain('3 mm past the end')
  })
  test('plus-running machines measure from 0 to plus', () => {
    const plus = { ...vmc, coordSign: 'POSITIVE' as const }
    expect(checkProgram(PROG, plus, { x: 100, y: 100, z: 100 }).ok).toBe(true)
    expect(checkProgram(PROG, plus, { x: 480, y: 100, z: 100 }).ok).toBe(false)
  })
  test('canned cycle R and Z are counted, probing lines and macro lines are not moves', () => {
    const code = ['G90 G54', 'T2 M6', 'G98 G81 X20 Y20 Z-30 R3 F100', 'G80', '(PROBING START - x)', 'G65 P9810 X999 Y999', '(PROBING END)', 'G65 P9811 X888', 'M30'].join('\n')
    const c = checkProgram(code, vmc, { x: -300, y: -200, z: -100 })
    expect(c.reach.x).toEqual([20, 20])
    expect(c.reach.z).toEqual([-30, 3])
    expect(c.ok).toBe(true)
    expect(c.unread).toBe(1)
  })
  test('incremental moves are told as not followed; G91 G28 is not', () => {
    const code = ['G90 G54', 'G91 G28 Z0', 'G90', 'G01 X10 F100', 'G91', 'G01 X500', 'G90'].join('\n')
    const c = checkProgram(code, vmc, { x: -300, y: -200, z: -100 })
    expect(c.reach.x).toEqual([10, 10])
    expect(c.findings.some(f => f.level === 'warn' && f.text.includes('incremental'))).toBe(true)
  })
})

describe('speed, feed, pockets, rotary', () => {
  const z = { x: -300, y: -200, z: -100 }
  test('speed and feed over the machine limit are refused', () => {
    const c = checkProgram('G90 G54\nT1 M6\nS12000 M3\nG01 X10 F9000', vmc, z)
    expect(reasons(c).join(' ')).toContain('S12000 (line 3) but VMC-1 turns at most 8000 rpm')
    expect(reasons(c).join(' ')).toContain('F9000 (line 4) but VMC-1 cuts at most 5000 mm/min')
  })
  test('constant surface speed S and feed per rev are not read as rpm and mm/min', () => {
    const c = checkProgram('G90 G54\nG96 S250\nG95 G01 X10 F0.2\nG94\nG97 S2000', vmc, z)
    expect(reasons(c)).toEqual([])
  })
  test('more tools than pockets is refused', () => {
    const code = ['G90 G54', ...Array.from({ length: 13 }, (_, i) => `T${i + 1} M6`)].join('\n')
    expect(reasons(checkProgram(code, vmc, z)).join(' ')).toContain('13 different tools but VMC-1 has 12 tool pockets')
  })
  test('a rotary move on a machine without that axis is refused', () => {
    expect(reasons(checkProgram('G90 G54\nG00 A90', vmc, z)).join(' ')).toContain('no A rotary axis')
    expect(reasons(checkProgram('G90 G54\nG00 A90', { ...vmc, rotary: 'A' }, z))).toEqual([])
  })
  test('several work offsets are warned', () => {
    expect(checkProgram('G54\nG55\nG01 X1 F1', vmc, z).findings.some(f => f.text.includes('several work offsets'))).toBe(true)
  })
})

describe('machining cost', () => {
  const t = readCodeTime(PROG, 50, { maxFeed: 5000, rapidRate: 24000, toolChangeSec: 6 })
  test('cutting + rapid + tool change minutes times the hour rate', () => {
    const c = programCost(t, 'VMC-1', 600)
    expect(c.totalMin).toBeCloseTo(t.cutMin + t.rapidMin + t.changeMin + t.dwellMin, 2)
    expect(c.changeMin).toBeCloseTo(0.1, 3)
    expect(c.cost).toBe(Math.round(t.totalMin * 10 * 100) / 100)
  })
  test('no rate set: no price, and it says so', () => {
    const c = programCost(t, 'VMC-1', null)
    expect(c.cost).toBeNull()
    expect(c.rateText).toContain('No machine hour rate is set for VMC-1')
    expect(programCost(t, 'VMC-1', 0).cost).toBeNull()
  })
})

describe('probing templates (the shop\'s own words)', () => {
  const corner = { kind: 'CORNER' as const, lines: ['G65 P9810 X{X} Y{Y} Z{Z}'], x: -5, y: 2.5, z: -10 }
  test('an empty template is refused', () => {
    expect(() => fillTemplate({ kind: 'BORE', lines: ['  ', ''] })).toThrow('"find a bore centre" template is empty')
  })
  test('a placeholder without a value is refused', () => {
    expect(() => fillTemplate({ kind: 'BOSS', lines: ['G65 P9814 D{D}'] })).toThrow('needs {D}')
  })
  test('an unknown placeholder and program-start text are refused', () => {
    expect(() => fillTemplate({ kind: 'CORNER', lines: ['G65 P1 Q{Q}'] })).toThrow('Only {X} {Y} {Z} {D}')
    expect(() => fillTemplate({ kind: 'CORNER', lines: ['%'] })).toThrow('program start')
  })
  test('numbers are put in as typed, after the work offset line, with marker comments and in the shop style', () => {
    const r = insertProbing(PROG, [corner], 'FANUC')
    const lines = r.code.split('\n')
    expect(lines[1]).toBe('G90 G54 G17')
    expect(lines[2]).toContain('PROBING START')
    expect(lines[3]).toBe('(CORNER)')
    expect(lines[4]).toBe('G65 P9810 X-5 Y2.5 Z-10')
    expect(lines[5]).toBe('(PROBING END)')
    expect(r.inserted).toBe(1)
    expect(r.warning).toContain('your shop\'s own words')
    expect(insertProbing(PROG, [corner], 'SIEMENS').code).toContain('; CORNER')
  })
  test('the machine check ignores the probing lines', () => {
    const r = insertProbing(PROG, [{ ...corner, lines: ['G01 X9999 Y9999 F99999'] }], 'FANUC')
    expect(checkProgram(r.code, vmc, { x: -300, y: -200, z: -100 }).ok).toBe(true)
  })
  test('no work offset line: refused; second insert: refused', () => {
    expect(() => insertProbing('O1\nG00 X1', [corner], 'FANUC')).toThrow(ProbingError)
    const once = insertProbing(PROG, [corner], 'FANUC').code
    expect(() => insertProbing(once, [corner], 'FANUC')).toThrow('already has probing lines')
  })
})

describe('validation', () => {
  const good = { name: 'VMC-1', control: 'FANUC', travelX: 500, travelY: 400, travelZ: 300, coordSign: 'NEGATIVE', maxRpm: 8000, maxFeed: 5000, rapidRate: 24000, toolChangeSec: 6, toolPockets: 12, rotary: 'NONE' }
  test('machine', () => {
    expect(createMachineSchema.safeParse(good).success).toBe(true)
    expect(createMachineSchema.safeParse({ ...good, travelX: 0 }).success).toBe(false)
    expect(createMachineSchema.safeParse({ ...good, control: 'X' }).success).toBe(false)
    expect(createMachineSchema.safeParse({ ...good, name: '' }).success).toBe(false)
  })
  test('review and probing', () => {
    expect(reviewSchema.safeParse({ programs: [{ label: 'A', code: 'G0' }], zero: { x: -1, y: -2, z: -3 } }).success).toBe(true)
    expect(reviewSchema.safeParse({ programs: [] }).success).toBe(false)
    expect(probingSchema.safeParse({ code: 'G54', control: 'FANUC', templates: [{ kind: 'CORNER', lines: ['G65'] }] }).success).toBe(true)
    expect(probingSchema.safeParse({ code: 'G54', control: 'FANUC', templates: [{ kind: 'LASER', lines: [] }] }).success).toBe(false)
  })
})
