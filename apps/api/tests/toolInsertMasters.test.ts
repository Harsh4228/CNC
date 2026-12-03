// Run: bun test tests/toolInsertMasters.test.ts   (from apps/api)
// Tools and Cutting Inserts: only the code (and for tools the cost) is mandatory; tools have no cutting edges.
import { test, expect, describe } from 'bun:test'
import { createToolSchema, updateToolSchema, createInsertSchema, updateInsertSchema, adjustInsertStockSchema } from '../src/modules/master/master.validation'

const tool = { code: 'ACPL-1', name: 'Turning tool', make: 'Sandvik', specification: 'TNMG 25x25', toolType: 'Holder', costPerUnit: '1200', totalLife: '500' }
const insert = { code: 'TNMG-160408', name: 'tnmg-16', make: 'Iscar', grade: 'IC907', notes: '0.4 nose radius', cuttingEdges: '6', pricePerInsert: '3.5', cornerRadiusMm: '0.4' }

describe('tool master', () => {
  test('a complete tool passes; numbers go to the DB as strings', () => {
    const d = createToolSchema.parse(tool)
    expect(d.costPerUnit).toBe('1200')
    expect(d.totalLife).toBe('500')
    expect(d.lifeUnit).toBe('PIECES')
  })

  // Only the code and the cost are needed; the rest can be filled in later
  for (const field of ['code', 'costPerUnit'] as const) {
    test(`${field} is mandatory`, () => {
      expect(createToolSchema.safeParse({ ...tool, [field]: '' }).success).toBe(false)
      const { [field]: _gone, ...rest } = tool
      expect(createToolSchema.safeParse(rest).success).toBe(false)
    })
  }

  test('code and cost alone make a tool; blanks are stored as empty', () => {
    const d = createToolSchema.parse({ code: 'T-1', costPerUnit: '250' })
    expect(d.costPerUnit).toBe('250')
    expect(d.name ?? null).toBeNull()
    expect(d.totalLife ?? null).toBeNull()
    expect(createToolSchema.parse({ code: 'T-1', costPerUnit: '250', make: '', totalLife: '' }).make).toBeNull()
  })

  test('cost and life must be more than 0', () => {
    expect(createToolSchema.safeParse({ ...tool, costPerUnit: '0' }).success).toBe(false)
    expect(createToolSchema.safeParse({ ...tool, totalLife: '-5' }).success).toBe(false)
    expect(createToolSchema.safeParse({ ...tool, totalLife: 'abc' }).success).toBe(false)
  })

  test('tools have no cutting edges: the field is dropped, not stored', () => {
    expect(createToolSchema.parse({ ...tool, cuttingEdges: 4 })).not.toHaveProperty('cuttingEdges')
  })

  test('an update may send only what changed, but cannot blank the code or the cost', () => {
    expect(updateToolSchema.safeParse({ isActive: false }).success).toBe(true)
    expect(updateToolSchema.safeParse({ make: '' }).success).toBe(true)
    expect(updateToolSchema.safeParse({ code: '' }).success).toBe(false)
    expect(updateToolSchema.safeParse({ costPerUnit: '' }).success).toBe(false)
  })
})

describe('cutting insert master', () => {
  test('a complete insert passes', () => {
    const d = createInsertSchema.parse(insert)
    expect(d.cuttingEdges).toBe(6)
    expect(d.pricePerInsert).toBe('3.5')
  })

  // Only the name is needed: the code is made from it when blank; old stock often has no price, grade or radius
  test('name is mandatory', () => {
    expect(createInsertSchema.safeParse({ ...insert, name: '' }).success).toBe(false)
    const { name: _gone, ...rest } = insert
    expect(createInsertSchema.safeParse(rest).success).toBe(false)
  })

  test('name alone makes an insert; a blank code is made from name, size, material and company', () => {
    const d = createInsertSchema.parse({ name: 'TNMG', size: '160404', material: 'MS', make: 'DESKAR' })
    expect(d.code).toBe('TNMG-160404-MS-DESKAR')
    expect(d.pricePerInsert).toBeUndefined()
    expect(createInsertSchema.parse({ name: 'X1', code: 'X1', grade: '', cornerRadiusMm: '' }).grade).toBeNull()
    expect(createInsertSchema.parse({ name: 'APMT', size: '1604', fitsToolIds: [] }).fitsToolIds).toEqual([])
  })

  test('edges are a whole number from 1 to 16', () => {
    for (const bad of ['0', '17', '2.5']) expect(createInsertSchema.safeParse({ ...insert, cuttingEdges: bad }).success).toBe(false)
  })

  test('only known fields are stored (stock moves through its own endpoint)', () => {
    const d = createInsertSchema.parse({ ...insert, currentStock: 999, id: 'x', createdAt: 'x' })
    expect(d).not.toHaveProperty('currentStock')
    expect(d).not.toHaveProperty('id')
    expect(d).not.toHaveProperty('createdAt')
  })

  test('an update may send only what changed', () => {
    expect(updateInsertSchema.safeParse({ isActive: false }).success).toBe(true)
    expect(updateInsertSchema.safeParse({ grade: '' }).success).toBe(true)
    expect(updateInsertSchema.safeParse({ name: '' }).success).toBe(false)
    expect(updateInsertSchema.parse({ code: '' })).not.toHaveProperty('code')
  })

  test('a stock change needs a non-zero whole number and a reason', () => {
    expect(adjustInsertStockSchema.safeParse({ delta: 5, reason: 'Receipt' }).success).toBe(true)
    expect(adjustInsertStockSchema.safeParse({ delta: 0, reason: 'Receipt' }).success).toBe(false)
    expect(adjustInsertStockSchema.safeParse({ delta: 5, reason: ' ' }).success).toBe(false)
  })
})
