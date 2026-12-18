import { describe, expect, test } from 'bun:test'
import { buildExtraOp, EMPTY_EXTRA, extraSummary, parseCentres, type ExtraForm } from './camExtra'

const f = (o: Partial<ExtraForm>): ExtraForm => ({ ...EMPTY_EXTRA, ...o })

describe('extra by-hand operations', () => {
  test('thread mill on picked holes, with the thread named from size and pitch', () => {
    const r = buildExtraOp('THREAD_MILL', f({ toolDia: '6', majorDia: '10', pitch: '1.5', leftHand: true }), ['H1', 'H2'], 5)
    expect(r).toEqual({ op: expect.objectContaining({ kind: 'THREAD_MILL', features: ['H1', 'H2'], toolNo: 5, majorDia: 10, thread: { name: 'M10x1.5', pitch: 1.5 }, leftHand: true, toolDia: 6 }) })
    expect(buildExtraOp('THREAD_MILL', f({ toolDia: '6', majorDia: '10', pitch: '1.5' }), [], 5)).toEqual({ error: 'Click the holes to thread on the model' })
    expect(buildExtraOp('THREAD_MILL', f({ majorDia: '10', pitch: '1.5' }), ['H1'], 5)).toEqual({ error: 'Give the thread mill diameter' })
  })
  test('external thread needs centres and a length, and takes no picked features', () => {
    expect(buildExtraOp('THREAD_MILL', f({ toolDia: '6', majorDia: '10', pitch: '1.5', external: true, centres: '30 10; 60,10' }), ['H1'], 1)).toEqual({ error: 'Give the thread length from the outer face' })
    const r = buildExtraOp('THREAD_MILL', f({ toolDia: '6', majorDia: '10', pitch: '1.5', external: true, centres: '30 10; 60,10', threadDepth: '8', side: 'B' }), ['H1'], 1)
    expect(r).toEqual({ op: expect.objectContaining({ features: [], external: true, at: [[30, 10], [60, 10]], side: 'B', threadDepth: 8 }) })
    expect(parseCentres('x y')).toBeNull()
    expect(parseCentres('')).toBeNull()
  })
  test('deep drill, rest and engraving', () => {
    expect(buildExtraOp('DEEP_DRILL', f({ chipBreak: true, retract: '1', peck: '2' }), ['H0'], 3)).toEqual({ op: expect.objectContaining({ kind: 'DEEP_DRILL', chipBreak: true, retract: 1, peck: 2 }) })
    expect(buildExtraOp('DEEP_DRILL', f({}), ['P0'], 3)).toEqual({ error: 'Click the holes to drill on the model' })
    expect(buildExtraOp('REST', f({ toolDia: '4', bigDia: '10' }), ['P0'], 4)).toEqual({ op: expect.objectContaining({ kind: 'REST', features: ['P0'], bigDia: 10, toolDia: 4 }) })
    expect(buildExtraOp('REST', f({ toolDia: '4' }), ['H0'], 4)).toEqual({ error: 'Click the pocket to clean' })
    const e = buildExtraOp('ENGRAVE', f({ text: 'PI-1729', toolDia: '0.5', height: '6', depth: '0.2', x: '-40', y: '-20' }), [], 9)
    expect(e).toEqual({ op: expect.objectContaining({ kind: 'ENGRAVE', text: 'PI-1729', x: -40, y: -20, side: 'A', features: [] }) })
    expect(buildExtraOp('ENGRAVE', f({ text: 'A@', toolDia: '0.5' }), [], 9)).toEqual({ error: 'The stroke font has letters, digits, space and - . / : only' })
    expect(buildExtraOp('ENGRAVE', f({ text: 'A', toolDia: '0.5' }), ['P0'], 9)).toEqual({ op: expect.objectContaining({ features: ['P0'] }) })
  })
  test('the list line says what was asked', () => {
    expect(extraSummary({ kind: 'DEEP_DRILL', features: [], toolNo: 1, chipBreak: true, peck: 2 })).toBe('chip-breaking (G73) · peck 2')
    expect(extraSummary({ kind: 'REST', features: [], toolNo: 1, bigDia: 10 })).toBe('after Ø10')
  })
})
