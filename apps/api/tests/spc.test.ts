// Run: bun test tests/spc.test.ts   (from apps/api)
// SPC / Cpk (#20) checked by hand. A bore Ø25 +0.021/0 (LSL 25.000, USL 25.021). No database.
import { test, expect, describe } from 'bun:test'
import { spcFor, MIN_READINGS } from '../src/modules/quality/spc'

// 20 readings, subgroups of 5. Subgroup means 25.010, 25.011, 25.009, 25.010; every range 0.004.
const bore = [
  25.008, 25.010, 25.012, 25.009, 25.011,
  25.009, 25.011, 25.013, 25.010, 25.012,
  25.007, 25.009, 25.011, 25.008, 25.010,
  25.008, 25.010, 25.012, 25.009, 25.011,
]

describe('X̄–R chart and capability (subgroups of 5)', () => {
  const r = spcFor(bore, 25.000, 25.021, 5)
  test('subgroups and chart type', () => {
    expect(r.chart).toBe('XBAR_R')
    expect(r.subgroupSize).toBe(5)
    expect(r.points.map(p => p.value)).toEqual([25.01, 25.011, 25.009, 25.01])
    expect(r.points.every(p => p.range === 0.004)).toBe(true)
  })
  test('limits: X̄ ± A2·R̄ (A2 = 0.577), R chart D4·R̄ (2.114)', () => {
    expect(r.limits?.center).toBe(25.01)
    expect(r.limits?.ucl).toBeCloseTo(25.01 + 0.577 * 0.004, 4)
    expect(r.limits?.lcl).toBeCloseTo(25.01 - 0.577 * 0.004, 4)
    expect(r.limits?.rUcl).toBeCloseTo(2.114 * 0.004, 4)
  })
  test('σ within = R̄ / d2 = 0.004 / 2.326; Cp and Cpk', () => {
    const sw = 0.004 / 2.326
    expect(r.sigmaWithin).toBeCloseTo(sw, 6)
    expect(r.cp).toBe(Math.round((0.021 / (6 * sw)) * 100) / 100)          // 2.04
    // x̄ 25.010: 0.011 to USL, 0.010 to LSL → the LSL side decides
    expect(r.cpk).toBe(Math.round((0.010 / (3 * sw)) * 100) / 100)
    expect(r.verdict).toBe('CAPABLE')
  })
  test('Pp / Ppk use the sample standard deviation of all 20 readings', () => {
    const m = bore.reduce((s, x) => s + x, 0) / bore.length
    const so = Math.sqrt(bore.reduce((s, x) => s + (x - m) ** 2, 0) / (bore.length - 1))
    expect(r.sigmaOverall).toBeCloseTo(so, 6)
    expect(r.pp).toBe(Math.round((0.021 / (6 * so)) * 100) / 100)
    expect(r.ppk).toBe(Math.round((Math.min(25.021 - m, m - 25.000) / (3 * so)) * 100) / 100)
  })
  test('nothing out of spec, nothing out of control', () => {
    expect(r.outOfSpec).toBe(0)
    expect(r.points.some(p => p.outOfControl)).toBe(false)
  })
})

describe('edge cases', () => {
  test('fewer than 5 readings: no capability, verdict "too few"', () => {
    const r = spcFor([25.01, 25.012, 25.009], 25, 25.021)
    expect(r.tooFew).toBe(true)
    expect(r.cpk).toBeNull()
    expect(r.verdict).toBe('TOO_FEW')
    expect(MIN_READINGS).toBe(5)
  })
  test('under two subgroups: individuals / moving-range chart', () => {
    const r = spcFor([25.008, 25.010, 25.012, 25.009, 25.011, 25.010], 25, 25.021)
    expect(r.chart).toBe('I_MR')
    // moving ranges 0.002 0.002 0.003 0.002 0.001 → MR̄ 0.002, σ = 0.002 / 1.128
    expect(r.sigmaWithin).toBeCloseTo(0.002 / 1.128, 6)
  })
  test('a process off centre near the upper limit is not capable', () => {
    // +0.010: readings up to 25.023, past the 25.021 limit
    const shifted = bore.map(x => x + 0.010)
    const r = spcFor(shifted, 25.000, 25.021)
    expect(r.cpk!).toBeLessThan(1.33)
    expect(r.verdict).toBe('NOT_CAPABLE')
    expect(r.outOfSpec).toBeGreaterThan(0)
  })
  test('a minimum-only limit gives Cpk from that side and no Cp', () => {
    const r = spcFor(bore, 25.000, null)
    expect(r.cp).toBeNull()
    expect(r.cpk).not.toBeNull()
  })
  test('no limits at all: data shown, no verdict on capability', () => {
    expect(spcFor(bore, null, null).verdict).toBe('NO_LIMITS')
  })
  test('a jump flags the subgroup as out of control', () => {
    const jumped = [...bore.slice(0, 15), 25.019, 25.020, 25.019, 25.020, 25.019]
    expect(spcFor(jumped, 25, 25.021).points.at(-1)?.outOfControl).toBe(true)
  })
})
