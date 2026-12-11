import { describe, expect, test } from 'bun:test'
import { kgPerMeterOf, kgOfLength, leftoverMm, piecesPerBar, suggestedDecision, workOutCut } from '@/modules/stores/barCut.rules'

describe('bar cutting rules', () => {
  test('a 20 ft bar cut into 1.1 ft pieces with 3 mm parting gives 18 pieces', () => {
    const cut = 335.3 + 3
    expect(piecesPerBar(6096, cut)).toBe(18)
    expect(leftoverMm(6096, cut, 18)).toBe(6.6)
  })
  test('end loss (chuck stub) can take a piece off', () => {
    expect(piecesPerBar(6096, 338.3, 60)).toBe(17)
    expect(leftoverMm(6096, 338.3, 17)).toBeGreaterThan(300)
  })
  test('nothing fits when the cut is longer than the bar', () => {
    expect(piecesPerBar(300, 338.3)).toBe(0)
    expect(piecesPerBar(0, 10)).toBe(0)
  })
  test('weight per metre of steel sections', () => {
    expect(kgPerMeterOf('ROUND', 40)).toBe(9.872)
    expect(kgPerMeterOf('HEX', 30)).toBe(6.12)
    expect(kgPerMeterOf('SQUARE', 20)).toBe(3.14)
    expect(kgPerMeterOf('PIPE', 20)).toBeNull()
    expect(kgPerMeterOf('ROUND', null)).toBeNull()
  })
  test('weight of a length follows the lot, not a table', () => {
    expect(kgOfLength(1000, 6000, 60)).toBe(10)
  })
  test('suggested decision: keep only a leftover at least the minimum', () => {
    expect(suggestedDecision(346, 150)).toBe('REUSE')
    expect(suggestedDecision(6.2, 150)).toBe('SCRAP')
    expect(suggestedDecision(100, null)).toBe('SCRAP')
    expect(suggestedDecision(0, 150)).toBe('NONE')
  })
  test('a cut with two groups adds up bars, pieces, kept and scrap weight', () => {
    const r = workOutCut(
      [{ bars: 27, piecesPerBar: 18, decision: 'SCRAP' }, { bars: 1, piecesPerBar: 17, decision: 'REUSE' }],
      { lengthMm: 6096, kgPerBar: 60.96 }, 338.3,
    )
    expect(r.barsUsed).toBe(28)
    expect(r.piecesCut).toBe(27 * 18 + 17)
    expect(r.groups[0].leftoverMm).toBe(6.6)
    expect(r.groups[1].leftoverMm).toBe(344.9)
    expect(r.usedKg).toBe(1706.88)
    expect(r.remnantKg).toBeCloseTo(3.449, 2)
    expect(r.scrapKg).toBeCloseTo(27 * 0.066, 2)
  })
  test('a bar cut exactly has nothing left to decide', () => {
    const r = workOutCut([{ bars: 2, piecesPerBar: 4, decision: 'REUSE' }], { lengthMm: 1000, kgPerBar: 10 }, 250)
    expect(r.groups[0].decision).toBe('NONE')
    expect(r.remnantKg).toBe(0)
    expect(r.scrapKg).toBe(0)
  })
  test('refuses pieces that do not fit, and bad counts', () => {
    expect(() => workOutCut([{ bars: 1, piecesPerBar: 19, decision: 'SCRAP' }], { lengthMm: 6096, kgPerBar: 60 }, 338.3)).toThrow('do not fit')
    expect(() => workOutCut([{ bars: 0, piecesPerBar: 1, decision: 'SCRAP' }], { lengthMm: 6096, kgPerBar: 60 }, 338.3)).toThrow()
    expect(() => workOutCut([], { lengthMm: 6096, kgPerBar: 60 }, 338.3)).toThrow()
  })
})
