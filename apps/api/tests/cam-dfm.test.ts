import { describe, expect, test } from 'bun:test'
import { readStepSolid } from '@/modules/cam/step'
import { findFeatures } from '@/modules/cam/features'
import { dfmReport, gradeOfFit, itGradeOf, type DfmDimension } from '@/modules/cam/dfm'
import { block, rect, roundRect, stepWriter, type Corner } from './helpers/stepWriter'

const circle = (cx: number, cy: number, r: number): Corner[] => [{ at: [cx + r, cy], arc: { c: [cx, cy], ccw: true } }, { at: [cx - r, cy], arc: { c: [cx, cy], ccw: true } }]
const report = (step: string, dims: DfmDimension[] = []) => dfmReport(findFeatures(readStepSolid(step)), dims)
const rules = (r: ReturnType<typeof report>) => r.findings.map(f => f.rule)

describe('ISO 286 grades', () => {
  test('known fits: 25 H7 is IT7, 50 h6 is IT6, 25 H7 band 21 µm', () => {
    expect(itGradeOf(25, 0.021)).toBe(7)
    expect(itGradeOf(50, 0.016)).toBe(6)
    expect(itGradeOf(50, 0.025)).toBe(7)
    expect(itGradeOf(10, 0.009)).toBe(6)
    expect(itGradeOf(10, 0.0015)).toBe(2)
    expect(itGradeOf(100, 0.054)).toBe(8)
  })
  test('ranges and edges', () => {
    expect(itGradeOf(600, 0.1)).toBeNull()
    expect(itGradeOf(25, 50)).toBeNull()
    expect(itGradeOf(3, 0.006)).toBe(6)
    expect(itGradeOf(3.01, 0.005)).toBe(5)
    expect(gradeOfFit('H7')).toBe(7)
    expect(gradeOfFit('js5')).toBe(5)
    expect(gradeOfFit('M8')).toBe(8)
    expect(gradeOfFit('')).toBeNull()
  })
})

describe('manufacturability report', () => {
  test('a plain block with a rounded pocket is calm', () => {
    const r = report(block([{ outline: roundRect(30, 10, 70, 50, 8), floor: 12 }]))
    expect(r.findings.filter(f => f.severity !== 'info')).toEqual([])
    expect(r.summary.setups).toBe(1)
    expect(r.summary.difficulty).toBe(1)
  })

  test('sharp inside corners are flagged on the pocket', () => {
    const r = report(block([{ outline: rect(30, 10, 70, 50), floor: 10 }]))
    const f = r.findings.find(x => x.rule === 'SHARP_CORNER')!
    expect(f.where).toBe('P0')
    expect(f.severity).toBe('warn')
    expect(r.summary.specialTools.join()).toContain('EDM')
  })

  test('a deep narrow pocket', () => {
    const r = report(block([{ outline: roundRect(40, 20, 44, 40, 1.5), floor: 2 }]))
    const f = r.findings.find(x => x.rule === 'DEEP_POCKET')!
    expect(f.where).toBe('P0')
    expect(rules(r)).toContain('SLENDER_CUTTER')
  })

  test('a thin wall between two pockets', () => {
    const r = report(block([{ outline: roundRect(10, 10, 48, 50, 4), floor: 10 }, { outline: roundRect(48.4, 10, 90, 50, 4), floor: 10 }]))
    const f = r.findings.find(x => x.rule === 'THIN_WALL')!
    expect(f.severity).toBe('risk')
  })

  test('a deep thin hole needs a gun drill', () => {
    const r = report(block([], [circle(50, 30, 0.75)]))
    const f = r.findings.find(x => x.rule === 'DEEP_HOLE')!
    expect(f.where).toBe('H0')
    expect(f.severity).toBe('warn')
    expect(r.summary.specialTools.join()).toContain('gun')
  })

  test('holes with a thin wall between them', () => {
    const r = report(block([], [circle(40, 30, 4), circle(48.3, 30, 4)]))
    expect(rules(r)).toContain('THIN_WEB')
  })

  test('a slender shaft needs a steady rest and bar stock is named', () => {
    const s = stepWriter()
    s.cylinder(0, 100, 5, true)
    s.disc(0, [[0, 0, 5]], false)
    s.disc(100, [[0, 0, 5]])
    const r = report(s.text())
    expect(rules(r)).toContain('SLENDER_SHAFT')
    expect(r.summary.specialTools).toContain('Steady rest')
    expect(r.summary.difficulty).toBeGreaterThanOrEqual(2)
  })

  test('tolerances: IT6 and tighter are flagged, with the balloon', () => {
    const dim = (over: Partial<DfmDimension>): DfmDimension => ({ balloonNo: '3', name: 'Seat', type: 'DIAMETER', nominal: 50, upper: 0, lower: -0.016, fitClass: null, ra: null, ...over })
    const s = stepWriter()
    s.cylinder(0, 30, 25, true)
    s.disc(0, [[0, 0, 25]], false)
    s.disc(30, [[0, 0, 25]])
    const step = s.text()
    const tight = report(step, [dim({})])
    expect(tight.findings.find(f => f.rule === 'TIGHT_TOLERANCE')).toMatchObject({ severity: 'warn', balloon: '3' })
    expect(report(step, [dim({ lower: -0.011 })]).findings.find(f => f.rule === 'TIGHT_TOLERANCE')?.severity).toBe('risk')
    expect(rules(report(step, [dim({ nominal: 25, upper: 0.021, lower: 0 })]))).toContain('TOLERANCE_IT7')
    expect(rules(report(step, [dim({ upper: 0.1, lower: -0.1 })]))).not.toContain('TIGHT_TOLERANCE')
    expect(rules(report(step, [dim({ upper: null, lower: null, fitClass: 'h5' })]))).toContain('TIGHT_TOLERANCE')
    expect(rules(report(step, [dim({ ra: 0.4, upper: 0.2, lower: -0.2 })]))).toContain('SURFACE_FINISH')
  })
})
