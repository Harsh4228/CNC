import { describe, expect, test } from 'bun:test'
import { detectMode, extents, parseNc } from './ncSim'

describe('NC reader: milling', () => {
  const fanuc = `%
O2000 (FLANGE - SIDE B MILLING AND DRILLING)
G21 G17 G40 G49 G80 G90 G94
(T1 = DRILL 6.35)
T1 M06
G54 G00 X10. Y20.
S1000 M03
G43 Z50. H1 M08
G98 G83 X10. Y20. Z-12. R2. Q4. F100
X30. Y20.
G80
G00 Z50.
M30
%`

  test('Fanuc drilling cycle: every hole, pecking out, back to the start height', () => {
    const r = parseNc(fanuc)
    expect(r.mode).toBe('MILL_B')
    expect(r.tools).toEqual([{ n: 1, label: 'DRILL 6.35', line: 5 }])
    const cuts = r.segs.filter(s => !s.rapid)
    // From R2 down to Z-12 in pecks of 4: four cutting strokes a hole, two holes
    expect(cuts).toHaveLength(8)
    expect(Math.min(...cuts.map(s => s.b[2]))).toBe(-12)
    expect(cuts.at(-1)!.b).toEqual([30, 20, -12])
    expect(r.segs.at(-1)!.b[2]).toBe(50)
    expect(r.notes).toEqual([])
  })

  test('Siemens: MCALL CYCLE81 at each position', () => {
    const r = parseNc(`; PART - SIDE A MILLING AND DRILLING
T1 M6
S900 M3
G54 G0 X0. Y0.
Z50. D1 M8
F120
MCALL CYCLE81(50.,0.,2,-6.)
G0 X5. Y5.
X15. Y5.
MCALL
M30`)
    expect(r.mode).toBe('MILL_A')
    expect(r.segs.filter(s => !s.rapid).map(s => s.b)).toEqual([[5, 5, -6], [15, 5, -6]])
    expect(Math.max(...r.segs.map(s => s.b[2]))).toBe(50)
  })

  test('arcs follow their radius, and A is kept for each move', () => {
    const r = parseNc('G90 G17\nG0 X10. Y0.\nF100\nG3 X0. Y10. I-10. J0.\nG0 A90.\nG1 X1. Y1. F50\nM30')
    const arc = r.segs.filter(s => s.line === 4)
    expect(arc.length).toBeGreaterThan(8)
    for (const s of arc) expect(Math.hypot(s.b[0], s.b[1])).toBeCloseTo(10, 6)
    expect(r.segs.at(-1)!.angle).toBe(90)
  })

  test('arc approach with compensation: the arcs (G40) and the straight G41 / G40 moves are all drawn', () => {
    const r = parseNc('G21 G17 G90\nG00 X0 Y0\nG01 Z-2. F100\nG03 X10. Y5. I0. J5. F200\nG01 G41 D5 X20. Y5. F200\nG01 X40.\nG01 G40 X50. Y5.\nG03 X60. Y10. I0. J5.\nM30')
    const feed = r.segs.filter(x => !x.rapid)
    // arcs are cut into short pieces; both arcs and the three straight moves end where they were programmed
    expect(feed.length).toBeGreaterThan(6)
    const ends = (x: number, y: number) => feed.some(g => Math.abs(g.b[0] - x) < 1e-6 && Math.abs(g.b[1] - y) < 1e-6)
    expect(ends(10, 5) && ends(20, 5) && ends(40, 5) && ends(50, 5) && ends(60, 10)).toBe(true)
    expect(r.notes.filter(n => n.text.includes('G41')).length).toBe(1)
  })

  test('what is not followed is said', () => {
    const r = parseNc('G41 G1 X5. F100\nG1 X6.')
    expect(r.notes.map(n => n.text).join(' ')).toContain('G41')
    expect(r.notes.map(n => n.text).join(' ')).toContain('no end')
  })
})

describe('NC reader: turning', () => {
  const lathe = `(PI - END A)
G21 G40 G99
T0101
G92 S450
G96 S150 M03
G00 X223. Z10.
G00 Z2.
G71 U0.75 R0.5
G71 P100 Q199 U0.5 W0.15 F0.3
N100 G00 X170.
G01 Z0.
G01 X176. Z-3.
G01 Z-40.
N199 G01 X220.
G70 P100 Q199
G00 X223. Z10.
M30`

  test('G71 / G70 follow the profile; the roughing passes stay off it', () => {
    const r = parseNc(lathe)
    expect(r.mode).toBe('LATHE_A')
    const finish = r.segs.filter(s => s.cycle === 'finish')
    expect(finish.some(s => s.b[0] === 88 && s.b[2] === -40)).toBe(true)
    const rough = r.segs.filter(s => s.cycle === 'rough' && !s.rapid)
    expect(rough.length).toBeGreaterThan(3)
    // Radius (half of X), never below the profile's smallest radius plus the allowance
    expect(Math.min(...rough.map(s => s.b[0]))).toBeGreaterThanOrEqual(85)
    expect(Math.min(...rough.map(s => s.b[0]))).toBeLessThan(110)
  })

  test('detects the kind of program from its header or its codes', () => {
    expect(detectMode('(X - 4TH AXIS HOLES)\nG0 A90.')).toBe('ROTARY')
    expect(detectMode('(X - END B)\nG71 U1')).toBe('LATHE_B')
    expect(detectMode('G71 P1 Q2\nG96 S100')).toBe('LATHE_A')
    expect(detectMode('G81 X1 Y1 Z-5 R2')).toBe('MILL_A')
  })

  test('extents', () => {
    expect(extents(parseNc('G0 X1. Y2. Z3.\nG1 X5. Y1. Z-4. F10').segs)).toEqual({ lo: [1, 1, -4], hi: [5, 2, 3] })
  })
})
