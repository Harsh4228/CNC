import { describe, expect, test } from 'bun:test'
import { buildMore, buildTransform, EMPTY_MORE, EMPTY_TRANSFORM, moveFeature, transformSummary } from './camHandMore'
import { buildExtraOp, EMPTY_EXTRA } from './camExtra'

describe('pattern, mirror and order', () => {
  test('nothing chosen adds nothing to the operation', () => {
    expect(buildTransform(EMPTY_TRANSFORM)).toEqual({ fields: {} })
  })
  test('linear and circular patterns, mirror and nearest-first', () => {
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'LINEAR', count: '4', dx: '10', mirror: 'X', order: 'NEAREST' }))
      .toEqual({ fields: { transform: { pattern: { kind: 'LINEAR', count: 4, dx: 10, dy: 0 }, mirror: 'X' }, order: 'NEAREST' } })
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'CIRCULAR', count: '6', step: '60', cx: '5', cy: '-5' }))
      .toEqual({ fields: { transform: { pattern: { kind: 'CIRCULAR', count: 6, step: 60, cx: 5, cy: -5 } } } })
  })
  test('plain messages for what cannot work', () => {
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'LINEAR', count: '1', dx: '5' })).toEqual({ error: 'The number of places must be a whole number from 2 to 50' })
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'LINEAR', count: '3' })).toEqual({ error: 'Give the distance between copies in X or Y' })
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'CIRCULAR', count: '3' })).toEqual({ error: 'Give the angle between copies' })
    expect(buildTransform({ ...EMPTY_TRANSFORM, pattern: 'CIRCULAR', count: '9', step: '60' })).toEqual({ error: 'Those copies go more than once round the circle' })
  })
  test('rotate and scale are added, and refused when out of range', () => {
    expect(buildTransform({ ...EMPTY_TRANSFORM, rotAngle: '90', rotCx: '5', scaleFactor: '0.5' }))
      .toEqual({ fields: { transform: { rotate: { angle: 90, cx: 5, cy: 0 }, scale: { factor: 0.5, cx: 0, cy: 0 } } } })
    expect(buildTransform({ ...EMPTY_TRANSFORM, rotAngle: '400' })).toEqual({ error: 'Rotate needs an angle from -360 to 360 degrees, not 0' })
    expect('error' in buildTransform({ ...EMPTY_TRANSFORM, scaleFactor: '5' })).toBe(true)
    expect('error' in buildTransform({ ...EMPTY_TRANSFORM, scaleFactor: '1' })).toBe(true)
    expect(transformSummary({ kind: 'DRILL', features: [], toolNo: 1, transform: { rotate: { angle: 90 }, scale: { factor: 2 } } })).toBe('turned 90° · scaled by 2')
  })
  test('words for the list, and moving a feature in the order', () => {
    expect(transformSummary({ kind: 'DRILL', features: [], toolNo: 1, order: 'NEAREST', transform: { pattern: { kind: 'LINEAR', count: 3, dx: 10, dy: 0 }, mirror: 'XY' } }))
      .toBe('3 in a line (10, 0) Â· mirrored about X and Y Â· nearest first')
    expect(moveFeature(['H0', 'H1', 'H2'], 2, -1)).toEqual(['H0', 'H2', 'H1'])
    expect(moveFeature(['H0', 'H1'], 0, -1)).toEqual(['H0', 'H1'])
  })
})

describe('side setup and machine limits', () => {
  test('empty groups are left out', () => {
    expect(buildMore(EMPTY_MORE)).toEqual({ more: {} })
  })
  test('safe height and direction per side, machine limits and gun drill limits', () => {
    expect(buildMore({ ...EMPTY_MORE, safeA: '80', dirB: 'CONVENTIONAL', maxFeed: '8000', rapidRate: '24000', toolChangeSec: '4', gunMin: '2', gunMax: '20', gunRatio: '80' }))
      .toEqual({ more: { safeBy: { A: 80 }, directionBy: { B: 'CONVENTIONAL' }, machine: { maxFeed: 8000, rapidRate: 24000, toolChangeSec: 4 }, gunDrill: { minDia: 2, maxDia: 20, maxRatio: 80 } } })
  })
  test('refused in words', () => {
    expect(buildMore({ ...EMPTY_MORE, safeA: '2' })).toEqual({ error: 'Safe height of side A must be from 5 to 500 mm above Z0' })
    expect(buildMore({ ...EMPTY_MORE, maxFeed: '8000' })).toEqual({ error: 'Give all three machine limits (maximum feed, rapid rate, tool change time), or none' })
    expect(buildMore({ ...EMPTY_MORE, gunMin: '20', gunMax: '5', gunRatio: '50' })).toEqual({ error: 'The smallest gun drill must be smaller than the biggest' })
  })
})

describe('back boring and gun drilling operations', () => {
  const f = (o: Partial<typeof EMPTY_EXTRA>) => ({ ...EMPTY_EXTRA, ...o })
  test('back boring needs the bar, the hole already there and through holes', () => {
    expect(buildExtraOp('BACK_BORE', f({ toolDia: '3', preDia: '6.5' }), ['H1'], 4)).toEqual({ op: expect.objectContaining({ kind: 'BACK_BORE', features: ['H1'], toolDia: 3, preDia: 6.5, shift: undefined }) })
    expect(buildExtraOp('BACK_BORE', f({ toolDia: '3' }), ['H1'], 4)).toEqual({ error: 'Give the diameter of the hole already there' })
    expect(buildExtraOp('BACK_BORE', f({ preDia: '6.5' }), ['H1'], 4)).toEqual({ error: 'Give the boring bar diameter' })
    expect(buildExtraOp('BACK_BORE', f({ toolDia: '3', preDia: '6.5' }), [], 4)).toEqual({ error: 'Click the through holes to back bore' })
  })
  test('gun drilling takes holes and an optional peck', () => {
    expect(buildExtraOp('GUN_DRILL', f({ peck: '12' }), ['H0'], 5)).toEqual({ op: expect.objectContaining({ kind: 'GUN_DRILL', features: ['H0'], peck: 12 }) })
    expect(buildExtraOp('GUN_DRILL', f({}), ['P0'], 5)).toEqual({ error: 'Click the holes to gun drill on the model' })
  })
})
