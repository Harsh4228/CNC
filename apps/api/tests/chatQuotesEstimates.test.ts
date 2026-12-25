// Run: bun test tests/chatQuotesEstimates.test.ts — chat quotations: a missing size or price never stops the automatic
// quotation; a realistic estimate is used and named (estimates.ts, docs/chat-quotes.md). Pure functions only.
import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_HOUR_RATE, DEFAULT_OUTSIDE, FALLBACK_MATERIAL, NEAR_NET_FILL, estimateInputWeight, finishedFromDimensions,
  marketHourRate, marketOutside, materialCandidates, nominalMm, stockLabel,
} from '../src/modules/chatQuotes/estimates'

describe('the input piece in words (what a job-work customer sends)', () => {
  test('bar, block, and a casting by its envelope', () => {
    expect(stockLabel({ shape: 'ROUND', diaMm: 65, lengthMm: 90 }, 'TURNED')).toBe('Ø65 × 90 mm round bar')
    expect(stockLabel({ shape: 'BLOCK', lengthMm: 105, widthMm: 65, heightMm: 35 }, 'PRISMATIC')).toBe('105 × 65 × 35 mm block')
    expect(stockLabel({ shape: 'ROUND', diaMm: 220, lengthMm: 103 }, 'CASTING')).toBe('casting (machining envelope about Ø220 × 103 mm)')
    expect(stockLabel(null, null)).toBeNull()
  })
})

const dim = (dimensionType: string, nominalValue: string, unit = 'mm') => ({ dimensionType, nominalValue, unit })

describe('sizes from the drawing', () => {
  test('inch drawings are converted to mm; text around the number is ignored', () => {
    expect(nominalMm({ nominalValue: '8.38', unit: 'inch' })).toBeCloseTo(212.852, 3)
    expect(nominalMm({ nominalValue: '.250', unit: 'in' })).toBeCloseTo(6.35, 3)
    expect(nominalMm({ nominalValue: '45', unit: 'mm' })).toBe(45)
    expect(nominalMm({ nominalValue: null, unit: 'mm' })).toBeNull()
    expect(nominalMm({ nominalValue: 'R', unit: 'mm' })).toBeNull()
  })
  test('largest Ø × longest length → a round part; three lengths → a block; too little → nothing', () => {
    expect(finishedFromDimensions([dim('DIAMETER', '40'), dim('DIAMETER', '62'), dim('LENGTH', '20'), dim('LENGTH', '85'), dim('ANGLE', '125')]))
      .toEqual({ shape: 'ROUND', diaMm: 62, lengthMm: 85 })
    expect(finishedFromDimensions([dim('LENGTH', '100'), dim('LENGTH', '60'), dim('LENGTH', '30')]))
      .toEqual({ shape: 'BLOCK', lengthMm: 100, widthMm: 60, heightMm: 30 })
    expect(finishedFromDimensions([dim('DIAMETER', '40'), dim('ANGLE', '45')])).toBeNull()
  })
})

describe('input weight estimated from the drawing (no measurable 3D model)', () => {
  test('a turned part: the bar it needs, at the density', () => {
    const e = estimateInputWeight([dim('DIAMETER', '62'), dim('LENGTH', '85')], 'TURNED', 7.85)!
    // Ø62 + 2 → Ø65 standard bar, 85 + 5 = 90 mm long
    expect(e.stock).toEqual({ shape: 'ROUND', diaMm: 65, lengthMm: 90 })
    expect(e.weightKg).toBeCloseTo((Math.PI * 32.5 ** 2 * 90 / 1000) * 7.85 / 1000, 2)
    expect(e.note).toContain('Ø65 × 90 mm')
  })
  test('a casting (the PI-1729 drawing, inches): half of its envelope, and it says so', () => {
    const e = estimateInputWeight([dim('DIAMETER', '8.38', 'inch'), dim('DIAMETER', '6.75', 'inch'), dim('LENGTH', '3.82', 'inch'), dim('LENGTH', '1.12', 'inch')], 'CASTING', 8)!
    expect(e.stock).toEqual({ shape: 'ROUND', diaMm: 220, lengthMm: 103 })
    const full = (Math.PI * 110 ** 2 * 103 / 1000) * 8 / 1000
    expect(e.weightKg).toBeCloseTo(full * NEAR_NET_FILL, 1)
    expect(e.note).toContain('casting')
  })
  test('no usable sizes or no density → no estimate (the engineer types it)', () => {
    expect(estimateInputWeight([dim('ANGLE', '45')], null, 7.85)).toBeNull()
    expect(estimateInputWeight([dim('DIAMETER', '62'), dim('LENGTH', '85')], null, 0)).toBeNull()
  })
})

describe('material to price', () => {
  test('a drawing note that only points to a table gives way to the requester\'s material', () => {
    expect(materialCandidates('SEE MATERIAL TABLE FOR SPECS', 'SS304')).toEqual(['SS304'])
    expect(materialCandidates('as per BOM', null)).toEqual([])
  })
  test('a drawing that names a grade comes first, even with "as per"; duplicates once', () => {
    expect(materialCandidates('SS304 as per ASTM A276', 'SS304')).toEqual(['SS304 as per ASTM A276', 'SS304'])
    expect(materialCandidates('EN8', 'en8')).toEqual(['EN8'])
  })
  test('nobody prices it → mild steel at the market rate', () => {
    expect(FALLBACK_MATERIAL.ratePerKg).toBeGreaterThan(0)
    expect(FALLBACK_MATERIAL.densityGcc).toBe(7.85)
  })
})

describe('machine hour rate and outside work when the shop has none', () => {
  test('typical rates by machine type', () => {
    expect(marketHourRate('VMC')).toBe(900)
    expect(marketHourRate('TURNING_CENTER')).toBe(600)
    expect(marketHourRate('HMC')).toBe(1500)
    expect(marketHourRate('SOMETHING_NEW')).toBe(DEFAULT_HOUR_RATE)
  })
  test('outside work: per piece, or per kg with a minimum', () => {
    expect(marketOutside('Engraving Part Number', 15)).toEqual({ perPiece: 15, label: 'marking / engraving' })
    expect(marketOutside('Heat treatment (hardening)', 2)).toEqual({ perPiece: 140, label: 'heat treatment' })
    expect(marketOutside('Heat treatment', 0.1).perPiece).toBe(40)
    expect(marketOutside('Zinc plating', null).perPiece).toBe(25)
    expect(marketOutside('Special process', 3)).toEqual({ perPiece: DEFAULT_OUTSIDE, label: 'outside work (typical)' })
  })
})
