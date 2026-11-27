// Run: bun test   (from apps/api) — checks the tolerance / limit arithmetic the AI never does itself
import { test, expect } from 'bun:test'
import { isoFit, iso2768, iso2768Class, iso2768Angle, titleBlockTolerance, parseTolerance, resolveDrawing, pickVariant, machiningTarget } from '../src/services/drawingNormalize'

const r3 = (f: { upper: number; lower: number } | null) => f && { upper: +f.upper.toFixed(3), lower: +f.lower.toFixed(3) }

test('ISO 286 fits', () => {
  expect(r3(isoFit('h6', 25))).toEqual({ upper: 0, lower: -0.013 })
  expect(r3(isoFit('H7', 25))).toEqual({ upper: 0.021, lower: 0 })
  expect(r3(isoFit('g6', 40))).toEqual({ upper: -0.009, lower: -0.025 })
  expect(r3(isoFit('f7', 50))).toEqual({ upper: -0.025, lower: -0.05 })
  expect(r3(isoFit('k6', 12))).toEqual({ upper: 0.012, lower: 0.001 })
  expect(r3(isoFit('p6', 20))).toEqual({ upper: 0.035, lower: 0.022 })
  expect(r3(isoFit('F8', 30))).toEqual({ upper: 0.053, lower: 0.02 })
  expect(r3(isoFit('K7', 30))).toEqual({ upper: 0.006, lower: -0.015 })   // hole Δ rule (ISO 286-1)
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

// Values from the ISO 286-1 / ISO 2768-1 tables (Ø40 = the 30–50 mm step)
test('ISO 286: holes with the Δ rule, r / s shafts, coarse grades', () => {
  expect(r3(isoFit('K6', 40))).toEqual({ upper: 0.003, lower: -0.013 })
  expect(r3(isoFit('K8', 40))).toEqual({ upper: 0.012, lower: -0.027 })
  expect(r3(isoFit('M7', 40))).toEqual({ upper: 0, lower: -0.025 })
  expect(r3(isoFit('M8', 40))).toEqual({ upper: 0.005, lower: -0.034 })
  expect(r3(isoFit('N7', 40))).toEqual({ upper: -0.008, lower: -0.033 })
  expect(r3(isoFit('N8', 40))).toEqual({ upper: -0.003, lower: -0.042 })
  expect(r3(isoFit('P7', 40))).toEqual({ upper: -0.017, lower: -0.042 })
  expect(r3(isoFit('P8', 40))).toEqual({ upper: -0.026, lower: -0.065 })
  expect(r3(isoFit('R7', 40))).toEqual({ upper: -0.025, lower: -0.05 })
  expect(r3(isoFit('S7', 40))).toEqual({ upper: -0.034, lower: -0.059 })
  expect(r3(isoFit('r6', 40))).toEqual({ upper: 0.05, lower: 0.034 })
  expect(r3(isoFit('s6', 40))).toEqual({ upper: 0.059, lower: 0.043 })
  expect(r3(isoFit('s6', 70))).toEqual({ upper: 0.078, lower: 0.059 })     // 65–80 step of s
  expect(r3(isoFit('h12', 40))).toEqual({ upper: 0, lower: -0.25 })
  expect(r3(isoFit('H14', 40))).toEqual({ upper: 0.62, lower: 0 })
  expect(isoFit('js4', 40)).toEqual({ upper: 0.0035, lower: -0.0035 })        // IT4 = 7 µm → ±3.5 µm
  expect(isoFit('K9', 40)).toBeNull()
})

test('general tolerance notes: ISO 2768, IS 2102, DIN 7168', () => {
  expect(iso2768Class('ISO 2768-mK')).toBe('m')
  expect(iso2768Class('GENERAL TOLERANCES AS PER ISO 2768-fH')).toBe('f')
  expect(iso2768Class('ISO 2768-1 m')).toBe('m')
  expect(iso2768Class('IS:2102 (m)')).toBe('m')
  expect(iso2768Class('IS 2102 medium')).toBe('m')
  expect(iso2768Class('ISO 2768 COARSE')).toBe('c')
  expect(iso2768Class('DIN 7168-g')).toBe('c')
  expect(iso2768Class('As per ANSI B16.5')).toBeNull()
  expect(iso2768Angle('m', null)).toBe(0.5)
  expect(iso2768Angle('c', 5)).toBe(1.5)
})

test('title-block tolerances by decimal places', () => {
  const note = 'UNLESS OTHERWISE SPECIFIED: X ±0.5  X.X ±0.2  X.XX ±0.05  ANGLES ±0.5°'
  expect(titleBlockTolerance(note, 'LENGTH', 0)).toBe(0.5)
  expect(titleBlockTolerance(note, 'LENGTH', 1)).toBe(0.2)
  expect(titleBlockTolerance(note, 'DIAMETER', 2)).toBe(0.05)
  expect(titleBlockTolerance(note, 'ANGLE', 0)).toBe(0.5)
  expect(titleBlockTolerance('.X ±0.2 .XX ±0.05 .XXX ±0.010', 'LENGTH', 3)).toBe(0.01)
  expect(titleBlockTolerance('0 DEC ±0.5, 1 DEC ±0.1', 'LENGTH', 1)).toBe(0.1)
  expect(titleBlockTolerance('GENERAL TOLERANCE ±0.1', 'LENGTH', 2)).toBe(0.1)
  expect(titleBlockTolerance('ISO 2768-m', 'LENGTH', 0)).toBeNull()
  expect(titleBlockTolerance('MAX ±0.1 RUNOUT', 'LENGTH', 0)).toBeNull()
})

test('a drawing with a title-block tolerance table and an angle', () => {
  const base = { featureDescription: null, tableColumn: null, toleranceText: null, limitType: null, appliesToSizes: [] as string[], quantity: 1, featureKind: null, unit: 'mm', gdtSymbol: null, datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null }
  const dims = [
    { ...base, balloonNo: '1', dimensionName: '120', dimensionType: 'LENGTH', nominalValue: '120' },
    { ...base, balloonNo: '2', dimensionName: '45.50', dimensionType: 'LENGTH', nominalValue: '45.50' },
    { ...base, balloonNo: '3', dimensionName: '30°', dimensionType: 'ANGLE', nominalValue: '30' },
  ]
  const res = resolveDrawing({ sizeTable: { isParametric: false, columns: [], rows: [] }, dimensions: dims as any, generalTolerance: 'X ±0.5 X.XX ±0.05 ANGLES ±1°' }, { variant: null, gauges: [] })
  const by = (b: string) => res.dimensions.find(d => d.balloonNo === b)!
  expect([by('1').toleranceSource, by('1').upperLimit, by('1').lowerLimit]).toEqual(['TITLE_BLOCK', '120.5', '119.5'])
  expect([by('2').upperLimit, by('2').lowerLimit]).toEqual(['45.55', '45.45'])
  expect([by('3').upperLimit, by('3').lowerLimit]).toEqual(['31.00', '29.00'])
})

test('inch title block with the ± drawn as a symbol (PI-1729): .XX .02 .XXX .005 ANGLES 1', () => {
  const note = 'INTERPRET DIM AND TOLERANCES PER BREAK EDGES .005-.015 RADIUS OR CHAMFER .XX .02 .XXX .005 ANGLES 1'
  expect(titleBlockTolerance(note, 'DIAMETER', 2)).toBe(0.02)
  expect(titleBlockTolerance(note, 'LENGTH', 3)).toBe(0.005)
  expect(titleBlockTolerance(note, 'ANGLE', 0)).toBe(1)
  // Not a title-block table: counts and angles in callouts never match
  expect(titleBlockTolerance('2X 45° 6X 60°', 'LENGTH', 0)).toBeNull()
  expect(titleBlockTolerance('SHAFT 2X 12.5', 'LENGTH', 1)).toBeNull()
})

test('PI-1729 inch drawing: leading-point sizes, limits in the callout, stacked limits, instruments in mm', () => {
  const note = 'INTERPRET DIM AND TOLERANCES PER BREAK EDGES .005-.015 RADIUS OR CHAMFER .XX .02 .XXX .005 ANGLES 1'
  const base = { featureDescription: null, tableColumn: null, toleranceText: null, limitType: null, appliesToSizes: [] as string[], quantity: 1, featureKind: null, unit: 'inch', gdtSymbol: null, datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null }
  const dims = [
    { ...base, balloonNo: '1', dimensionName: '6X Ø.250', dimensionType: 'DIAMETER', nominalValue: '.250', toleranceText: '.25' },
    { ...base, balloonNo: '2', dimensionName: '.62', dimensionType: 'LENGTH', nominalValue: null },
    { ...base, balloonNo: '3', dimensionName: 'R.06 MAX', dimensionType: 'RADIUS', nominalValue: null, toleranceText: 'MAX' },
    { ...base, balloonNo: '4', dimensionName: 'Ø4.804-4.808', dimensionType: 'DIAMETER', nominalValue: '4.804', toleranceText: '.88' },
    { ...base, balloonNo: '5', dimensionName: 'Ø6.9980', dimensionType: 'DIAMETER', nominalValue: '6.9980', toleranceText: null },
    { ...base, balloonNo: '6', dimensionName: 'Ø6.9955', dimensionType: 'DIAMETER', nominalValue: '6.9955', toleranceText: null },
    { ...base, balloonNo: '7', dimensionName: 'Ø4.93', dimensionType: 'DIAMETER', nominalValue: '4.93', featureKind: 'EXTERNAL' },
  ]
  const res = resolveDrawing({ sizeTable: { isParametric: false, columns: [], rows: [] }, dimensions: dims as any, generalTolerance: note },
    { variant: null, gauges: [], defaults: { linear: '+0.3/-0.4', angular: null } })
  const by = (b: string) => res.dimensions.find(d => d.balloonNo === b)!
  // .250 is a quarter inch, not 250
  expect([by('1').upperLimit, by('1').lowerLimit]).toEqual(['0.255', '0.245'])
  expect([by('2').nominalValue, by('2').upperLimit, by('2').lowerLimit]).toEqual(['.62', '0.64', '0.60'])
  expect([by('3').nominalValue, by('3').limitType, by('3').upperLimit]).toEqual(['.06', 'MAX', '0.06'])
  // The limits printed in the callout win over a stray number read beside it
  expect([by('4').upperLimit, by('4').lowerLimit, by('4').toleranceSource]).toEqual(['4.808', '4.804', 'DRAWING'])
  // 6.9980 over 6.9955: one size — no made-up default tolerance on either row
  for (const b of ['5', '6']) expect([by(b).upperLimit, by(b).lowerLimit, by(b).toleranceSource]).toEqual(['6.9980', '6.9955', 'DRAWING'])
  expect(res.warnings.some(w => w.includes('Balloons 5 and 6'))).toBe(true)
  // Ø4.93" = 125 mm: a 125-150 micrometer, not 0-25
  expect(by('7').measuringInstrument).not.toContain('0-25 mm')
})

test('limits and deviations with a leading decimal point', () => {
  expect(parseTolerance('±.005')).toMatchObject({ plus: 0.005, minus: -0.005 })
  expect(parseTolerance('+.002/-.001')).toMatchObject({ plus: 0.002, minus: -0.001 })
  expect(parseTolerance('.250/.245')).toMatchObject({ upperAbs: 0.25, lowerAbs: 0.245 })
  expect(parseTolerance(null, 'Ø.245-.250')).toMatchObject({ upperAbs: 0.25, lowerAbs: 0.245 })
  // Threads are not limits
  expect(parseTolerance(null, '5/16-18 UNC-2B')?.upperAbs).toBeUndefined()
})
