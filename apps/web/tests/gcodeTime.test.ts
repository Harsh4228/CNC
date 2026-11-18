import { describe, expect, test } from 'bun:test'
import { estimateCycleTime, formatDuration } from '../src/lib/gcodeTime'

const opts = { rapidMmMin: 12000, toolChangeSec: 6 }
const near = (a: number, b: number, tol = 0.05) => expect(Math.abs(a - b)).toBeLessThan(tol)

describe('cycle time from G-code', () => {
  test('a 100 × 50 rectangle at F500: 300 mm of cut = 36 s, plus the rapids', () => {
    const r = estimateCycleTime(`%
O1000
G21 G90 G17 G94
T1 M6
S3000 M3
G0 X0 Y0 Z5.
G1 Z-1. F500
G1 X100.
Y50.
X0
Y0
G0 Z50.
M30
%`, opts)
    // feed moves: Z 6 mm + 300 mm = 306 mm at 500 mm/min
    near(r.cuttingSec, (306 / 500) * 60)
    // rapids: Z 5 at start (from Z0), then Z 49 up: longest axis decides
    near(r.rapidSec, ((5 + 49) / 12000) * 60)
    expect(r.toolChanges).toBe(1)
    near(r.totalSec, r.cuttingSec + r.rapidSec + 6)
    expect(r.perTool[0].tool).toBe('T01')
  })

  test('a full circle G2 with I: 2πr of cut', () => {
    const r = estimateCycleTime('G21 G90 G0 X10. Y0 Z0\nG2 X10. Y0 I-10. J0 F628.32\n', opts)
    near(r.cutLengthMm, 2 * Math.PI * 10, 0.01)
    near(r.cuttingSec, 6, 0.01)
  })

  test('R-arc: quarter circle radius 20', () => {
    const r = estimateCycleTime('G90 G0 X20. Y0\nG3 X0 Y20. R20. F100\n', opts)
    near(r.cutLengthMm, (Math.PI * 20) / 2, 0.01)
  })

  test('G83 peck drilling: 4 holes, depth at feed, pecks counted', () => {
    const r = estimateCycleTime(`G21 G90 G0 X0 Y0 Z50.
T5 M6
S1500 M3
G99 G83 X10. Y10. Z-20. R2. Q5. F150
X30.
X50.
X70.
G80
`, opts)
    expect(r.holes).toBe(4)
    near(r.cutLengthMm, 4 * 22, 0.01)                       // R2 → Z-20 = 22 mm each
    expect(r.cuttingSec).toBeGreaterThan(4 * (22 / 150) * 60 - 0.1)
  })

  test('lathe G95 feed per rev needs the spindle speed', () => {
    const r = estimateCycleTime('G21 G18 G95 G97 S1000 M3\nG0 X50. Z2.\nG1 Z-100. F0.2\n', opts)
    near(r.cuttingSec, (102 / (0.2 * 1000)) * 60)          // 0.2 mm/rev × 1000 rpm = 200 mm/min
    const noS = estimateCycleTime('G95\nG1 Z-10. F0.2\n', opts)
    expect(noS.warnings.join(' ')).toContain('G95')
  })

  test('inch programs are converted; dwell and macros are reported', () => {
    const r = estimateCycleTime('G20 G90 G94\nG1 X1. F10.\nG4 P2000\n#100=5\n', opts)
    near(r.cutLengthMm, 25.4, 0.001)
    near(r.cuttingSec, 6, 0.01)                              // 25.4 mm at 254 mm/min
    near(r.dwellSec, 2)
    expect(r.warnings.join(' ')).toContain('Macros')
  })

  test('format', () => {
    expect(formatDuration(45)).toBe('45 s')
    expect(formatDuration(252)).toBe('4 min 12 s')
    expect(formatDuration(3900)).toBe('1 h 05 min')
  })
})
