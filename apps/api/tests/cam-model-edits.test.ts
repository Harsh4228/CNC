import { describe, expect, test } from 'bun:test'
import { saveEditsSchema } from '@/modules/cam/camModelEdits.validation'
import { applyEdits, clearance, editsView, marksOf, NO_EDITS, rectLoop, resolveFixtures, resolveStock, stockBoxForSide, stockHolds, type ModelEdits } from '@/modules/cam/modelEdits'
import type { PartFeatures } from '@/modules/cam/features'

/** A 100 × 60 block, 20 thick: X -50..50, Y -30..30, Z 0..20 along the axis */
const block = (over: Partial<PartFeatures> = {}): PartFeatures => ({
  turned: false, length: 20, zMin: 0, zMax: 20, maxDia: 0, outer: [], inner: [], holes: [], pockets: [],
  extent: { x: [-50, 50], y: [-30, 30] }, frame: { o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, warnings: [], ...over,
})
const parse = (v: unknown) => saveEditsSchema.safeParse(v)
const edits = (over: Partial<ModelEdits>): ModelEdits => ({ ...NO_EDITS, ...over })

describe('model edits: what the server accepts', () => {
  test('an empty document is fine', () => { expect(parse({ stock: null, features: [], fixtures: [] }).success).toBe(true) })

  test('a stock needs the sizes of its shape', () => {
    expect(parse({ stock: { shape: 'BOX', sizeX: 100 }, features: [], fixtures: [] }).success).toBe(false)
    expect(parse({ stock: { shape: 'TUBE', dia: 50, bore: 60 }, features: [], fixtures: [] }).success).toBe(false)
    expect(parse({ stock: { shape: 'OUTLINE', outline: [[0, 0], [1, 1]] }, features: [], fixtures: [] }).success).toBe(false)
    expect(parse({ stock: { shape: 'CYLINDER', dia: 60 }, features: [], fixtures: [] }).success).toBe(true)
  })

  test('features: round pockets need a diameter, rectangles a width and length, corners that fit', () => {
    const f = (extra: object) => parse({ stock: null, fixtures: [], features: [{ id: 'a', type: 'POCKET', side: 'A', shape: 'RECT', x: 0, y: 0, depth: 5, ...extra }] })
    expect(f({ width: 20 }).success).toBe(false)
    expect(f({ width: 20, length: 10, cornerR: 6 }).success).toBe(false)
    expect(f({ width: 20, length: 10, cornerR: 4 }).success).toBe(true)
    expect(f({ shape: 'ROUND' }).success).toBe(false)
  })

  test('numbers are bounded and ids are unique', () => {
    const hole = { id: 'h1', type: 'HOLE', side: 'A', x: 0, y: 0, dia: 8, depth: null }
    expect(parse({ stock: null, fixtures: [], features: [{ ...hole, dia: 0 }] }).success).toBe(false)
    expect(parse({ stock: null, fixtures: [], features: [{ ...hole, x: 1e9 }] }).success).toBe(false)
    expect(parse({ stock: null, fixtures: [], features: [hole, hole] }).success).toBe(false)
    expect(parse({ stock: null, fixtures: [], features: [{ ...hole, id: 'bad id!' }] }).success).toBe(false)
    expect(parse({ stock: null, fixtures: [], features: [hole] }).success).toBe(true)
  })

  test('a fixture needs the sizes of its shape', () => {
    const fx = { id: 'v', name: 'Vice', kind: 'VICE', shape: 'BOX', x: 0, y: 0, zTop: 5, height: 40 }
    expect(parse({ stock: null, features: [], fixtures: [fx] }).success).toBe(false)
    expect(parse({ stock: null, features: [], fixtures: [{ ...fx, sizeX: 120, sizeY: 80 }] }).success).toBe(true)
    expect(parse({ stock: null, features: [], fixtures: [{ ...fx, shape: 'CYLINDER' }] }).success).toBe(false)
  })
})

describe('model edits: added features reach the same lists as the model\'s own', () => {
  test('a typed hole and pocket follow the model\'s own in part.holes and part.pockets', () => {
    const part = block({ holes: [{ dia: 6, x: 0, y: 0, top: 0, bottom: -20, through: true, flat: false, side: 'A', angle: null, note: null }] })
    const r = applyEdits(part, edits({ features: [
      { id: 'h', type: 'HOLE', side: 'A', x: 10, y: 5, dia: 8, depth: 12 },
      { id: 'p', type: 'POCKET', side: 'B', shape: 'RECT', x: -20, y: -10, width: 20, length: 10, cornerR: 0, depth: 4 },
    ] }))
    expect(r.part.holes).toHaveLength(2)
    expect(r.part.holes[1]).toMatchObject({ dia: 8, x: 10, y: 5, top: 0, bottom: -12, through: false, side: 'A' })
    expect(r.part.pockets).toHaveLength(1)
    expect(r.part.pockets[0]).toMatchObject({ side: 'B', top: 0, floor: -4, through: false })
    expect(r.added).toEqual([{ id: 'h', to: 'H1' }, { id: 'p', to: 'P0' }])
    // The original part is not changed
    expect(part.holes).toHaveLength(1)
    expect(part.pockets).toHaveLength(0)
  })

  test('no depth means through; a hole outside the outline is told, and side B has Y turned over', () => {
    const r = applyEdits(block(), edits({ features: [
      { id: 'a', type: 'HOLE', side: 'A', x: 0, y: 0, dia: 5, depth: null },
      { id: 'b', type: 'HOLE', side: 'B', x: 0, y: 25, dia: 5, depth: 3 },
      { id: 'c', type: 'HOLE', side: 'A', x: 80, y: 0, dia: 5, depth: 3 },
    ] }))
    expect(r.part.holes[0]).toMatchObject({ through: true, bottom: -20 })
    expect(r.notes).toHaveLength(1)
    expect(r.notes[0]).toContain('X80')
  })

  test('a pocket deeper than the part is cut through, with a note', () => {
    const r = applyEdits(block(), edits({ features: [{ id: 'p', type: 'POCKET', side: 'A', shape: 'ROUND', x: 0, y: 0, dia: 10, cornerR: 0, depth: 50 }] }))
    expect(r.part.pockets[0]).toMatchObject({ floor: -20, through: true })
    expect(r.notes[0]).toContain('through')
  })

  test('bosses and edge marks are kept as marks, not cut', () => {
    const e = edits({ features: [
      { id: 'b', type: 'BOSS', side: 'A', shape: 'ROUND', x: 0, y: 0, dia: 10, cornerR: 0, height: 5 },
      { id: 'c', type: 'CHAMFER', side: 'A', where: 'top edge', size: 1 },
      { id: 'f', type: 'FILLET', side: 'B', where: 'inner corner', radius: 2 },
    ] })
    expect(applyEdits(block(), e).part.holes).toHaveLength(0)
    expect(marksOf(e).map(m => m.type)).toEqual(['BOSS', 'CHAMFER', 'FILLET'])
  })

  test('a rectangle with corner radius is a closed counter-clockwise outline', () => {
    for (const r of [0, 3]) {
      const loop = rectLoop(0, 0, 20, 10, r)
      loop.forEach((s, i) => expect(s.to).toEqual(loop[(i + 1) % loop.length].from))
    }
    expect(rectLoop(0, 0, 20, 10)).toHaveLength(4)
    expect(rectLoop(0, 0, 20, 10, 3)).toHaveLength(8)
  })
})

describe('model edits: the stock', () => {
  test('block, bar, tube and model-plus-margin resolve to boxes in the machining frame', () => {
    const part = block()
    expect(resolveStock(null, part)).toBeNull()
    const box = resolveStock({ shape: 'BOX', sizeX: 110, sizeY: 70, centerX: 0, centerY: 0, topExtra: 2, margin: 2 }, part)!
    expect(box).toMatchObject({ shape: 'BOX', x: [-55, 55], y: [-35, 35], z: [0, 22] })
    const bar = resolveStock({ shape: 'CYLINDER', dia: 120, height: 30, centerX: 0, centerY: 0, topExtra: 5, margin: 2 }, part)!
    expect(bar).toMatchObject({ shape: 'CYLINDER', x: [-60, 60], z: [-5, 25] })
    expect(resolveStock({ shape: 'TUBE', dia: 120, bore: 40, centerX: 0, centerY: 0, topExtra: 0, margin: 2 }, part)!.bore).toBe(40)
    const model = resolveStock({ shape: 'FROM_MODEL', centerX: 0, centerY: 0, topExtra: 0, margin: 3 }, part)!
    expect(model).toMatchObject({ x: [-53, 53], y: [-33, 33], z: [-3, 23] })
  })

  test('an outline is moved by the centre and its box is read', () => {
    const s = resolveStock({ shape: 'OUTLINE', outline: [[0, 0], [100, 0], [100, 50], [0, 50]], centerX: -50, centerY: -25, topExtra: 0, margin: 2 }, block())!
    expect(s).toMatchObject({ shape: 'POLYGON', x: [-50, 50], y: [-25, 25] })
    expect(stockHolds(s, 0, 0)).toBe(true)
    expect(stockHolds(s, 60, 0)).toBe(false)
  })

  test('roughing reads the box as seen from the side being cut (side B turns Y over)', () => {
    const s = resolveStock({ shape: 'BOX', sizeX: 100, sizeY: 40, centerX: 0, centerY: 10, topExtra: 0, margin: 2 }, block())!
    expect(stockBoxForSide(s, 'A')).toEqual([-50, -10, 50, 30])
    expect(stockBoxForSide(s, 'B')).toEqual([-50, -30, 50, 10])
  })

  test('a round or tube stock holds only what is inside its wall', () => {
    const s = resolveStock({ shape: 'TUBE', dia: 100, bore: 40, centerX: 0, centerY: 0, topExtra: 0, margin: 2 }, block())!
    expect(stockHolds(s, 40, 0)).toBe(true)
    expect(stockHolds(s, 10, 0)).toBe(false)
    expect(stockHolds(s, 60, 0)).toBe(false)
  })
})

describe('model edits: fixtures and the clearance check', () => {
  const vice = { id: 'v', name: 'Vice', kind: 'VICE' as const, shape: 'BOX' as const, x: 0, y: 0, zTop: 5, sizeX: 160, sizeY: 100, height: 40 }

  test('fixtures become boxes in the machining frame', () => {
    const [f] = resolveFixtures([vice, { ...vice, id: 'c', name: 'Chuck', shape: 'CYLINDER', dia: 100, sizeX: undefined, sizeY: undefined }])
    expect(f).toMatchObject({ x: [-80, 80], y: [-50, 50], z: [-35, 5] })
    expect(resolveFixtures([{ ...vice, shape: 'CYLINDER', dia: 100 }])[0]).toMatchObject({ x: [-50, 50], dia: 100 })
  })

  test('a stock that does not cover the part, and a fixture in the part\'s space, are told', () => {
    const part = block()
    const stock = resolveStock({ shape: 'BOX', sizeX: 80, sizeY: 70, centerX: 0, centerY: 0, topExtra: 0, margin: 2 }, part)!
    const found = clearance(part, stock, resolveFixtures([vice]))
    expect(found.some(f => f.level === 'warn' && f.text.includes('does not cover'))).toBe(true)
    expect(found.some(f => f.level === 'warn' && f.text.includes('Vice occupies space of the finished part'))).toBe(true)
  })

  test('a vice below the part that grips a bigger stock is only a note', () => {
    const part = block()
    const stock = resolveStock({ shape: 'BOX', sizeX: 110, sizeY: 70, centerX: 0, centerY: 0, topExtra: 2, margin: 2, height: 30 }, part)!
    const found = clearance(part, stock, resolveFixtures([{ ...vice, zTop: -1 }]))
    expect(found.filter(f => f.level === 'warn')).toHaveLength(0)
    expect(found.some(f => f.level === 'note' && f.text.includes('holds the stock'))).toBe(true)
  })

  test('editsView puts it together for the 3D view and the simulator', () => {
    const e = edits({ stock: { shape: 'BOX', sizeX: 110, sizeY: 70, centerX: 0, centerY: 0, topExtra: 2, margin: 2 }, fixtures: [vice] })
    const v = editsView(block(), e, [], [])
    expect(v.stock?.text).toContain('Block 110 × 70')
    expect(v.fixtures).toHaveLength(1)
  })
})
