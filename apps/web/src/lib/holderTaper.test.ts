import { describe, expect, test } from 'bun:test'
import { taperParts, taperSpec } from './holderTaper'
import { toolKey, toolProfile } from './toolShape'

const dims = { cutDia: 10, cutLen: 25, shankDia: 10, shankLen: 40, holderDia: 50, holderLen: 60 }
describe('holder taper outline', () => {
  test('reads the taper names the fixture library saves', () => {
    expect(taperSpec('MAS 403 BT40')?.flangeDia).toBe(63)
    expect(taperSpec('BT50')?.taperLen).toBe(101.8)
    expect(taperSpec('CAT40')?.family).toBe('CAT')
    expect(taperSpec('ISO 7388-1 / DIN 69871 SK50')?.flangeDia).toBe(97.5)
    expect(taperSpec('HSK-A63')).toMatchObject({ family: 'HSK', flangeDia: 63, taperLen: 31.5 })
    expect(taperSpec('Morse 3')).toBeNull()
    expect(taperSpec(null)).toBeNull()
  })
  test('flange then taper, narrowing towards the spindle, with no gap', () => {
    const p = taperParts(taperSpec('BT40')!)
    expect(p[0].h1).toBeCloseTo(p[1].h0, 9)
    expect(p[1].r1).toBeLessThan(p[1].r0)
    expect(p[0].r0).toBeGreaterThan(p[1].r0)
  })
  test('the drawing adds the flange and taper above the checked holder, and the checked length stays', () => {
    const plain = toolProfile(dims)
    const bt = toolProfile({ ...dims, holderTaper: 'BT40' })
    expect(bt.length).toBe(plain.length + 2)
    expect(bt.slice(0, plain.length)).toEqual(plain)
    expect(bt[plain.length].h0).toBe(125)
    expect(toolKey({ ...dims, holderTaper: 'BT40' })).not.toBe(toolKey(dims))
    expect(toolKey({ ...dims, holderTaper: 'nonsense' })).toBe(toolKey(dims))
  })
})
