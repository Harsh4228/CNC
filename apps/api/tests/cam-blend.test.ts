// Parasolid blend surfaces (fillets and rounds, as NX writes them) read as exact tori / cylinders (parasolid.ts).
import { describe, expect, test } from 'bun:test'
import { readParasolidSolid } from '@/modules/cam/parasolid'
import { findFeatures } from '@/modules/cam/features'
import { xtTube } from './helpers/xtWriter'

describe('a tube with its top outside edge rounded R3 by a blend', () => {
  const solid = readParasolidSolid(xtTube(30, 12, 50, 3))

  test('the blend is read as the torus it is, looking outward (a round, not a fillet)', () => {
    expect(solid.freeform).toBe(0)
    const torus = solid.faces.filter(f => f.kind === 'TORUS')
    expect(torus).toHaveLength(1)
    const t = torus[0]
    expect(t.R).toBeCloseTo(27, 6)
    expect(t.r2).toBeCloseTo(3, 6)
    expect(t.o[2]).toBeCloseTo(47, 6)
    expect(Math.abs(t.d[2])).toBeCloseTo(1, 9)
    expect(t.same).toBe(true)
  })

  test('the turned profile runs round the corner with no gap', () => {
    const part = findFeatures(solid)
    expect(part.turned).toBe(true)
    expect(part.maxDia).toBeCloseTo(60, 3)
    expect(part.length).toBeCloseTo(50, 3)
    expect(part.warnings).toEqual([])
    expect(part.outer.some(p => p.seg.arc)).toBe(true)
  })

  test('without the round the tube reads as before', () => {
    const plain = readParasolidSolid(xtTube(30, 12, 50))
    expect(plain.freeform).toBe(0)
    expect(plain.faces.map(f => f.kind).sort()).toEqual(['CYL', 'CYL', 'PLANE', 'PLANE'])
  })
})

describe('a blend that does not fit its edges', () => {
  test('is not read (counted as free-form), never guessed', () => {
    const solid = readParasolidSolid(xtTube(30, 12, 50, 3, 2))
    expect(solid.freeform).toBe(1)
    expect(solid.faces.some(f => f.kind === 'TORUS')).toBe(false)
  })
})
