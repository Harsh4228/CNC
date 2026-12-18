import { describe, expect, test } from 'bun:test'
import { MAKE_STEPS, SHORT_LABEL, NC_TABS, PANEL_OF, needsOperation, pickOp, pickStep, showsInline, withOp, withStep } from './itemWorkspace'

const steps = (m: Record<string, string>) => MAKE_STEPS.map(k => ({ key: k, status: m[k] ?? 'done' }))

describe('itemWorkspace', () => {
  test('every step has a panel and the machining steps work on an operation', () => {
    for (const s of MAKE_STEPS) expect(PANEL_OF[s]).toBeDefined()
    expect(MAKE_STEPS.filter(needsOperation)).toEqual(['setups', 'programs', 'simulation', 'proveout'])
    for (const s of MAKE_STEPS) expect(SHORT_LABEL[s].length).toBeLessThanOrEqual(10)
    expect(NC_TABS.proveout).toEqual(['sheets'])
  })
  test('pickStep: URL first, then the first step to do, then the model', () => {
    expect(pickStep('release', steps({}))).toBe('release')
    expect(pickStep('nonsense', steps({ routing: 'missing', programs: 'active' }))).toBe('routing')
    expect(pickStep(null, steps({}))).toBe('model')
  })
  test('pickOp: URL first, else first operation that still needs work', () => {
    const ops = [{ id: 'a', state: 'RELEASED' }, { id: 'b', state: 'DRAFT' }, { id: 'c', state: 'NONE' }]
    expect(pickOp('c', ops)?.id).toBe('c')
    expect(pickOp('zzz', ops)?.id).toBe('b')
    expect(pickOp(null, [{ id: 'a', state: 'RELEASED' }])?.id).toBe('a')
    expect(pickOp(null, [])).toBeNull()
  })
  test('URL building keeps other parameters and drops op for steps without one', () => {
    const base = new URLSearchParams('tab=make&op=x')
    expect(withStep(base, 'setups', 'y').toString()).toBe('tab=make&op=y&step=setups')
    expect(withStep(base, 'release').toString()).toBe('tab=make&step=release')
    expect(withOp(base, 'q').get('op')).toBe('q')
  })
  test('showsInline: on the make tab, for that step or before a step is chosen', () => {
    expect(showsInline('make', 'drawing', 'drawing')).toBe(true)
    expect(showsInline('routing', 'drawing', 'drawing')).toBe(false)
    expect(showsInline('make', null, 'drawing')).toBe(true)
    expect(showsInline('make', 'model', 'drawing')).toBe(false)
  })
})
