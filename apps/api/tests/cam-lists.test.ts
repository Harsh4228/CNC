import { describe, expect, test } from 'bun:test'
import { createListSchema, copySchema } from '@/modules/cam/camLists.validation'
import { mapLatheList, mapVmcList, type FeatureDesc } from '@/modules/cam/listMapping'

const hole = (id: string, dia: number, x: number, y: number, side: 'A' | 'B' = 'A'): FeatureDesc => ({ id, kind: 'HOLE', side, dia, size: null, at: [x, y], depth: 10 })
const pocket = (id: string, w: number, h: number, x = 0, y = 0): FeatureDesc => ({ id, kind: 'POCKET', side: 'A', dia: null, size: [Math.min(w, h), Math.max(w, h)], at: [x, y], depth: 6 })
const op = (kind: string, features: string[]) => ({ kind, features, toolNo: 1 })

const source = [hole('H0', 8, 10, 10), hole('H1', 8, 30, 10), hole('H2', 12, 20, 20), pocket('P0', 40, 20)]

describe('mapping an operation list to a similar part', () => {
  test('maps holes by diameter and position, even when the ids changed', () => {
    const target = [hole('H0', 12, 20.1, 20), hole('H1', 8, 30.2, 10.1), hole('H2', 8, 10, 10), pocket('P0', 40.2, 20)]
    const { payload, report } = mapVmcList({ operations: [op('DRILL', ['H0', 'H1']), op('DRILL', ['H2']), op('MILL', ['P0'])] }, source, target)
    expect(payload.operations.map(o => o.features)).toEqual([['H2', 'H1'], ['H0'], ['P0']])
    expect(report.unmapped).toEqual([])
    expect(report.uncovered).toEqual([])
  })

  test('reports what cannot be mapped instead of guessing', () => {
    // The 12 mm hole is now 14 mm and the pocket is much smaller
    const target = [hole('H0', 8, 10, 10), hole('H1', 8, 30, 10), hole('H2', 14, 20, 20), pocket('P0', 20, 10)]
    const { payload, report } = mapVmcList({ operations: [op('DRILL', ['H0', 'H1']), op('REAM', ['H2']), op('MILL', ['P0'])] }, source, target)
    expect(payload.operations).toHaveLength(1)
    expect(report.unmapped.map(u => u.feature)).toEqual(['H2', 'P0'])
    expect(report.unmapped[0].reason).toContain('diameter 14 instead of 12')
    expect(report.unmapped[1].reason).toContain('size')
    expect(report.notes.length).toBe(2)
  })

  test('a hole too far away is not taken, and a target hole is used only once', () => {
    const target = [hole('H0', 8, 10.2, 10), hole('H1', 8, 60, 60)]
    const { report, payload } = mapVmcList({ operations: [op('DRILL', ['H0', 'H1'])] }, [hole('H0', 8, 10, 10), hole('H1', 8, 12, 10)], target)
    expect(payload.operations[0].features).toEqual(['H0'])
    expect(report.unmapped).toHaveLength(1)
    expect(report.unmapped[0].reason).toContain('away')
  })

  test('a feature missing from the saved snapshot is reported', () => {
    const { report } = mapVmcList({ operations: [op('DRILL', ['H9'])] }, source, source)
    expect(report.unmapped[0].reason).toContain('no record')
  })

  test('a work zero on a hole follows the hole, or falls back to the axis with a note', () => {
    const ok = mapVmcList({ operations: [op('DRILL', ['H0'])], zero: { A: { xy: { from: 'HOLE', hole: 'H0' } } } }, source, [hole('H5', 8, 10, 10)])
    expect(ok.payload.zero?.A?.xy?.hole).toBe('H5')
    const lost = mapVmcList({ operations: [op('DRILL', ['H0'])], zero: { A: { xy: { from: 'HOLE', hole: 'H2' } } } }, source, [hole('H5', 8, 10, 10)])
    expect(lost.payload.zero?.A).toBeUndefined()
    expect(lost.report.notes.join(' ')).toContain('set it again')
  })

  test('a facing without features is kept', () => {
    const { payload } = mapVmcList({ operations: [{ kind: 'FACE', features: [], toolNo: 1 }] }, source, [])
    expect(payload.operations).toHaveLength(1)
  })

  test('a lathe list is copied as it is with a warning', () => {
    const r = mapLatheList({ plan: {} })
    expect(r.payload).toEqual({ plan: {} })
    expect(r.report.notes[0]).toContain('check')
  })
})

describe('saved list input', () => {
  test('a template needs a family', () => {
    const r = createListSchema.safeParse({ kind: 'LATHE', revId: '11111111-1111-4111-8111-111111111111', name: 'x', isTemplate: true, payload: {} })
    expect(r.success).toBe(false)
  })
  test('the payload is checked by the manual schema', () => {
    const bad = createListSchema.safeParse({ kind: 'VMC', revId: '11111111-1111-4111-8111-111111111111', name: 'x', payload: { operations: [] } })
    expect(bad.success).toBe(false)
  })
  test('copy needs a target model', () => {
    expect(copySchema.safeParse({}).success).toBe(false)
    expect(copySchema.safeParse({ targetRevId: '11111111-1111-4111-8111-111111111111' }).success).toBe(true)
  })
})
