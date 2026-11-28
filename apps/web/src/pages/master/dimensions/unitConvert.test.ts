import { describe, expect, it } from 'bun:test'
import { convertRow, unitOf } from './unitConvert'

describe('convertRow', () => {
  it('inch → mm: nominal and tolerances', () => {
    expect(convertRow({ dimensionType: 'DIAMETER', unit: 'inch', nominalValue: '.250', tolerancePlus: '+0.005', toleranceMinus: '-0.005' }, 'mm'))
      .toEqual({ ok: true, nominalValue: '6.35', tolerancePlus: '+0.127', toleranceMinus: '-0.127', unit: 'mm' })
  })
  it('mm → inch', () => {
    expect(convertRow({ dimensionType: 'LENGTH', unit: 'mm', nominalValue: '25.4', tolerancePlus: '+0.02', toleranceMinus: '-0.02' }, 'inch'))
      .toEqual({ ok: true, nominalValue: '1', tolerancePlus: '+0.00079', toleranceMinus: '-0.00079', unit: 'inch' })
  })
  it('a size given as limits becomes the middle ± half the band', () => {
    const r = convertRow({ dimensionType: 'DIAMETER', unit: 'in', nominalValue: null, upperLimit: '0.1892', lowerLimit: '0.1890' }, 'mm')
    expect(r).toEqual({ ok: true, nominalValue: '4.803', tolerancePlus: '+0.0025', toleranceMinus: '-0.0025', unit: 'mm' })
  })
  it('keeps angles, threads and rows already in the unit', () => {
    expect(convertRow({ dimensionType: 'ANGLE', unit: 'deg', nominalValue: '45' }, 'mm').ok).toBe(false)
    expect(convertRow({ dimensionType: 'THREAD', unit: 'inch', nominalValue: '1/4-20' }, 'mm').ok).toBe(false)
    expect(convertRow({ dimensionType: 'LENGTH', unit: 'mm', nominalValue: '10' }, 'mm').ok).toBe(false)
  })
  it('a zero side stays a zero side', () => {
    const r = convertRow({ dimensionType: 'LENGTH', unit: 'inch', nominalValue: '1', tolerancePlus: '+0.01', toleranceMinus: '-0' }, 'mm')
    expect(r).toEqual({ ok: true, nominalValue: '25.4', tolerancePlus: '+0.254', toleranceMinus: '-0', unit: 'mm' })
  })
  it('a default tolerance (limits only) is kept as its own ±', () => {
    const r = convertRow({ dimensionType: 'LENGTH', unit: 'inch', nominalValue: '1.000', upperLimit: '1.010', lowerLimit: '0.990' }, 'mm')
    expect(r).toEqual({ ok: true, nominalValue: '25.4', tolerancePlus: '+0.254', toleranceMinus: '-0.254', unit: 'mm' })
  })
  it('reads unit spellings', () => {
    expect(unitOf('"')).toBe('inch')
    expect(unitOf(null)).toBe('mm')
    expect(unitOf('deg')).toBe('other')
  })
})
