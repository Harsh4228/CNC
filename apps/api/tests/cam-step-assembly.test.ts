import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { block, rect } from './helpers/stepWriter'
import { stepAssembly, placedAt } from './helpers/stepAssemblyWriter'
import { findFeatures } from '@/modules/cam/features'
import { clearance, fixturesFromModel } from '@/modules/cam/modelEdits'
import { assemblyChoiceSchema, assemblyQuery } from '@/modules/cam/camModelEdits.validation'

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

  test('a chosen part and fixtures: another body can be the part', () => {
    const base = readStepSolid(asm())
    const clamp = base.assembly!.occurrences.find(o => o.name === 'CLAMP')!
    const part = base.assembly!.occurrences.find(o => o.name === 'PART')!
    const s = readStepSolid(asm(), { occurrence: clamp.id, fixtures: [part.id] })
    expect(s.assembly?.chosen).toBe(clamp.id)
    expect(s.fixtureBodies?.map(b => b.name)).toEqual(['PART'])
    expect(() => readStepSolid(asm(), { occurrence: 'nope' })).toThrow(/not in the file/)
  })

  test('fixture bodies become boxes in the part frame and are checked as obstacles', () => {
    const base = readStepSolid(asm())
    const clamp = base.assembly!.occurrences.find(o => o.name === 'CLAMP')!
    const s = readStepSolid(asm(), { fixtures: [clamp.id] })
    const part = findFeatures(s)
    const boxes = fixturesFromModel(s, part)
    expect(boxes.length).toBe(1)
    expect(boxes[0].name).toBe('CLAMP')
    expect(boxes[0].fromModel).toBe(true)
    // Far from the part: no finding. Moved onto the part: a warning that names it.
    expect(clearance(part, null, boxes).filter(f => f.level === 'warn')).toEqual([])
    const onPart = [{ ...boxes[0], x: part.extent.x, y: part.extent.y, z: [part.zMin, part.zMax] as [number, number] }]
    expect(clearance(part, null, onPart).some(f => f.level === 'warn' && f.text.includes('CLAMP'))).toBe(true)
  })

  test('the choice is validated', () => {
    expect(assemblyChoiceSchema.safeParse({ occurrence: 'p12/n40@77', fixtures: ['p13/n41@80'] }).success).toBe(true)
    expect(assemblyChoiceSchema.safeParse({ occurrence: 'a', fixtures: ['a'] }).success).toBe(false)
    expect(assemblyChoiceSchema.safeParse({ occurrence: null, fixtures: ['a', 'a'] }).success).toBe(false)
    expect(assemblyChoiceSchema.safeParse({ occurrence: "a';drop", fixtures: [] }).success).toBe(false)
    expect(assemblyQuery.parse({ occurrence: 'a', fixtures: 'b, c' }).fixtures).toEqual(['b', 'c'])
    expect(assemblyQuery.parse({}).fixtures).toBeUndefined()
  })
})
