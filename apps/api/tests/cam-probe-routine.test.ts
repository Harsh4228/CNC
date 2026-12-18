import { test, expect } from 'bun:test'
import { generateRoutine, insertRoutine, offsetVarOk, RoutineError, type RoutineInput } from '@/modules/cam/probeRoutine'
import { PROBE_NOT_FOUND, PROBE_WORDS, sourceById } from '@/modules/cam/reference'
import { probeRoutineSchema } from '@/modules/cam/camMachines.validation'

const base: RoutineInput = { control: 'HAAS', kind: 'BORE', safeZ: 50, approach: 3, positioningFeed: 1000, probeFeed: 100, overTravel: 4, ballRadius: 2, tolerance: 1, x: 0, y: 0, d: 40, depth: -10, offsetX: '#5221', offsetY: '#5222' }
const gen = (p: Partial<RoutineInput>) => generateRoutine({ ...base, ...p })
const fails = (p: Partial<RoutineInput>, re: RegExp) => { try { gen(p) } catch (e) { expect(e).toBeInstanceOf(RoutineError); expect((e as Error).message).toMatch(re); return } throw new Error('did not refuse') }

test('every probing word row names a known source; Siemens, Heidenhain, Renishaw, Mitsubishi are written as not found', () => {
  for (const w of PROBE_WORDS) { expect(sourceById(w.source)).toBeDefined(); expect(['high', 'medium', 'low']).toContain(w.confidence) }
  expect(PROBE_WORDS.filter(w => w.control === 'FANUC').every(w => w.confidence !== 'high')).toBe(true)
  expect(PROBE_NOT_FOUND.map(n => n.control).sort()).toEqual(['HEIDENHAIN', 'MITSUBISHI', 'RENISHAW', 'SIEMENS'])
})

test('bore: G1 before every G31, a check after each G31, M79 on Haas only, writes after all checks', () => {
  const h = gen({}).lines
  expect(h.filter(l => l.startsWith('G31')).length).toBe(4)
  expect(h.filter(l => l === 'M79').length).toBe(4)
  h.forEach((l, i) => { if (l.startsWith('G31')) { expect(h[i + 1]).toBe('M79'); expect(h[i + 3]).toMatch(/PROBE ALREADY ON/); expect(h[i + 4]).toMatch(/PROBE NO TOUCH/); expect(h[i - 1]).toMatch(/^G1 [XY]/) } })
  expect(gen({ control: 'FANUC' }).lines.includes('M79')).toBe(false)
  const lastCheck = h.map((l, i) => (l.includes('OUT OF TOL') ? i : -1)).reduce((a, b) => Math.max(a, b))
  const firstWrite = h.findIndex(l => l.startsWith('#5221 ='))
  expect(firstWrite).toBeGreaterThan(lastCheck)
  expect(h.some(l => l === '#5221 = #5221 + [#' + h.find(x => x.includes('X centre: actual') || true)!.slice(1, 4) + ']') || h.some(l => /^#5221 = #5221 \+ \[#1\d\d\]$/.test(l))).toBe(true)
})

test('the first G31 of a bore starts approach mm before contact and ends over-travel mm after it', () => {
  const l = gen({}).lines
  expect(l.find(x => x.startsWith('G31'))).toBe('G31 X22. F100.') // contact = 20 - 2 + 4 over-travel
  expect(l).toContain('G1 X15. F1000.') // start = 18 - 3
})

test('rapids only at safe Z and in XY; no G0 toward the part', () => {
  for (const kind of ['BORE', 'BOSS'] as const) for (const line of gen({ kind }).lines.filter(l => l.startsWith('G0 '))) expect(line).toMatch(/^G0 (Z50\.|X-?[\d.]+ Y-?[\d.]+)$/)
})

test('probe feed above 2500, tolerance too big, missing numbers, tiny bore, system variables are refused', () => {
  fails({ probeFeed: 2501 }, /2500/)
  fails({ probeFeed: 2500, positioningFeed: 2000 }, /slower/)
  fails({ tolerance: 3 }, /tolerance/)
  fails({ d: 5 }, /too small for the stylus ball/)
  fails({ d: 9, ballRadius: 2 }, /approach distance/)
  fails({ offsetX: '#3000' }, /not accepted/)
  fails({ offsetX: '#5061' }, /not accepted/)
  fails({ offsetX: '#150' }, /not accepted/)
  fails({ scratchStart: 1000 }, /Scratch/)
  fails({ scratchStart: 3000 }, /Scratch/)
  fails({ depth: 60 }, /below the safe Z/)
  fails({ depth: undefined }, /probing depth/)
  fails({ ballRadius: undefined }, /ball radius/)
  fails({ control: 'SIEMENS' as never }, /Fanuc and Haas only/)
  expect(offsetVarOk('#5221') && offsetVarOk('#10001') && !offsetVarOk('#100') && !offsetVarOk('5221')).toBe(true)
})

test('scratch variables stay in #100 to #199', () => {
  for (const kind of ['BORE', 'BOSS', 'POCKET'] as const) {
    const r = gen({ kind, width: 40, length: 30 })
    for (const v of r.variables) { const n = Number(v.name.slice(1)); expect(n).toBeGreaterThanOrEqual(100); expect(n).toBeLessThanOrEqual(199) }
  }
  const hi = gen({ scratchStart: 500 })
  expect(hi.variables.every(v => Number(v.name.slice(1)) >= 500)).toBe(true)
})

test('boss, web, pocket, corner, surfaces and tool kinds make code; CHECK mode writes nothing', () => {
  expect(gen({ kind: 'BOSS' }).lines.filter(l => l.startsWith('G31')).length).toBe(4)
  expect(gen({ kind: 'WEB', axis: 'X', width: 10, offsetY: undefined }).lines.filter(l => l.startsWith('G31')).length).toBe(2)
  expect(gen({ kind: 'POCKET', width: 40, length: 30 }).lines.filter(l => l.startsWith('G31')).length).toBe(4)
  expect(gen({ kind: 'CORNER', dirX: 1, dirY: 1, x: 0, y: 0 }).lines.filter(l => l.startsWith('G31')).length).toBe(2)
  expect(gen({ kind: 'SURFACE_Z', z: 0, x: 5, y: 5, offsetZ: '#5223' }).lines.some(l => l === 'G31 Z-4.5 F100.' || l.startsWith('G31 Z-'))).toBe(true)
  expect(gen({ kind: 'SURFACE_X', x: 10, y: 5, dir: -1 }).lines.find(l => l.startsWith('G31'))).toBe('G31 X8. F100.')
  const tl = gen({ kind: 'TOOL_LENGTH', x: 100, y: 50, z: -20, lengthMin: 50, lengthMax: 150, offsetZ: '#2001', safeZ: 200 }).lines
  expect(tl).toContain('G49')
  expect(tl.some(l => l.startsWith('#2001 = #1'))).toBe(true)
  const td = gen({ kind: 'TOOL_DIAMETER', x: 100, y: 50, dir: 1, diaMin: 4, diaMax: 20, touchZ: -5, lengthOffsetNo: 3, offsetX: '#2701', store: 'RADIUS' }).lines
  expect(td.some(l => l === 'G43 H3')).toBe(true)
  const chk = gen({ mode: 'CHECK', offsetX: undefined, offsetY: undefined }).lines
  expect(chk.some(l => /^#5\d\d\d =/.test(l))).toBe(false)
  expect(chk.some(l => l.includes('OUT OF TOL'))).toBe(true)
  fails({ kind: 'TOOL_LENGTH', mode: 'CHECK' }, /part features/)
  fails({ kind: 'TOOL_LENGTH', x: 0, y: 0, z: 0, lengthMin: 50, lengthMax: 150, offsetZ: '#2001' }, /at or above the safe Z/)
})

test('typed probe lines are kept but G31 and #3000 in them are refused; the schema accepts a body', () => {
  fails({ probeOn: ['G31 X1 F1'] }, /written by the routine/)
  expect(gen({ probeOn: ['m59 p1134'] }).lines).toContain('M59 P1134')
  expect(probeRoutineSchema.safeParse(base).success).toBe(true)
  expect(probeRoutineSchema.safeParse({ ...base, kind: 'NOPE' }).success).toBe(false)
})

test('insertRoutine puts lines after the work offset, a second one before the END marker, and refuses a program with no offset', () => {
  const code = ['%', 'O1', 'G54', 'G0 X0', 'M30'].join('\n')
  const one = insertRoutine(code, ['G90'], 'HAAS')
  expect(one.split('\n')[3]).toMatch(/PROBING START/)
  const two = insertRoutine(one, ['G91'], 'HAAS')
  expect(two.split('\n').filter(l => l.includes('PROBING START')).length).toBe(1)
  expect(two.indexOf('G91')).toBeLessThan(two.indexOf('PROBING END'))
  expect(() => insertRoutine('G0 X0', ['G90'], 'HAAS')).toThrow(/work offset/)
})
