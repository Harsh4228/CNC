import { describe, expect, test } from 'bun:test'
import { buildUndercutOp, EMPTY_UNDERCUT, fromLibrary, parsePath, undercutSummary, type UndercutForm } from './camUndercut'
import { buildMore, EMPTY_MORE } from './camHandMore'
import { kindName, operationSummary, operationTarget } from './camWorkspace'
import type { CamLibraryTool } from './api'

const slot: UndercutForm = { ...EMPTY_UNDERCUT, toolDia: '12', from: '-30', to: '15', throatWidth: '8', depth: '10', headWidth: '12', throatDepth: '4', neckDia: '7', headThick: '5', neckLength: '12' }

describe('T-slot and dovetail form', () => {
  test('a T-slot is built with its cutter sizes, and the tool number defaults to the next free one', () => {
    const r = buildUndercutOp('T_SLOT', slot, [], 6)
    expect('op' in r && r.op).toMatchObject({ kind: 'T_SLOT', toolNo: 6, toolDia: 12, side: 'A', features: [], undercut: { axis: 'X', entry: 'RELIEF', throatWidth: 8, headWidth: 12, throatDepth: 4, neckDia: 7, headThick: 5, neckLength: 12, from: -30, to: 15 } })
    expect('op' in r && r.op.undercut).not.toHaveProperty('angle')
  })
  test('says what is missing in plain words', () => {
    expect(buildUndercutOp('T_SLOT', { ...slot, neckDia: '' }, [], 1)).toEqual({ error: 'Give the neck diameter' })
    expect(buildUndercutOp('T_SLOT', { ...slot, headWidth: '' }, [], 1)).toEqual({ error: 'Give the width of the slot head and the depth of the throat above it' })
    expect(buildUndercutOp('DOVETAIL', slot, [], 1)).toEqual({ error: 'Give the dovetail wall angle and the cutter flank angle' })
    expect(buildUndercutOp('T_SLOT', { ...slot, to: '' }, [], 1)).toEqual({ error: 'Give the position of the slot and where the cutter starts and stops along it' })
    expect(buildUndercutOp('T_SLOT', slot, ['H1'], 1)).toEqual({ error: 'No hole or pocket is picked for this operation. Clear the chosen features' })
  })
  test('a dovetail carries the angles and no head width', () => {
    const r = buildUndercutOp('DOVETAIL', { ...slot, angle: '30', flankAngle: '30' }, [], 2)
    expect('op' in r && r.op.undercut).toMatchObject({ angle: 30, flankAngle: 30 })
    expect('op' in r && r.op.undercut).not.toHaveProperty('headWidth')
  })
  test('the cutter is filled from a library tool', () => {
    const t = { diameterMm: '12.000', neckDiameterMm: '7.000', headThicknessMm: '5.000', neckLengthMm: '12.00', flankAngleDeg: null } as CamLibraryTool
    expect(fromLibrary(t)).toEqual({ toolDia: '12', neckDia: '7', headThick: '5', neckLength: '12', flankAngle: '' })
  })
})

describe('wrap form', () => {
  const wrap: UndercutForm = { ...EMPTY_UNDERCUT, toolDia: '0.5', diameter: '40', text: 'AB-1', path: '0 0\n30 0' }
  test('text and path', () => {
    const t = buildUndercutOp('WRAP_TEXT', wrap, [], 3)
    expect('op' in t && t.op).toMatchObject({ kind: 'WRAP_TEXT', toolNo: 3, wrap: { axis: 'A', diameter: 40, depth: 0.2, text: 'AB-1', height: 4, textAngle: 0, startAngle: 0, startAlong: 0 } })
    const p = buildUndercutOp('WRAP_PATH', { ...wrap, closed: true, rotaryAxis: 'B' }, [], 4)
    expect('op' in p && p.op.wrap).toMatchObject({ axis: 'B', path: [[0, 0], [30, 0]], closed: true })
  })
  test('refuses bad input in words', () => {
    expect(buildUndercutOp('WRAP_TEXT', { ...wrap, diameter: '' }, [], 1)).toEqual({ error: 'Give the diameter of the cylinder' })
    expect(buildUndercutOp('WRAP_TEXT', { ...wrap, text: 'a~b' }, [], 1)).toEqual({ error: 'The stroke font has letters, digits, space and - . / : only' })
    expect(buildUndercutOp('WRAP_PATH', { ...wrap, path: '0 0' }, [], 1)).toEqual({ error: 'Type at least two points as "round along", one pair per line (mm round the part, mm along it)' })
  })
  test('parsePath', () => {
    expect(parsePath('1 2; 3,4')).toEqual([[1, 2], [3, 4]])
    expect(parsePath('1 x')).toBeNull()
  })
})

describe('the lists and the machine', () => {
  test('names and summaries for the operation list', () => {
    const r = buildUndercutOp('T_SLOT', slot, [], 6)
    const op = 'op' in r ? r.op : (undefined as never)
    expect(kindName('T_SLOT')).toBe('T-slot (typed slot, T-slot cutter)')
    expect(kindName('WRAP_TEXT')).toBe('Wrapped engraving (4th axis)')
    expect(undercutSummary(op)).toBe('throat 8, head 12, 10 deep · X -30 to 15 at Y0 · relief')
    expect(operationSummary(op)).toContain('throat 8, head 12')
    expect(operationTarget(op, id => id)).toBe('outer face of side A')
  })
  test('the rotary axes of the machine go to the server only when set', () => {
    expect(buildMore(EMPTY_MORE)).toEqual({ more: {} })
    expect(buildMore({ ...EMPTY_MORE, rotary: 'A' })).toEqual({ more: { machineRotary: 'A' } })
  })
})
