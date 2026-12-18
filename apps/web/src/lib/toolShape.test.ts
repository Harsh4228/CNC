import { describe, expect, test } from 'bun:test'
import { sizesFromLibrary, toolKey, toolProfile, toolReach } from './toolShape'
import type { CamHolder, CamLibraryTool } from '@/lib/api/camTools'

const dims = { cutDia: 10, cutLen: 25, shankDia: 10, shankLen: 40, holderDia: 50, holderLen: 60 }
describe('tool profile', () => {
  test('cutter, shank, cone and cylinder stack with no gaps from the tip', () => {
    const p = toolProfile(dims)
    expect(p.map(x => x.part)).toEqual(['cut', 'shank', 'holder', 'holder'])
    for (let i = 1; i < p.length; i++) expect(p[i].h0).toBeCloseTo(p[i - 1].h1, 9)
    expect(p[0].h0).toBe(0)
    expect(p[p.length - 1].h1).toBe(toolReach(dims))
  })
  test('the cone never goes outside the checked holder diameter', () => {
    for (const x of toolProfile(dims)) expect(Math.max(x.r0, x.r1)).toBeLessThanOrEqual(dims.holderDia / 2)
  })
  test('a lathe insert has no body to draw', () => { expect(toolProfile({ ...dims, nose: true })).toEqual([]) })
  test('no holder length draws no holder', () => { expect(toolProfile({ ...dims, holderLen: 0 }).map(x => x.part)).toEqual(['cut', 'shank']) })
  test('the key changes only with the sizes', () => {
    expect(toolKey(dims)).toBe(toolKey({ ...dims }))
    expect(toolKey(dims)).not.toBe(toolKey({ ...dims, holderLen: 61 }))
  })
})
describe('sizes from the library', () => {
  const fb = { cutDia: 10, cutLen: 25, shankDia: 0, shankLen: 40, holderDia: 50, holderLen: 50 }
  const tool = { diameterMm: '8', stickOutMm: '45' } as CamLibraryTool
  const holder = { diameterMm: '32', gaugeLengthMm: '70' } as CamHolder
  test('takes the tool and holder sizes', () => {
    expect(sizesFromLibrary(tool, holder, fb)).toEqual({ cutDia: 8, cutLen: 20, shankDia: 8, shankLen: 25, holderDia: 32, holderLen: 70 })
  })
  test('missing values fall back', () => {
    expect(sizesFromLibrary({ diameterMm: null, stickOutMm: null } as CamLibraryTool, null, fb)).toEqual({ cutDia: 10, cutLen: 25, shankDia: 10, shankLen: 40, holderDia: 50, holderLen: 50 })
  })
  test('a short stick-out is all cutter', () => {
    expect(sizesFromLibrary({ diameterMm: '8', stickOutMm: '12' } as CamLibraryTool, null, fb)).toMatchObject({ cutLen: 12, shankLen: 0 })
  })
})
