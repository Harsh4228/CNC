import { describe, expect, test } from 'bun:test'
import type { CamManualOperation } from './api'
import { fewestToolChanges, navigate, toolChanges } from './camNavigator'

const op = (kind: CamManualOperation['kind'], toolNo: number, features: string[], extra: Partial<CamManualOperation> = {}): CamManualOperation => ({ kind, toolNo, features, ...extra })
const LIST = [op('FACE', 1, [], { side: 'A', toolDia: 63 }), op('SPOT', 2, ['H0', 'H1']), op('DRILL', 3, ['H0']), op('DRILL', 4, ['H1']), op('TAP', 5, ['H0']), op('MILL', 6, ['P0'], { toolDia: 10 }), op('CHAMFER', 7, ['P0', 'H1'])]
const name = (id: string) => `Feature ${id}`

describe('operation navigator', () => {
  test('program order is the list as it is', () => {
    const g = navigate(LIST, 'order', name)
    expect(g).toHaveLength(1)
    expect(g[0].items.map(i => i.index)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
  test('by tool: one group per tool, smallest number first, each keeps its place in the list', () => {
    const list = [op('DRILL', 3, ['H0']), op('MILL', 1, ['P0'], { toolDia: 8 }), op('TAP', 3, ['H1'])]
    const g = navigate(list, 'tool', name)
    expect(g.map(x => x.title)).toEqual(['T1', 'T3'])
    expect(g[1].items.map(i => i.index)).toEqual([0, 2])
  })
  test('by feature: holes then pockets in number order, an operation under each feature it cuts, no feature under whole part', () => {
    const g = navigate(LIST, 'feature', name)
    expect(g.map(x => x.key)).toEqual(['H0', 'H1', 'P0', 'whole'])
    expect(g.find(x => x.key === 'H1')?.items.map(i => i.index)).toEqual([1, 3, 6])
    expect(g.find(x => x.key === 'whole')?.items.map(i => i.index)).toEqual([0])
    expect(g[0].title).toBe('Feature H0')
  })
  test('tool changes: a change each time the tool differs, the first load counts, switched-off operations are skipped', () => {
    expect(toolChanges(LIST)).toBe(7)
    const same = [op('DRILL', 2, ['H0']), op('DRILL', 2, ['H1']), op('TAP', 3, ['H0']), op('DRILL', 2, ['H2'])]
    expect(toolChanges(same)).toBe(3)
    expect(fewestToolChanges(same)).toBe(2)
    // switching the tap off joins the two drilling runs
    expect(toolChanges([same[0], same[1], { ...same[2], suppressed: true }, same[3]])).toBe(1)
    expect(toolChanges([])).toBe(0)
  })
})
