import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { block, rect } from './helpers/stepWriter'
import { stepAssembly, placedAt } from './helpers/stepAssemblyWriter'

const big = () => block([{ outline: rect(50, 10, 90, 50), floor: 10 }])
const small = () => block([{ outline: rect(50, 10, 60, 20), floor: 5 }])
const xs = (faces: ReturnType<typeof readStepSolid>['faces']) => faces.flatMap(f => f.pts.map(p => p[0]))

describe('STEP assemblies', () => {
  const asm = (swap = false) => stepAssembly({
    name: 'TOP', children: [
      { name: 'PART', text: big(), at: placedAt([0, 0, 0]) },
      { name: 'CLAMP', text: small(), at: placedAt([500, 0, 0], 90) },
    ],
  }, { swap })

  test('lists bodies, picks the largest as the part', () => {
    const s = readStepSolid(asm())
    expect(s.assembly?.occurrences.length).toBe(2)
    expect(s.assembly?.occurrences.find(o => o.id === s.assembly!.chosen)?.name).toBe('PART')
    expect(s.faces.length).toBeGreaterThan(0)
  })

  test('a chosen fixture is placed in the assembly frame', () => {
    const base = readStepSolid(asm())
    const clamp = base.assembly!.occurrences.find(o => o.name === 'CLAMP')!
    const s = readStepSolid(asm(), { fixtures: [clamp.id] })
    expect(s.fixtureFaces?.length).toBeGreaterThan(0)
    expect(Math.min(...xs(s.fixtureFaces!))).toBeGreaterThan(300)
  })

  test('the swapped relationship direction gives the same placement', () => {
    const a = readStepSolid(asm(false)), b = readStepSolid(asm(true))
    const pos = (s: typeof a) => s.assembly!.occurrences.map(o => `${o.name}:${o.min.join(',')}`).sort()
    expect(pos(b)).toEqual(pos(a))
  })

  test('a plain file is not an assembly', () => {
    expect(readStepSolid(big()).assembly).toBeUndefined()
  })
})
