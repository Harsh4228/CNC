import { describe, expect, test } from 'bun:test'
import type { CamFrame, CamManualOperation, CamModelEdits } from './api'
import {
  buildFeature, buildFixture, buildStock, EMPTY_FEATURE, EMPTY_FIXTURE, featureSummary, fixtureDefaults, formOfFeature, formOfFixture, formOfStock,
  parseOutline, placeFromPoint, stockDefaults, upsert,
} from './camModelEdit'
import { applyOperationEdit, editableNumbers, formOfOperation } from './camOperationEdit'

const part: CamModelEdits['part'] = { turned: false, length: 20, zMin: 0, zMax: 20, maxDia: 0, extent: { x: [-50, 50], y: [-30, 30] }, modelHoles: 2, modelPockets: 1 }
const frame: CamFrame = { turned: false, o: [10, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: 0, zMax: 20 }

describe('a click on the model becomes a position', () => {
  test('the end it is nearer to, X and Y from the axis, Y turned over on side B', () => {
    expect(placeFromPoint(frame, [25, 4, 20])).toEqual({ side: 'A', x: 15, y: 4, z: 20 })
    expect(placeFromPoint(frame, [25, 4, 1])).toEqual({ side: 'B', x: 15, y: -4, z: 1 })
  })
})

describe('stock form', () => {
  test('a block needs both sizes; a tube a bore smaller than the diameter', () => {
    const d = stockDefaults(part, 'BOX')
    expect(buildStock({ ...d, sizeX: '' })).toEqual({ error: 'Give the stock width (X).' })
    const ok = buildStock({ ...d, sizeX: '110', sizeY: '70' })
    expect(ok).toMatchObject({ value: { shape: 'BOX', sizeX: 110, sizeY: 70, height: null } })
    expect(buildStock({ ...d, shape: 'TUBE', dia: '50', bore: '60' })).toEqual({ error: 'The bore must be smaller than the diameter.' })
    expect(buildStock({ ...d, shape: 'CYLINDER', dia: 'abc' })).toEqual({ error: 'The stock diameter must be a number.' })
  })

  test('typed text comes back the same when edited', () => {
    const built = buildStock({ ...stockDefaults(part, 'BOX'), sizeX: '110,5', sizeY: '70', height: '30' })
    if ('error' in built) throw new Error(built.error)
    expect(built.value.sizeX).toBe(110.5)
    expect(formOfStock(built.value)).toMatchObject({ sizeX: '110.5', height: '30' })
  })

  test('outline corners are read one per line', () => {
    expect(parseOutline('0 0\n10, 0\n10 5')).toEqual({ value: [[0, 0], [10, 0], [10, 5]] })
    expect(parseOutline('0 0\n10 0')).toEqual({ error: 'Give at least 3 corners, one per line.' })
    expect(parseOutline('0 0\n10\n5 5')).toEqual({ error: 'Corner 2 must be two numbers, X and Y, such as 10 25.' })
  })
})

describe('feature form', () => {
  const hole = { ...EMPTY_FEATURE, type: 'HOLE' as const, x: '10', y: '-5', dia: '8' }

  test('blank depth is a through hole; the entry round-trips through the form', () => {
    const built = buildFeature(hole, 'h1')
    expect(built).toMatchObject({ value: { id: 'h1', type: 'HOLE', side: 'A', x: 10, y: -5, dia: 8, depth: null } })
    if ('error' in built) throw new Error(built.error)
    expect(formOfFeature(built.value)).toMatchObject({ type: 'HOLE', dia: '8', depth: '' })
    expect(featureSummary(built.value)).toBe('Hole Ø8 at X10 Y-5 · through · side A')
  })

  test('plain-words errors', () => {
    expect(buildFeature({ ...hole, dia: '' }, 'x')).toEqual({ error: 'Give the hole diameter.' })
    expect(buildFeature({ ...hole, depth: '-3' }, 'x')).toEqual({ error: 'The depth must be between 0.1 and 2000.' })
    expect(buildFeature({ ...hole, type: 'POCKET', shape: 'RECT', width: '20', length: '10', cornerR: '6', depth: '5' }, 'x')).toEqual({ error: 'The corner radius cannot be more than half the width.' })
    expect(buildFeature({ ...hole, type: 'CHAMFER', where: ' ', size: '1' }, 'x')).toEqual({ error: 'Say where it is, for example "top edge of the flange".' })
  })

  test('a round pocket and a boss', () => {
    expect(buildFeature({ ...hole, type: 'POCKET', shape: 'ROUND', dia: '30', depth: '6' }, 'p')).toMatchObject({ value: { type: 'POCKET', shape: 'ROUND', dia: 30, depth: 6 } })
    expect(buildFeature({ ...hole, type: 'BOSS', shape: 'RECT', width: '20', length: '10', height: '4' }, 'b')).toMatchObject({ value: { type: 'BOSS', width: 20, length: 10, height: 4 } })
    expect(buildFeature({ ...hole, type: 'BOSS', shape: 'RECT', width: '20', length: '10', height: '' }, 'b')).toEqual({ error: 'Give the boss height.' })
  })

  test('upsert replaces by id and keeps the order', () => {
    const list = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]
    expect(upsert(list, { id: 'a', n: 9 })).toEqual([{ id: 'a', n: 9 }, { id: 'b', n: 2 }])
    expect(upsert(list, { id: 'c', n: 3 })).toHaveLength(3)
  })
})

describe('fixture form', () => {
  test('starting values sit under the part and are valid as they are', () => {
    for (const kind of ['VICE', 'CHUCK', 'JAWS', 'CLAMP', 'BLOCK', 'PLATE'] as const) {
      const built = buildFixture(fixtureDefaults(kind, { ...part, maxDia: 80 }), 'f')
      expect('error' in built).toBe(false)
    }
    expect(fixtureDefaults('VICE', part)).toMatchObject({ shape: 'BOX', zTop: '10' })
  })

  test('errors in words, and the entry round-trips', () => {
    expect(buildFixture({ ...EMPTY_FIXTURE, name: '' }, 'f')).toEqual({ error: 'Give the fixture a name.' })
    expect(buildFixture({ ...EMPTY_FIXTURE, name: 'Vice', height: '40' }, 'f')).toEqual({ error: 'Give the width (X).' })
    const built = buildFixture({ ...EMPTY_FIXTURE, name: 'Vice', sizeX: '160', sizeY: '100', height: '40', zTop: '5' }, 'f')
    if ('error' in built) throw new Error(built.error)
    expect(formOfFixture(built.value)).toMatchObject({ name: 'Vice', sizeX: '160', zTop: '5' })
  })
})

describe('changing an operation in the list', () => {
  const drill: CamManualOperation = { kind: 'DRILL', features: ['H0', 'H1'], toolNo: 3, rpm: 900, feed: 120, peck: 4 }

  test('only the numbers of its kind are offered', () => {
    expect(editableNumbers(drill)).toEqual(['toolNo', 'rpm', 'feed', 'peck'])
    expect(editableNumbers({ ...drill, kind: 'THREAD_MILL' })).toEqual(['toolNo', 'toolDia', 'rpm', 'feed'])
  })

  test('changed values, features and kept values', () => {
    const f = { ...formOfOperation({ ...drill, transform: { pattern: 'NONE' } as never }), toolNo: '5', rpm: '', features: ['H1'] }
    const r = applyOperationEdit({ ...drill, transform: { pattern: 'NONE' } as never }, f, 8)
    expect('error' in r).toBe(false)
    if ('op' in r) {
      expect(r.op).toMatchObject({ kind: 'DRILL', toolNo: 5, feed: 120, peck: 4, features: ['H1'] })
      expect(r.op.rpm).toBeUndefined()
      expect(r.op.transform).toBeDefined()
    }
  })

  test('refuses what cannot be made', () => {
    expect(applyOperationEdit(drill, { ...formOfOperation(drill), toolNo: '' }, 8)).toEqual({ error: 'Give the tool number.' })
    expect(applyOperationEdit(drill, { ...formOfOperation(drill), toolNo: '120' }, 8)).toEqual({ error: 'The tool number must be a whole number from 1 to 99.' })
    expect(applyOperationEdit(drill, { ...formOfOperation(drill), features: [] }, 8)).toEqual({ error: 'Nothing is chosen: add a hole or pocket.' })
    const mill: CamManualOperation = { kind: 'MILL', features: ['P0'], toolNo: 2, toolDia: 10 }
    expect(applyOperationEdit(mill, { ...formOfOperation(mill), toolDia: '' }, null)).toEqual({ error: 'Give the cutter diameter.' })
    expect(applyOperationEdit(drill, { ...formOfOperation(drill), rpm: 'fast' }, 8)).toEqual({ error: 'Speed must be a number, 0 or more.' })
  })
})
