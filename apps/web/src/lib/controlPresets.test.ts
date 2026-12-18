import { describe, expect, test } from 'bun:test'
import type { CamBuilderExample } from './api'
import { presetPatch } from './controlPresets'

const ex = (codes: CamBuilderExample['codes']): CamBuilderExample => ({ id: 'x', builder: 'X', scope: 's', source: 'haas-lathe-m', confidence: 'high', codes, other: [] })

describe('control presets', () => {
  test('Haas live tool and catcher codes land in the right boxes', () => {
    const p = presetPatch(ex({ liveOn: 'M133', liveOff: 'M135', catcherOut: 'M36', catcherIn: 'M37' }))
    expect(p.live).toEqual({ spindleOn: 'M133', spindleOff: 'M135' })
    expect(p.partOff).toEqual({ catcherOut: 'M36', catcherIn: 'M37' })
    expect(p.filled.length).toBe(4)
  })
  test('a code the list did not give is not invented', () => {
    const p = presetPatch(ex({ cClamp: 'M147' }))
    expect(p.live).toEqual({ cClamp: 'M147' })
    expect(p.partOff).toEqual({})
    expect('driveOn' in p.live).toBe(false)
  })
})
