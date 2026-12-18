import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { shiftPart } from '@/modules/cam/zero'
import { allMoves, orderFeatures, transformFeatures, travel } from '@/modules/cam/transform'
import { polygonOf } from '@/modules/cam/pockets'
import { backBoreLimits } from '@/modules/cam/holeExtra'
import { checkDialect, annotatePrograms } from '@/modules/cam/handReport'
import { cuttingByTool, readCodeTime, toolUse } from '@/modules/cam/codeTime'
import { manualSchema } from '@/modules/cam/cam.validation'
import { updateToolSchema } from '@/modules/cam/camTools.validation'
import { block, rect, type Corner } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
}
const circle = (cx: number, cy: number, r: number): Corner[] => [{ at: [cx + r, cy], arc: { c: [cx, cy], ccw: true } }, { at: [cx - r, cy], arc: { c: [cx, cy], ccw: true } }]

// 100 x 60 x 20 block centred on the axis: Ø8.5 through at X-25 Y0, Ø3 through at X-5 Y0, Ø8 blind at X-25 Y15, 40 x 40 pocket X0..40 Y-20..20
const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }, { outline: circle(25, 45, 4), floor: 2 }], [circle(25, 30, 4.25), circle(45, 30, 1.5)]))
const P = findFeatures(solid)
const F = modelFeatures(P, solid)
const idOf = (pred: (f: (typeof F)[number]) => boolean) => F.find(pred)!.id
const THROUGH = idOf(f => f.dia === 8.5), DEEP = idOf(f => f.dia === 3), BLIND = idOf(f => f.dia === 8), POCKET = idOf(f => f.kind === 'POCKET')
const hole = (id: string) => P.holes[Number(id.slice(1))]
const make = (ops: ManualOperation[], over: Partial<MillSettings> & Record<string, unknown> = {}) => manualPrograms(P, ops, { ...mill, ...over } as MillSettings, 'Block')
const shifted = shiftPart(P, {})

describe('back boring', () => {
  const bb = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'BACK_BORE', features: [THROUGH], toolNo: 8, toolDia: 3, preDia: 6.5, ...o })
  test('limits: the cutter turned away must pass the small hole, and the bar with its shift must fit', () => {
    // D 8.5, hole 6.5: shift at least (8.5-6.5)/2 + 0.2 = 1.2; bar 3 + shift 1.5: 1.5 + 1.5 = 3.0 <= 3.25 - 0.2
    expect(backBoreLimits(8.5, 6.5, 3, 1.5)).toBeNull()
    expect(backBoreLimits(8.5, 6.5, 3, 1.1)).toContain('too small')
    expect(backBoreLimits(8.5, 6.5, 4, 1.5)).toContain('does not fit')
    expect(backBoreLimits(8.5, 8.5, 3, 1.5)).toContain('nothing to back bore')
  })
  test('Fanuc: G87 at the hole, R below the part, Z at the top, the worked-out shift as Q', () => {
    const [prog] = make([bb()])
    const h = hole(THROUGH)
    expect(prog.code).toContain(`G98 G87 X${h.x}. Y${h.y}. Z${h.top}. R${h.bottom - 5}. Q1.5 P0 F`)
    expect(prog.code).toContain('G80')
    expect(prog.tools[0]).toContain('BACK BORE 8.5')
    expect(prog.notes.join(' ')).toContain('parameter of the control')
    // the shift and the clearance below can be chosen
    expect(make([bb({ shift: 2, retract: 8, dwell: 0.5, toolDia: 2 })])[0].code).toContain(`R${h.bottom - 8}. Q2. P500`)
  })
  test('refused in words: Siemens, blind hole, bar or shift that does not fit, missing sizes', () => {
    expect(() => make([bb()], { dialect: 'SIEMENS' })).toThrow('Fanuc only')
    expect(() => make([bb({ features: [BLIND] })])).toThrow('blind hole')
    expect(() => make([bb({ toolDia: 5 })])).toThrow('does not fit')
    expect(() => make([bb({ shift: 0.5 })])).toThrow('too small')
    expect(() => make([bb({ preDia: undefined })])).toThrow('diameter of the hole already there')
    expect(() => make([bb({ features: [POCKET] })])).toThrow('choose holes')
  })
  test('Haas, Mitsubishi, Heidenhain and Siemens are refused before any code is made', () => {
    for (const d of ['HAAS', 'MITSUBISHI', 'HEIDENHAIN_ISO', 'SIEMENS'] as const) expect(() => checkDialect([{ kind: 'DRILL' }, { kind: 'BACK_BORE' }], d)).toThrow(/Operation 2: back boring/)
    expect(() => checkDialect([{ kind: 'BACK_BORE' }], 'FANUC')).not.toThrow()
    expect(() => checkDialect([{ kind: 'GUN_DRILL' }], 'HAAS')).not.toThrow()
  })
})

describe('gun drilling', () => {
  const gd = (o: Partial<ManualOperation> = {}): ManualOperation => ({ kind: 'GUN_DRILL', features: [DEEP], toolNo: 9, ...o })
  test('Fanuc: G83 with long pecks (3 diameters) and coolant-through notes', () => {
    const [prog] = make([gd()])
    const h = hole(DEEP)
    // through hole: Z = bottom - 0.3 D - 1 = -20 - 0.9 - 1; R = 2
    expect(prog.code).toContain(`G98 G83 X${h.x}. Y${h.y}. Z-21.9 R2. Q9. F`)
    expect(prog.tools[0]).toContain('GUN DRILL 3')
    expect(prog.notes.join(' ')).toContain('coolant through the spindle')
    expect(make([gd({ peck: 6 })])[0].code).toContain('Q6. F')
  })
  test('Siemens: the pecks are written as plain moves', () => {
    const [prog] = make([gd({ peck: 6 })], { dialect: 'SIEMENS' })
    expect(prog.code).not.toContain('G83')
    expect(prog.code.match(/G01 Z-/g)!.length).toBeGreaterThan(3)
  })
  test('own limits: size range, depth in diameters, peck under one diameter, flat bottom', () => {
    expect(() => make([gd()], { gunDrill: { minDia: 5, maxDia: 30, maxRatio: 100 } })).toThrow('outside the sizes set for gun drills')
    expect(() => make([gd()], { gunDrill: { minDia: 1, maxDia: 30, maxRatio: 5 } })).toThrow('diameters deep: more than the 5 set for gun drills')
    expect(() => make([gd({ peck: 2 })])).toThrow('less than one diameter')
    expect(() => make([gd({ features: [THROUGH, DEEP] })])).toThrow('one tool makes one size')
    if (hole(BLIND).flat) expect(() => make([gd({ features: [BLIND] })])).toThrow('flat bottom')
  })
})

describe('pattern and mirror (pure, on the part data)', () => {
  const at = (r: ReturnType<typeof transformFeatures>, id: string) => { const h = r.part.holes[Number(id.slice(1))]; return [h.x, h.y] }
  test('linear pattern: copy k is the original moved by k steps, exactly', () => {
    const h = hole(THROUGH)
    const r = transformFeatures(shifted, [THROUGH], { pattern: { kind: 'LINEAR', count: 3, dx: -10, dy: 0 } })
    expect(r.ids.length).toBe(3)
    expect(r.ids.map(id => at(r, id))).toEqual([0, 1, 2].map(k => [h.x - 10 * k, h.y]))
    // the model's own holes keep their ids; the originals are untouched
    expect(r.ids[0]).toBe(THROUGH)
    expect(r.part.holes.slice(0, shifted.holes.length)).toEqual(shifted.holes)
    expect(r.part.holes.slice(shifted.holes.length).every(c => c.dia === 8.5 && c.top === h.top && c.bottom === h.bottom)).toBe(true)
  })
  test('circular pattern: turned about the centre by the step', () => {
    const r = transformFeatures(shifted, [THROUGH], { pattern: { kind: 'CIRCULAR', count: 4, step: 90 } })
    const h = hole(THROUGH)
    expect(h.x).toBe(-25); expect(h.y).toBe(0)
    expect(r.ids.map(id => at(r, id))).toEqual([[-25, 0], [0, -25], [25, 0], [0, 25]])
    // about another centre
    const c = transformFeatures(shifted, [THROUGH], { pattern: { kind: 'CIRCULAR', count: 2, step: 180, cx: -20, cy: 0 } })
    expect(c.ids.map(id => at(c, id))).toEqual([[-25, 0], [-15, 0]])
    expect(() => transformFeatures(shifted, [THROUGH], { pattern: { kind: 'CIRCULAR', count: 5, step: 100 } })).toThrow('more than once round')
  })
  test('mirror about X changes Y, about Y changes X, both makes the four corners', () => {
    const blind = hole(BLIND)
    expect([blind.x, blind.y]).toEqual([-25, 15])
    const mx = transformFeatures(shifted, [BLIND], { mirror: 'X' })
    expect(mx.ids.map(id => at(mx, id))).toEqual([[-25, 15], [-25, -15]])
    const my = transformFeatures(shifted, [BLIND], { mirror: 'Y' })
    expect(my.ids.map(id => at(my, id))).toEqual([[-25, 15], [25, 15]])
    const both = transformFeatures(shifted, [BLIND], { mirror: 'XY' })
    expect(both.ids.map(id => at(both, id))).toEqual([[-25, 15], [-25, -15], [25, 15], [25, -15]])
    expect(allMoves({ mirror: 'XY' }).length).toBe(4)
  })
  test('a copy on a feature that is already in the model is that feature, not a second one', () => {
    // mirroring the pocket's Y-symmetric Ø3 hole (X-5 Y0) about X lands on itself
    const r = transformFeatures(shifted, [DEEP], { mirror: 'X' })
    expect(r.ids).toEqual([DEEP])
    expect(r.part.holes.length).toBe(shifted.holes.length)
    expect(r.notes.join(' ')).toContain('already a feature of the model')
  })
  test('a pocket copied by a mirror is the same shape on the other side, outline still counter-clockwise', () => {
    const p = shifted.pockets[Number(POCKET.slice(1))]
    const r = transformFeatures(shifted, [POCKET], { mirror: 'Y' })
    expect(r.ids.length).toBe(2)
    const copy = r.part.pockets[Number(r.ids[1].slice(1))]
    const a = polygonOf(p.loops[0]), b = polygonOf(copy.loops[0])
    expect(b.length).toBe(a.length)
    const xs = a.map(q => q[0]), xb = b.map(q => q[0])
    expect(Math.min(...xs)).toBeCloseTo(0, 3); expect(Math.max(...xs)).toBeCloseTo(40, 3)
    expect(Math.min(...xb)).toBeCloseTo(-40, 3); expect(Math.max(...xb)).toBeCloseTo(0, 3)
    const ys = a.map(q => q[1]).sort((u, v) => u - v), yb = b.map(q => q[1]).sort((u, v) => u - v)
    expect(yb).toEqual(ys)
    const area = (ring: number[][]) => ring.reduce((s, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return s + x * y2 - x2 * y }, 0) / 2
    expect(area(a)).toBeGreaterThan(0); expect(area(b)).toBeGreaterThan(0)
    expect(copy.floor).toBe(p.floor); expect(copy.top).toBe(p.top)
    // about a zero 10 mm along the pocket, the mirror image overlaps the pocket itself; 40 mm along it lands outside the block
    expect(() => transformFeatures(shiftPart(P, { A: { x: 10, y: 0, z: 0 } }), [POCKET], { mirror: 'Y' })).toThrow('lands inside pocket P0')
    expect(() => transformFeatures(shiftPart(P, { A: { x: 40, y: 0, z: 0 } }), [POCKET], { mirror: 'Y' })).toThrow('outside the block')
  })
  test('refused: outside the block, onto another hole, open pockets, a bad pattern', () => {
    expect(() => transformFeatures(shifted, [THROUGH], { pattern: { kind: 'LINEAR', count: 3, dx: 40, dy: 0 } })).toThrow('outside the block')
    expect(() => transformFeatures(shifted, [THROUGH], { pattern: { kind: 'LINEAR', count: 2, dx: 15, dy: 0 } })).toThrow('runs into hole')
    expect(() => transformFeatures(shifted, [THROUGH], { pattern: { kind: 'LINEAR', count: 1, dx: 15, dy: 0 } })).toThrow('at least 2 places')
    expect(() => transformFeatures(shifted, [THROUGH], { pattern: { kind: 'LINEAR', count: 2, dx: 0, dy: 0 } })).toThrow('needs a step')
    expect(() => transformFeatures(shifted, ['H99'], { mirror: 'X' })).toThrow('not a hole')
  })
  test('in a program: the operation cuts the original and the copies, at the exact places', () => {
    const [prog] = make([{ kind: 'DRILL', features: [THROUGH], toolNo: 2, transform: { pattern: { kind: 'LINEAR', count: 3, dx: -10, dy: 0 } } }])
    const cycles = prog.code.split('\n').filter(l => l.includes('G83') || l.includes('G81'))
    expect(cycles.map(l => l.match(/X(-?[\d.]+) Y(-?[\d.]+)/)!.slice(1).map(Number))).toEqual([[-25, 0], [-35, 0], [-45, 0]])
    expect(prog.notes.join(' ')).toContain('2 new places')
  })
  test('refused in a program, with the operation named', () => {
    expect(() => make([{ kind: 'DRILL', features: [THROUGH], toolNo: 2, transform: { pattern: { kind: 'LINEAR', count: 3, dx: 40, dy: 0 } } }])).toThrow(/^Operation 1 \(drilling\): a copy of H\d+ .* outside the block/)
    expect(() => make([{ kind: 'FACE', features: [], toolNo: 2, toolDia: 63, side: 'A', transform: { mirror: 'X' } }])).toThrow('Face milling')
  })
})

describe('order of the features', () => {
  test('nearest first is a shorter route than the order picked, and exact', () => {
    // from X0 Y0: Ø3 (-5, 0), Ø8.5 (-25, 0), Ø8 (-25, 15)
    const ids = [BLIND, THROUGH, DEEP]
    expect(orderFeatures(shifted, ids, 'PICKED')).toEqual(ids)
    expect(orderFeatures(shifted, ids, 'NEAREST')).toEqual([DEEP, THROUGH, BLIND])
    expect(travel(shifted, [DEEP, THROUGH, BLIND])).toBe(5 + 20 + 15)
    expect(travel(shifted, ids)).toBeGreaterThan(travel(shifted, [DEEP, THROUGH, BLIND]))
    expect(travel(shifted, ids)).toBe(Math.round((Math.hypot(25, 15) + 15 + 20) * 1000) / 1000)
  })
  test('in a program the spot drilling visits the holes in the chosen order', () => {
    const xs = (order?: 'NEAREST') => make([{ kind: 'SPOT', features: [BLIND, THROUGH, DEEP], toolNo: 1, ...(order ? { order } : {}) }])[0].code
      .split('\n').filter(l => /G8\d X/.test(l)).map(l => Number(l.match(/X(-?[\d.]+)/)![1]))
    expect(xs()).toEqual([-25, -25, -5])
    expect(xs('NEAREST')).toEqual([-5, -25, -25])
  })
  test('the same feature twice in one operation is refused', () => {
    expect(() => make([{ kind: 'SPOT', features: [THROUGH, THROUGH], toolNo: 1 }])).toThrow('chosen twice')
  })
})

describe('safe height and direction per side', () => {
  test('each side keeps its own safe height', () => {
    const progs = make([{ kind: 'SPOT', features: [THROUGH], toolNo: 1 }], { safeBy: { A: 80 } })
    expect(progs[0].code).toContain('G43 Z80')
    expect(make([{ kind: 'DEEP_DRILL', features: [DEEP], toolNo: 7 }], { safeBy: { A: 70 } })[0].code).toContain('G43 Z70')
    expect(make([{ kind: 'SPOT', features: [THROUGH], toolNo: 1 }])[0].code).toContain('G43 Z50')
  })
  test('refused: below 5 mm, above 500 mm; a side with no operation is noted', () => {
    const op: ManualOperation[] = [{ kind: 'SPOT', features: [THROUGH], toolNo: 1 }]
    expect(() => make(op, { safeBy: { A: 3 } })).toThrow('at least 5 mm')
    expect(() => make(op, { safeBy: { A: 800 } })).toThrow('more than 500')
    expect(make(op, { safeBy: { B: 60 } })[0].notes.join(' ')).toContain('no operation works on side B')
    expect(make(op, { directionBy: { B: 'CONVENTIONAL' } })[0].notes.join(' ')).toContain('milling direction is set for side B')
  })
  test('a side that needs a taller safe height than the zero allows is refused (existing rule, per side)', () => {
    const op: ManualOperation[] = [{ kind: 'SPOT', features: [THROUGH], toolNo: 1 }]
    expect(() => manualPrograms(P, op, { ...mill, safeBy: { A: 10 } } as MillSettings, 'Block', { A: { z: -8 } })).toThrow('safe height')
  })
  test('side direction: conventional on a side equals the conventional setting, and differs from climb', () => {
    const pocket: ManualOperation[] = [{ kind: 'MILL', features: [POCKET], toolNo: 3, toolDia: 8 }]
    const climb = make(pocket)[0].code, conv = make(pocket, { conventional: true })[0].code
    expect(conv).not.toBe(climb)
    expect(make(pocket, { directionBy: { A: 'CONVENTIONAL' } })[0].code).toBe(conv)
    expect(make(pocket, { conventional: true, directionBy: { A: 'CLIMB' } })[0].code).toBe(climb)
  })
})

describe('cutting minutes and cycle time from the program text', () => {
  const code = [
    'T5 M06', 'G54 G00 X0. Y0.', 'S1000 M03', 'G43 Z50. H5 M08',
    'G00 X30. Y40.', 'G01 Z-10. F100.', 'G01 X60. F200.', 'G02 X60. Y40. I-10. J0. F200.', 'G00 Z50. M09', 'M05',
    'T6 M06', 'G43 Z50. H6 M08', 'G98 G81 X60. Y40. Z-5. R2. F50.', 'G80', 'G04 P1000', 'M30',
  ].join('\n')
  test('without limits: feeds as written, rapids and tool changes cost nothing', () => {
    const t = readCodeTime(code, 50)
    // 60 mm down at 100 + 30 mm at 200 + a full circle of radius 10 at 200 + 7 mm at 50
    expect(t.perTool).toEqual([{ toolNo: 5, cutMin: 0.6 + 0.15 + 0.314, rapidMin: 0 }, { toolNo: 6, cutMin: 0.14, rapidMin: 0 }].map(x => ({ ...x, cutMin: Math.round(x.cutMin * 1000) / 1000 })))
    expect(t.changes).toBe(2)
  })
  test('with limits: feed is capped at the machine maximum, rapids and changes are added', () => {
    const t = readCodeTime(code, 50, { maxFeed: 150, rapidRate: 10_000, toolChangeSec: 6 })
    const cut5 = 60 / 100 + 30 / 150 + (2 * Math.PI * 10) / 150
    expect(t.perTool[0].cutMin).toBeCloseTo(cut5, 3)
    expect(t.perTool[1].cutMin).toBeCloseTo(7 / 50, 3)
    // rapids: X0 Y0 -> X30 Y40 at z 50 (50 mm), Z-10 -> Z50 (60 mm); cycle: from (60,40,50) -> (60,40): the tool is at X60 Y40, 0 mm; down to R2: 48; back to Z-5 -> 50: 55
    expect(t.rapidMin).toBeCloseTo((50 + 60 + 48 + 55 + Math.hypot(60 - 60, 0)) / 10_000, 3)
    expect(t.changeMin).toBeCloseTo(0.2, 3)
    expect(t.dwellMin).toBeCloseTo(1 / 60, 3)
    expect(t.totalMin).toBeCloseTo(t.cutMin + t.rapidMin + t.changeMin + t.dwellMin, 3)
  })
  test('a real program: every tool is counted, and the time is longer with a slow machine', () => {
    const progs = make([{ kind: 'SPOT', features: [THROUGH, DEEP], toolNo: 1 }, { kind: 'DRILL', features: [THROUGH], toolNo: 2 }, { kind: 'MILL', features: [POCKET], toolNo: 3, toolDia: 8 }])
    const times = progs.map(p => readCodeTime(p.code, 50))
    const by = cuttingByTool(times)
    expect([...by.keys()].sort()).toEqual([1, 2, 3])
    expect(by.get(3)!).toBeGreaterThan(by.get(1)!)
    const fast = readCodeTime(progs[0].code, 50, { maxFeed: 100_000, rapidRate: 30_000, toolChangeSec: 3 })
    const slow = readCodeTime(progs[0].code, 50, { maxFeed: 300, rapidRate: 3_000, toolChangeSec: 15 })
    expect(slow.totalMin).toBeGreaterThan(fast.totalMin)
    expect(slow.cutMin).toBeGreaterThan(fast.cutMin)
    expect(fast.unread).toBe(0)
  })
  test('annotate: with machine limits the minutes come from them, and the old estimate is kept', () => {
    const progs = make([{ kind: 'DRILL', features: [THROUGH], toolNo: 2 }])
    const plain = annotatePrograms(progs, mill)
    expect(plain.programs[0].minutes).toBe(progs[0].minutes)
    expect((plain.programs[0] as { time?: unknown }).time).toBeUndefined()
    const timed = annotatePrograms(progs, { ...mill, machine: { maxFeed: 5000, rapidRate: 20_000, toolChangeSec: 5 } } as MillSettings)
    const time = timed.programs[0].time!
    expect(time.basis).toBe('MACHINE_LIMITS')
    expect(time.estimateMin).toBe(progs[0].minutes)
    expect(timed.programs[0].minutes).toBe(Math.round(time.totalMin * 100) / 100)
    expect(time.changeMin).toBeCloseTo(5 / 60, 3)
  })
})

describe('tool life', () => {
  test('levels: unknown without a life, ok, near at 80 per cent, over when the cut is longer than what is left', () => {
    const cut = new Map([[1, 10], [2, 9], [3, 11], [4, 5]])
    const use = toolUse(cut, { 1: { lifeMin: 100 }, 2: { lifeMin: 10 }, 3: { lifeMin: 10 }, 4: { lifeMin: 100, usedMin: 97 } })
    expect(use.map(u => u.level)).toEqual(['ok', 'near', 'over', 'over'])
    expect(use[3].text).toContain('only 3 min of its 100 min life left')
    expect(toolUse(new Map([[7, 4]]))[0].level).toBe('unknown')
  })
  test('a program that cuts longer than the life warns in its notes, and in the tool use list', () => {
    const progs = make([{ kind: 'DRILL', features: [THROUGH], toolNo: 2 }, { kind: 'MILL', features: [POCKET], toolNo: 3, toolDia: 8 }])
    const cut = cuttingByTool(progs.map(p => readCodeTime(p.code, 50))).get(3)!
    expect(cut).toBeGreaterThan(0.5)
    const r = annotatePrograms(progs, mill, { '3': { lifeMin: cut / 2 }, '2': { lifeMin: 500 } })
    expect(r.toolUse.find(u => u.toolNo === 3)!.level).toBe('over')
    expect(r.toolUse.find(u => u.toolNo === 2)!.level).toBe('ok')
    expect(r.programs.flatMap(p => p.notes).some(n => n.startsWith('TOOL LIFE: T3 cuts'))).toBe(true)
    expect(r.programs.flatMap(p => p.notes).some(n => n.includes('T2 cuts'))).toBe(false)
  })
})

describe('input', () => {
  const base = { mill: { ...mill, safeZ: 50 }, operations: [{ kind: 'DRILL', features: ['H0'], toolNo: 1 }] }
  test('the new fields are accepted and checked', () => {
    const ok = manualSchema.safeParse({
      ...base, mill: { ...base.mill, safeBy: { A: 60 }, directionBy: { B: 'CONVENTIONAL' }, machine: { maxFeed: 8000, rapidRate: 24000, toolChangeSec: 4 }, gunDrill: { minDia: 2, maxDia: 20, maxRatio: 80 } },
      operations: [{ kind: 'BACK_BORE', features: ['H0'], toolNo: 1, toolDia: 3, preDia: 6.5, transform: { pattern: { kind: 'LINEAR', count: 3, dx: 10, dy: 0 }, mirror: 'X' }, order: 'NEAREST' }], toolLife: { '1': { lifeMin: 120, usedMin: 10 } },
    })
    expect(ok.success).toBe(true)
    const bad = (patch: object) => manualSchema.safeParse({ ...base, ...patch }).success
    expect(bad({ operations: [{ kind: 'BACK_BORE', features: ['H0'], toolNo: 1, toolDia: 3 }] })).toBe(false)
    expect(bad({ operations: [{ kind: 'DRILL', features: ['H0'], toolNo: 1, transform: { pattern: { kind: 'LINEAR', count: 1, dx: 5, dy: 0 } } }] })).toBe(false)
    expect(bad({ operations: [{ kind: 'DRILL', features: ['H0'], toolNo: 1, order: 'RANDOM' }] })).toBe(false)
    expect(bad({ mill: { ...base.mill, safeBy: { A: 2 } } })).toBe(false)
    expect(bad({ mill: { ...base.mill, machine: { maxFeed: 8000, rapidRate: 24000 } } })).toBe(false)
    expect(bad({ mill: { ...base.mill, gunDrill: { minDia: 20, maxDia: 5, maxRatio: 50 } } })).toBe(false)
  })
  test('the tool library takes a life in cutting minutes', () => {
    expect(updateToolSchema.parse({ lifeMinutes: '90' }).lifeMinutes).toBe(90)
    expect(updateToolSchema.parse({ lifeMinutes: '' }).lifeMinutes).toBeNull()
    expect(updateToolSchema.safeParse({ lifeMinutes: 0 }).success).toBe(false)
  })
})
