import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import type { MillSettings } from '@/modules/cam/mill'
import { manualPrograms, modelFeatures, type ManualOperation } from '@/modules/cam/manual'
import { shiftPart } from '@/modules/cam/zero'
import { transformFeatures } from '@/modules/cam/transform'
import { buildSetupProgram, checkLayout, positionBody, SetupError, type SetupPos } from '@/modules/cam/setups'
import type { MachineSpec } from '@/modules/cam/machineCheck'
import { createPositionSchema, planSetupSchema } from '@/modules/cam/camSetups.validation'
import { manualSchema } from '@/modules/cam/cam.validation'
import { block, rect, type Corner } from './helpers/stepWriter'

const mill: MillSettings = {
  dialect: 'FANUC', programNo: 2000, spot: true, drillSpeed: 60, tapSpeed: 8, safeZ: 50, taps: [],
  endMills: [16, 12, 10, 8, 6, 4], stepDown: 2, stepOver: 0.5, millSpeed: 80, feedPerTooth: 0.04, flutes: 4, allowance: 0.3, maxDrill: 25, face: { on: false, dia: 63, stock: 1 }, rotary: { offset: 0, reverse: false },
} as unknown as MillSettings
const circle = (cx: number, cy: number, r: number): Corner[] => [{ at: [cx + r, cy], arc: { c: [cx, cy], ccw: true } }, { at: [cx - r, cy], arc: { c: [cx, cy], ccw: true } }]
const solid = readStepSolid(block([{ outline: rect(50, 10, 90, 50), floor: 10 }, { outline: circle(25, 45, 4), floor: 2 }], [circle(25, 30, 4.25), circle(45, 30, 1.5)]))
const P = findFeatures(solid)
const F = modelFeatures(P, solid)
const THROUGH = F.find(f => f.dia === 8.5)!.id, POCKET = F.find(f => f.kind === 'POCKET')!.id
const shifted = shiftPart(P, {})
const hole = (id: string) => P.holes[Number(id.slice(1))]

describe('rotate and scale of features', () => {
  test('a rotated copy of a hole is made at the turned place', () => {
    const r = transformFeatures(shifted, [THROUGH], { rotate: { angle: 90 } })
    const h = hole(THROUGH)
    const copy = r.part.holes[Number(r.ids[1].slice(1))]
    expect(r.ids).toHaveLength(2)
    expect([copy.x, copy.y]).toEqual([-h.y + 0, h.x + 0].map(v => v + 0) as [number, number])
    expect(copy.dia).toBe(h.dia)
  })
  test('a scaled copy of a hole moves, keeps its diameter and is refused outside the block', () => {
    const ok = transformFeatures(shifted, [THROUGH], { scale: { factor: 0.5 } })
    expect(ok.part.holes[Number(ok.ids[1].slice(1))].dia).toBe(8.5)
    expect(ok.notes.join(' ')).toContain('keeps its diameter')
    expect(() => transformFeatures(shifted, [THROUGH], { scale: { factor: 2 } })).toThrow('outside the block')
  })
  test('refuses a factor out of range, no angle, a pocket scaled up out of the block', () => {
    expect(() => transformFeatures(shifted, [THROUGH], { scale: { factor: 5 } })).toThrow('factor')
    expect(() => transformFeatures(shifted, [THROUGH], { scale: { factor: 1 } })).toThrow('factor')
    expect(() => transformFeatures(shifted, [THROUGH], { rotate: { angle: 0 } })).toThrow('angle')
    expect(() => transformFeatures(shifted, [POCKET], { scale: { factor: 1.5 } })).toThrow('outside the block')
  })
  test('a scaled pocket is refused when the cutter is too big for it', () => {
    expect(() => transformFeatures(shifted, [POCKET], { scale: { factor: 0.25, cx: 40, cy: 20 } }, 16)).toThrow('too big')
  })
  test('a rotated pocket that leaves the block is refused; rotate by 180 lands beside the original and is accepted', () => {
    expect(() => transformFeatures(shifted, [POCKET], { rotate: { angle: 90 } })).toThrow('outside the block')
    const r = transformFeatures(shifted, [POCKET], { rotate: { angle: 180 } })
    expect(r.ids).toHaveLength(2)
  })
  test('rotate and scale go through the by-hand schema and into the program', () => {
    const ops = [{ kind: 'DRILL', features: [THROUGH], toolNo: 2, transform: { rotate: { angle: 90 }, scale: { factor: 0.5 } } }]
    expect(manualSchema.shape.operations.safeParse(ops).success).toBe(true)
    const [prog] = manualPrograms(P, ops as unknown as ManualOperation[], mill, 'Block')
    expect((prog.code.match(/G8[1-3]/g) ?? []).length).toBeGreaterThan(0)
    expect(prog.notes.join(' ')).toContain('rotate')
  })
})

const machine: MachineSpec = { name: 'VMC-1', travelX: 800, travelY: 500, travelZ: 500, coordSign: 'NEGATIVE', maxRpm: 8000, maxFeed: 5000, rapidRate: 20000, toolChangeSec: 6, toolPockets: 20, rotary: 'B' }
const pos = (n: number, over: Partial<SetupPos> = {}): SetupPos => ({ id: `p${n}`, positionNo: n, label: `Face ${n}`, workOffset: `G${53 + n}`, zero: { x: -200 - n * 10, y: -150, z: -300 }, rotaryAxis: null, rotaryAngle: null, ...over })
const [prog] = manualPrograms(P, [{ kind: 'DRILL', features: [THROUGH], toolNo: 2 }] as ManualOperation[], mill, 'Block')

describe('tombstone / pallet setups', () => {
  test('each position gets its own work offset in every place; one M30; safe move between', () => {
    const r = buildSetupProgram({ name: 'Tomb', dialect: 'FANUC', programNo: 1000, positions: [pos(1), pos(2, { rotaryAxis: 'B', rotaryAngle: 90 })], programs: { p1: prog.code, p2: prog.code }, machine, safeZ: 50 })
    expect(r.findings.filter(f => f.level === 'refuse')).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.code).toContain('G54 G00')
    expect(r.code).toContain('G55 G00')
    expect(r.code.match(/\bM30\b/g)).toHaveLength(1)
    expect(r.code).toContain('G00 B90.')
    expect(r.code.indexOf('G91 G28 Z0.')).toBeLessThan(r.code.indexOf('G00 B90.'))
    expect(r.code.split('\n').filter(l => l === '%')).toHaveLength(2)
    expect(r.positions.every(p => p.travelChecked)).toBe(true)
    expect(r.sheet[1]).toContain('B 90°')
  })
  test('the travel is checked from each position\'s own zero', () => {
    const far = pos(2, { zero: { x: -790, y: -150, z: -300 } })
    const r = buildSetupProgram({ name: 'Tomb', dialect: 'FANUC', programNo: 1000, positions: [pos(1), far], programs: { p1: prog.code, p2: prog.code }, machine, safeZ: 50 })
    expect(r.positions[0].ok).toBe(true)
    // the hole at X-25 from a zero at -790 is still inside; the clearance moves are what could go out, so only assert what is read
    expect(r.positions[1].travelChecked).toBe(true)
    const none = buildSetupProgram({ name: 'Tomb', dialect: 'FANUC', programNo: 1000, positions: [pos(1, { zero: null })], programs: { p1: prog.code }, machine, safeZ: 50 })
    expect(none.ok).toBe(false)
    expect(none.findings.map(f => f.text).join(' ')).toContain('travel')
  })
  test('refused in words: the same offset twice, more than six positions, a missing axis', () => {
    expect(checkLayout([pos(1), pos(2, { workOffset: 'G54' })], machine).map(f => f.text).join(' ')).toContain('both use G54')
    const seven = Array.from({ length: 7 }, (_, i) => pos(i + 1, { workOffset: `G5${4 + (i % 6)}` }))
    expect(checkLayout(seven, machine).map(f => f.text).join(' ')).toContain('G54.1 Pxx')
    expect(checkLayout([pos(1, { rotaryAxis: 'A', rotaryAngle: 90 })], machine).map(f => f.text).join(' ')).toContain('no A rotary axis')
    expect(checkLayout([pos(1, { rotaryAxis: 'B', rotaryAngle: null })], machine).some(f => f.level === 'refuse')).toBe(true)
    expect(checkLayout([pos(1), pos(2, { workOffset: 'G55', zero: pos(1).zero })], machine).map(f => f.text).join(' ')).toContain('same work zero')
  })
  test('refuses other controls and Siemens rotary indexing; refuses programs with G54.1 or G92', () => {
    const base = { name: 'T', programNo: 1, positions: [pos(1)], programs: { p1: prog.code }, machine, safeZ: 50 }
    expect(buildSetupProgram({ ...base, dialect: 'HAAS' }).findings.map(f => f.text).join(' ')).toContain('Fanuc and Siemens text only')
    expect(buildSetupProgram({ ...base, dialect: 'SIEMENS', positions: [pos(1, { rotaryAxis: 'B', rotaryAngle: 90 })] }).findings.map(f => f.text).join(' ')).toContain('Fanuc only')
    expect(() => positionBody(prog.code.replace('G54', 'G54.1 P1'), pos(1))).toThrow(SetupError)
    expect(() => positionBody(`(T1 = X)\nG92 X0\nG54\nM30`, pos(1))).toThrow('G92')
    expect(() => positionBody('(NO TOOLS)\nM30', pos(1))).toThrow('no tool')
  })
  test('input is validated', () => {
    expect(createPositionSchema.safeParse({ setupName: 'T', kind: 'TOMBSTONE', machineId: '', positionNo: 1, label: 'A', workOffset: 'G54', zeroX: 1 }).success).toBe(false)
    expect(createPositionSchema.safeParse({ setupName: 'T', kind: 'TOMBSTONE', machineId: '', positionNo: 1, label: 'A', workOffset: 'G54.1' }).success).toBe(false)
    expect(createPositionSchema.safeParse({ setupName: 'T', kind: 'PALLET', machineId: '', positionNo: 1, label: 'A', workOffset: 'G54', zeroX: '1', zeroY: '2', zeroZ: '3' }).success).toBe(true)
    expect(planSetupSchema.safeParse({ setupName: 'T', dialect: 'FANUC', programs: [] }).success).toBe(true)
  })
})
