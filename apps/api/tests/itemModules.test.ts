import { describe, expect, test } from 'bun:test'
import { collectReleaseBlockers, type ItemModule } from '@/modules/master/itemModules/collect'
import { MAX_DRAFT_JSON, workspaceDraftSchema } from '@/modules/cam/camDraft.validation'

const mod = (key: string, blockers: string[]): ItemModule => ({ key, label: key, releaseBlockers: async () => blockers })

describe('item modules: release blockers', () => {
  test('are gathered from every module, in module order', async () => {
    const got = await collectReleaseBlockers([mod('drawing', ['Approve drawing D-1 Rev A']), mod('quality', []), mod('routing', ['Add the routing steps', 'Approve the routing'])], 'item-1')
    expect(got).toEqual(['Approve drawing D-1 Rev A', 'Add the routing steps', 'Approve the routing'])
  })
  test('an item with every module in order has no blockers', async () => {
    expect(await collectReleaseBlockers([mod('drawing', []), mod('routing', [])], 'item-1')).toEqual([])
  })
  test('a module added later is asked too, with the item id', async () => {
    const asked: string[] = []
    const extra: ItemModule = { key: 'extra', label: 'Extra', releaseBlockers: async id => { asked.push(id); return ['Sign off the control plan'] } }
    expect(await collectReleaseBlockers([mod('drawing', []), extra], 'item-9')).toEqual(['Sign off the control plan'])
    expect(asked).toEqual(['item-9'])
  })
})

describe('workspace draft: request shape', () => {
  const ok = { mode: 'OPEN', revisionId: '3f1c2a4e-8b7d-4c1a-9e55-2f0a1b6c7d88', step: 'operations', state: { operations: [{ kind: 'HOLE', toolNo: 3 }], offset: 54, conventional: false }, notes: 'Side B still to do' }
  test('takes half-finished work', () => {
    const r = workspaceDraftSchema.safeParse(ok)
    expect(r.success).toBe(true)
  })
  test('an empty draft is allowed (operations default to none)', () => {
    const r = workspaceDraftSchema.safeParse({ state: {} })
    expect(r.success && r.data.state.operations).toEqual([])
    expect(r.success && r.data.mode).toBe('OPEN')
  })
  test('refuses an unknown mode and too many operations', () => {
    expect(workspaceDraftSchema.safeParse({ ...ok, mode: 'COPY' }).success).toBe(false)
    expect(workspaceDraftSchema.safeParse({ ...ok, state: { operations: Array.from({ length: 501 }, () => ({})) } }).success).toBe(false)
  })
  test('refuses a draft that is too large to keep', () => {
    const big = { ...ok, state: { operations: Array.from({ length: 400 }, () => ({ note: 'x'.repeat(1200) })) } }
    expect(JSON.stringify(big.state).length).toBeGreaterThan(MAX_DRAFT_JSON)
    expect(workspaceDraftSchema.safeParse(big).success).toBe(false)
  })
})
