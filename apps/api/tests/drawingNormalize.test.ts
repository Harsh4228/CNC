// Run: bun test   (from apps/api) — checks the tolerance / limit arithmetic the AI never does itself
import { test, expect } from 'bun:test'
import { isoFit, iso2768, parseTolerance, resolveDrawing, pickVariant, machiningTarget } from '../src/services/drawingNormalize'

const r3 = (f: { upper: number; lower: number } | null) => f && { upper: +f.upper.toFixed(3), lower: +f.lower.toFixed(3) }

test('ISO 286 fits', () => {
  expect(r3(isoFit('h6', 25))).toEqual({ upper: 0, lower: -0.013 })
  expect(r3(isoFit('H7', 25))).toEqual({ upper: 0.021, lower: 0 })
  expect(r3(isoFit('g6', 40))).toEqual({ upper: -0.009, lower: -0.025 })
  expect(r3(isoFit('f7', 50))).toEqual({ upper: -0.025, lower: -0.05 })
  expect(r3(isoFit('k6', 12))).toEqual({ upper: 0.012, lower: 0.001 })
  expect(r3(isoFit('p6', 20))).toEqual({ upper: 0.035, lower: 0.022 })
  expect(r3(isoFit('F8', 30))).toEqual({ upper: 0.053, lower: 0.02 })
  expect(isoFit('K7', 30)).toBeNull()                       // not auto-computed → engineer enters limits
})

test('ISO 2768 general tolerances', () => {
  expect(iso2768('m', 'LENGTH', 60)).toBe(0.3)
  expect(iso2768('f', 'DIAMETER', 10)).toBe(0.1)
  expect(iso2768('m', 'RADIUS', 2)).toBe(0.2)
})

test('tolerance text as printed', () => {
  expect(parseTolerance('±0.5')).toMatchObject({ limitType: 'BILATERAL', plus: 0.5, minus: -0.5 })
  expect(parseTolerance('-1.0')).toMatchObject({ plus: 0, minus: -1 })
  expect(parseTolerance('+0.2/-0.1')).toMatchObject({ plus: 0.2, minus: -0.1 })
  expect(parseTolerance('25.02/25.00')).toMatchObject({ upperAbs: 25.02, lowerAbs: 25 })
  expect(parseTolerance(null, 'K min.')?.limitType).toBe('MIN')
  expect(parseTolerance('(Ref)')?.limitType).toBe('REF')
  expect(parseTolerance(null, 'Ø25 h6')?.fit).toBe('h6')
  expect(parseTolerance(null, 'M16x1.5-6g')?.fit).toBeUndefined()
  expect(machiningTarget('25.000', '24.987')).toBe('24.9935')
})

test('size-table drawing (MC-198 style)', () => {
  const columns = ['SAP CODE', 'SIZE', 'ØA', 'ØB', 'PCD', 'ØE', 'T (Min)', 'No. of Holes L x Ød', 'K (Min)', 'H', 'TL']
  const row = (size: string, code: string, v: string[]) => ({ size, itemCode: code, values: columns.slice(2).map((c, i) => ({ column: c, value: v[i] })) })
  const table = { isParametric: true, columns, rows: [
    row('2"', 'BTA0090A007001', ['52.5', '87.0', '120.6', '152.0', '14.2', '4 x 19.0', '5.6', '109.9', '219.8']),
    row('8"', 'BTA0090A013001', ['202.7', '252.0', '298.4', '343.0', '26.9', '8 x 22.2', '7.9', '218.0', '436.0']),
  ] }
  const base = { featureDescription: null, nominalValue: null, limitType: null, appliesToSizes: [] as string[], quantity: 1, featureKind: null, unit: 'mm', gdtSymbol: null, datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null }
  const dims = [
    { ...base, balloonNo: '19', dimensionName: 'ØE', dimensionType: 'DIAMETER', tableColumn: 'ØE', toleranceText: '-1.0' },
    { ...base, balloonNo: '30', dimensionName: 'H', dimensionType: 'LENGTH', tableColumn: 'H', toleranceText: '±0.5' },
    { ...base, balloonNo: '24', dimensionName: 'K min.', dimensionType: 'LENGTH', tableColumn: 'K (Min)', toleranceText: 'min' },
    { ...base, balloonNo: '29', dimensionName: 'TL (Ref)', dimensionType: 'LENGTH', tableColumn: 'TL', toleranceText: 'Ref' },
    { ...base, balloonNo: '34', dimensionName: 'No. of Holes L x Ød', dimensionType: 'DIAMETER', tableColumn: 'No. of Holes L x Ød', toleranceText: null },
    { ...base, balloonNo: '36', dimensionName: '90°', dimensionType: 'ANGLE', tableColumn: 'H', toleranceText: '±0.5' },   // wrongly tied to a column
    { ...base, balloonNo: '8', dimensionName: '8', dimensionType: 'LENGTH', tableColumn: null, toleranceText: null, appliesToSizes: ['8"'] },
  ]
  const v = pickVariant(table, { itemCode: 'BTA0090A007001' })
  expect(v?.size).toBe('2"')
  const res = resolveDrawing({ sizeTable: table, dimensions: dims as any, generalTolerance: 'As per ANSI B16.5' }, { variant: v, gauges: [] })
  const by = (b: string) => res.dimensions.find(d => d.balloonNo === b)!
  expect([by('19').upperLimit, by('19').lowerLimit]).toEqual(['152.0', '151.0'])
  expect([by('30').upperLimit, by('30').lowerLimit]).toEqual(['110.4', '109.4'])
  expect([by('24').limitType, by('24').lowerLimit]).toEqual(['MIN', '5.6'])
  expect(by('29').limitType).toBe('REF')
  expect([by('34').quantity, by('34').nominalValue]).toEqual([4, '19.0'])
  expect(by('36').nominalValue).toBe('90')                 // printed value wins over a mismatched column
  expect(res.dimensions.some(d => d.balloonNo === '8')).toBe(false)
  expect(res.itemCode).toBe('BTA0090A007001')
})

test('(Min) table header makes a one-sided limit', () => {
  const table = { isParametric: true, columns: ['SIZE', 'OD (Min)'], rows: [{ size: '2"', itemCode: null, values: [{ column: 'OD (Min)', value: '63.7' }] }] }
  const d = { balloonNo: '26', featureDescription: null, dimensionName: 'OD', dimensionType: 'DIAMETER', tableColumn: 'OD (Min)', nominalValue: null, toleranceText: null, limitType: 'NONE', appliesToSizes: [], quantity: 1, featureKind: 'EXTERNAL', unit: 'mm', gdtSymbol: null, datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null }
  const res = resolveDrawing({ sizeTable: table, dimensions: [d] as any, generalTolerance: null }, { variant: table.rows[0], gauges: [], defaults: { linear: '±0.5', angular: null } })
  expect([res.dimensions[0].limitType, res.dimensions[0].lowerLimit, res.dimensions[0].upperLimit]).toEqual(['MIN', '63.7', null])
})

test('default tolerance, holes, notes, PCD, size from item name', () => {
  const base = { featureDescription: null, nominalValue: null, tableColumn: null, toleranceText: null, limitType: null, appliesToSizes: [] as string[], quantity: 1, featureKind: null, unit: 'mm', gdtSymbol: null, datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null }
  const dims = [
    { ...base, balloonNo: '6', dimensionName: '3', dimensionType: 'LENGTH' },
    { ...base, balloonNo: '36', dimensionName: '90°', dimensionType: 'ANGLE' },
    { ...base, balloonNo: '25', dimensionName: 'PCD 120.6', dimensionType: 'DIAMETER', toleranceText: '±0.5' },
    { ...base, balloonNo: '34', dimensionName: 'No. of Holes 4 x Ø19', dimensionType: 'OTHER', nominalValue: '19' },
    { ...base, balloonNo: '38', dimensionName: 'Table A', dimensionType: 'OTHER' },
  ]
  const res = resolveDrawing({ sizeTable: { isParametric: false, columns: [], rows: [] }, dimensions: dims as any, generalTolerance: 'As per ANSI B16.5' },
    { variant: null, gauges: [], defaults: { linear: '±0.5', angular: '±1' } })
  const by = (b: string) => res.dimensions.find(d => d.balloonNo === b)!
  expect([by('6').toleranceSource, by('6').upperLimit, by('6').lowerLimit]).toEqual(['DEFAULT', '3.5', '2.5'])
  expect([by('36').upperLimit, by('36').lowerLimit]).toEqual(['91', '89'])
  expect(by('25').measuringInstrument).toContain('PCD')
  expect([by('34').dimensionType, by('34').featureKind]).toEqual(['DIAMETER', 'INTERNAL'])
  expect([by('38').limitType, by('38').measuringInstrument]).toEqual(['NOTE', 'Note — visual check'])
  expect(res.warnings.some(w => w.includes('no printed tolerance'))).toBe(false)

  const table = { isParametric: true, columns: ['SIZE', 'H'], rows: ['2"', '12"', '1/2"'].map(size => ({ size, itemCode: null, values: [{ column: 'H', value: '1' }] })) }
  expect(pickVariant(table, { itemName: 'WCB Equal Tee 2"' })?.size).toBe('2"')
  expect(pickVariant(table, { itemName: 'Equal Tee 12 inch' })?.size).toBe('12"')
  expect(pickVariant(table, { itemName: 'Tee 1/2in' })?.size).toBe('1/2"')
  expect(pickVariant(table, { itemName: 'tt' })).toBeNull()
})
