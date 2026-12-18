import { describe, expect, test } from 'bun:test'
import { programToolMinutes, readLatheTime } from '../src/modules/cam/codeTimeLathe'
import { handOperationType } from '../src/modules/sales/quickQuotes'

const CODE = [
  'G21 G40 G99', 'T0101', 'G50 S3000', 'G96 S200 M03',
  'G00 X60. Z2.', 'G01 Z-50. F0.2', 'G01 X80.', 'G00 X100. Z100.',
  'T0202', 'G97 S1000 M03', 'G00 X20. Z2.', 'G01 Z-10. F0.1', 'M05',
].join('\n')

describe('readLatheTime', () => {
  test('feed per revolution with constant surface speed, per tool', () => {
    const t = readLatheTime(CODE)
    const t1 = t.perTool.find(p => p.toolNo === 1)!, t2 = t.perTool.find(p => p.toolNo === 2)!
    // T2: 12 mm at 0.1 mm/rev x 1000 rpm = 100 mm/min -> 0.12 min
    expect(t2.cutMin).toBeCloseTo(0.12, 2)
    // T1: 52 mm along Z at X60 (about 1061 rpm, feed 212 mm/min) plus 10 mm across at X80
    expect(t1.cutMin).toBeGreaterThan(0.2); expect(t1.cutMin).toBeLessThan(0.4)
    expect(t.changes).toBe(2)
  })
  test('machine limits add rapid and tool change time', () => {
    const t = readLatheTime(CODE, { maxFeed: 5000, rapidRate: 10000, toolChangeSec: 6 })
    expect(t.changeMin).toBeCloseTo(0.2, 3); expect(t.rapidMin).toBeGreaterThan(0)
  })
  test('tool minutes of a lathe or mill program', () => {
    expect(programToolMinutes(CODE, 'LATHE').map(p => p.toolNo)).toEqual([1, 2])
    expect(programToolMinutes('T1 M06\nG01 X10. F100.\nG01 X60. F100.', 'VMC')[0].cutMin).toBeCloseTo(0.6, 2)
  })
})

describe('quick quote hand step type', () => {
  test('never deburring unless the name says so', () => {
    expect(handOperationType('Deburring')).toBe('DEBURRING')
    expect(handOperationType('Final inspection')).toBe('INSPECTION')
    expect(handOperationType('Polishing')).toBe('ASSEMBLY')
  })
})
