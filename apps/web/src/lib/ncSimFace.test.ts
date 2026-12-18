import { describe, expect, test } from 'bun:test'
import { parseNc } from './ncSim'

const head = (body: string) => `O1000 (PART SETUP END A)\n(END A)\nG21 G40 G99\nT1717\nG98\n${body}\nM30\n`
const radii = (code: string) => parseNc(code, 'LATHE_A').segs.filter(s => !s.rapid).map(s => ({ r: Math.hypot(s.b[0], s.b[1]), ang: s.angle, z: s.b[2] }))

describe('simulator: lathe Y axis, polar interpolation, live G83', () => {
  test('a Y move off the centre line is drawn at its radius and C angle', () => {
    const segs = parseNc(head('G17\nG00 X40. Y0.\nG01 Z-2. F100.\nG01 Y10. F100.\nG18'), 'LATHE_A').segs
    const cut = segs.filter(s => !s.rapid)
    const last = cut.at(-1)!
    // X40 diameter = radius 20, Y10: radius sqrt(500), angle atan(10/20) = 26.565 degrees
    expect(last.b[0]).toBeCloseTo(Math.hypot(20, 10), 3)
    expect(last.angle).toBeCloseTo(26.565, 2)
    expect(last.b[2]).toBe(-2)
  })
  test('a line across the axis (X goes negative) passes through the axis and turns the angle by 180', () => {
    const cut = parseNc(head('G00 X20. Y0.\nG01 X-20. F100.'), 'LATHE_A').segs.filter(s => !s.rapid)
    expect(Math.min(...cut.map(s => s.b[0]))).toBeLessThan(0.6)
    expect(cut.at(-1)!.angle).toBeCloseTo(180, 3)
    expect(cut.at(-1)!.b[0]).toBeCloseTo(10, 3)
  })
  test('Fanuc / Mitsubishi G12.1: X diameter, C is the hypothetical axis in mm', () => {
    const code = head('(POLAR X IN DIAMETER)\nG00 X20. C0.\nG12.1\nG01 C5. F100.\nG01 X30.\nG13.1')
    const cut = radii(code)
    // after C5: point (10, 5); after X30: (15, 5)
    expect(cut[9].r).toBeCloseTo(Math.hypot(10, 5), 3)
    expect(cut.at(-1)!.r).toBeCloseTo(Math.hypot(15, 5), 3)
    expect(cut.at(-1)!.ang).toBeCloseTo((Math.atan2(5, 15) * 180) / Math.PI, 2)
    const p = parseNc(code, 'LATHE_A')
    expect(p.notes.some(n => n.text.includes('polar interpolation'))).toBe(true)
  })
  test('Haas G112: X radius, Y is the hypothetical axis', () => {
    const cut = radii(head('(POLAR X IN RADIUS)\nG17\nG00 X10. C0.\nG112\nG01 Y5. F100.\nG01 X15.\nG113\nG18'))
    expect(cut.at(-1)!.r).toBeCloseTo(Math.hypot(15, 5), 3)
  })
  test('without Y or polar words nothing changes: the C word still sets the angle', () => {
    const cut = parseNc(head('G00 X40. C90.\nG01 X30. F100.'), 'LATHE_A').segs.filter(s => !s.rapid)
    expect(cut[0].angle).toBe(90)
    expect(cut[0].b[0]).toBe(15)
  })
  test('the Haas live tool G83 line is drawn as a front drilling cycle at the X and C of the block', () => {
    const p = parseNc(head('G00 X60. C0.\nG00 Z5.\nG83 X60. C90. Q4. R2. Z-12. F100.\nG80'), 'LATHE_A')
    const cut = p.segs.filter(s => s.cycle === 'drill' && !s.rapid)
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.every(s => s.angle === 90 && Math.abs(s.b[0] - 30) < 1e-9)).toBe(true)
    expect(Math.min(...cut.map(s => s.b[2]))).toBeCloseTo(-12, 6)
  })
})
