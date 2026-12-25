// Run: bun test tests/chatQuotesReading.test.ts — chat quotations step 3 (docs/chat-quotes.md): density by material
// name, stock size and input weight from the 3D model / the drawing, the AI reading → dimension rows with limits,
// and the engineer's corrections. Pure functions only (no database).
import { describe, test, expect } from 'bun:test'
import { densityOf } from '../src/modules/chatQuotes/materials'
import {
  TYPED_DENSITY, TYPED_STOCK, buildGeometry, finishedFromDrawing, finishedFromModel, mergeDimensions, readingFromExtraction,
  standardSize, stockFor, stockFromText, stockVolumeCm3, weightKg, canApproveByItself, type DimensionInput,
} from '../src/modules/chatQuotes/reading'
import type { AiExtractResult } from '../src/services/ai.service'
import type { ModelGeometry } from '../src/services/model3d'

const step = (x: number, y: number, z: number, diameters: number[] = []): ModelGeometry => ({
  format: 'STEP', partName: null, sizeMm: { x, y, z }, volumeCm3: null, diameters: diameters.map((mm) => ({ mm, faces: 1 })), notes: [],
})
const stl = (x: number, y: number, z: number, volumeCm3: number | null): ModelGeometry => ({
  format: 'STL', partName: null, sizeMm: { x, y, z }, volumeCm3, diameters: [], notes: [],
})

describe('density from the material as people type it', () => {
  const cases: [string, number][] = [
    ['EN8', 7.85], ['en-8d bright bar', 7.85], ['EN 24T', 7.85], ['EN19', 7.85], ['EN31', 7.85], ['C45', 7.85], ['MS', 7.85],
    ['Mild steel', 7.85], ['AISI 4140', 7.85], ['SS400', 7.85], ['20MnCr5', 7.85],
    ['SS 304L', 8.0], ['AISI316', 8.0], ['Stainless steel', 8.0], ['SS410', 7.75], ['17-4 PH', 7.8],
    ['Al 6061-T6', 2.7], ['AL6082', 2.7], ['HE30', 2.7], ['EN AW-6082', 2.7], ['Aluminum', 2.7], ['7075 T6', 2.81],
    ['Brass', 8.5], ['CuZn39Pb3', 8.5], ['Phosphor bronze', 8.8], ['Copper ETP', 8.96], ['Aluminium bronze', 7.7],
    ['Cast iron FG260', 7.2], ['EN-GJL-250', 7.2], ['SG iron 500/7', 7.1],
    ['Ti6Al4V', 4.43], ['Delrin', 1.41], ['Nylon 66', 1.14], ['PTFE', 2.2],
  ]
  for (const [text, density] of cases) {
    test(`"${text}" → ${density} g/cm³`, () => expect(densityOf(text)?.densityGcc).toBe(density))
  }
  test('an unknown or empty material has no density', () => {
    expect(densityOf('unobtainium')).toBeNull()
    expect(densityOf('')).toBeNull()
    expect(densityOf(null)).toBeNull()
  })
})

describe('stock from the finished size', () => {
  test('standard bar sizes round up; above 200 mm in 10 mm steps', () => {
    expect(standardSize(50)).toBe(50)
    expect(standardSize(52)).toBe(55)
    expect(standardSize(201)).toBe(210)
  })
  test('turned Ø48 × 115 → Ø50 bar × 120 (2 mm on the diameter, 5 mm facing and parting)', () => {
    expect(stockFor({ shape: 'ROUND', diaMm: 48, lengthMm: 115 })).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
  })
  test('turned Ø50 needs the next bar: Ø55', () => {
    expect(stockFor({ shape: 'ROUND', diaMm: 50, lengthMm: 115 })).toEqual({ shape: 'ROUND', diaMm: 55, lengthMm: 120 })
  })
  test('block 100 × 60 × 20 → 105 × 65 × 25 (3 mm on width and height, 5 mm on length)', () => {
    expect(stockFor({ shape: 'BLOCK', lengthMm: 20, widthMm: 100, heightMm: 60 })).toEqual({ shape: 'BLOCK', lengthMm: 105, widthMm: 65, heightMm: 25 })
  })
})

describe('input weight = stock volume × density', () => {
  test('Ø50 × 120 EN8 (7.85 g/cm³) = 235.62 cm³ → 1.850 kg (1.8496)', () => {
    const v = stockVolumeCm3({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    expect(v).toBeCloseTo(235.619, 3)
    expect(weightKg(v, 7.85)).toBe(1.85)
  })
  test('block 105 × 65 × 25 aluminium (2.7 g/cm³) = 170.625 cm³ → 0.461 kg', () => {
    const v = stockVolumeCm3({ shape: 'BLOCK', lengthMm: 105, widthMm: 65, heightMm: 25 })
    expect(v).toBeCloseTo(170.625, 3)
    expect(weightKg(v, 2.7)).toBe(0.461)
  })
})

describe('round or block from the 3D model', () => {
  test('STEP shaft 30 × 30 × 200 with a Ø30 face → round Ø30 × 200', () => {
    expect(finishedFromModel(step(30, 30, 200, [30, 8]), null)?.size).toEqual({ shape: 'ROUND', diaMm: 30, lengthMm: 200 })
  })
  test('STEP disc 100 × 100 × 20 with a Ø100 face → round Ø100 × 20 → stock Ø110 × 25', () => {
    const f = finishedFromModel(step(100, 20, 100, [100, 40]), null)!
    expect(f.size).toEqual({ shape: 'ROUND', diaMm: 100, lengthMm: 20 })
    expect(stockFor(f.size)).toEqual({ shape: 'ROUND', diaMm: 110, lengthMm: 25 })
  })
  test('STEP square bar 20 × 20 × 100 with only Ø6 holes → block', () => {
    expect(finishedFromModel(step(20, 20, 100, [6]), null)?.size.shape).toBe('BLOCK')
  })
  test('the drawing says turned → round even without a round face', () => {
    expect(finishedFromModel(step(20, 20, 100), 'TURNED')?.size.shape).toBe('ROUND')
  })
  test('the drawing says milled → block', () => {
    expect(finishedFromModel(step(30, 30, 200, [30]), 'PRISMATIC')?.size.shape).toBe('BLOCK')
  })
  test('STL 50 × 50 × 120 filling 77 % of its box → round (a cylinder fills π/4)', () => {
    expect(finishedFromModel(stl(50, 50, 120, 230), null)?.size).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
  })
  test('STL 50 × 50 × 120 filling 97 % of its box → block', () => {
    expect(finishedFromModel(stl(50, 50, 120, 290), null)?.size.shape).toBe('BLOCK')
  })
  test('no two equal sizes → block; a flat model → nothing', () => {
    expect(finishedFromModel(step(40, 60, 120, [10]), null)?.size).toEqual({ shape: 'BLOCK', lengthMm: 120, widthMm: 60, heightMm: 40 })
    expect(finishedFromModel(stl(0, 60, 120, null), null)).toBeNull()
  })
})

describe('stock without a model', () => {
  test('the overall sizes on the drawing', () => {
    const part = { partType: 'TURNED' as const, maxDiameterMm: 48, overallLengthMm: 115, overallWidthMm: null, overallHeightMm: null }
    expect(finishedFromDrawing(part)).toEqual({ shape: 'ROUND', diaMm: 48, lengthMm: 115 })
    expect(finishedFromDrawing({ ...part, partType: 'PRISMATIC', maxDiameterMm: null, overallWidthMm: 60, overallHeightMm: 20 }))
      .toEqual({ shape: 'BLOCK', lengthMm: 115, widthMm: 60, heightMm: 20 })
    expect(finishedFromDrawing({ ...part, maxDiameterMm: null })).toBeNull()
  })
  test('the stock suggestion as people write it', () => {
    expect(stockFromText('Ø50 x 120', null)).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    expect(stockFromText('EN8 bright bar Ø55 x 125 long', null)).toEqual({ shape: 'ROUND', diaMm: 55, lengthMm: 125 })
    expect(stockFromText('Al 6061 Ø50 × 120 mm', null)).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    expect(stockFromText('Dia 40, length 85', null)).toEqual({ shape: 'ROUND', diaMm: 40, lengthMm: 85 })
    expect(stockFromText('Block 100 x 80 x 30', null)).toEqual({ shape: 'BLOCK', lengthMm: 100, widthMm: 80, heightMm: 30 })
    expect(stockFromText('2" dia x 6" long', null)).toEqual({ shape: 'ROUND', diaMm: 50.8, lengthMm: 152.4 })
  })
  test('two bare numbers are a bar only for a turned part', () => {
    expect(stockFromText('50 x 120', null)).toBeNull()
    expect(stockFromText('50 x 120', 'TURNED')).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
  })
  test('castings, forgings, hex bar and words are not a stock size', () => {
    expect(stockFromText('Casting as per IS 210', null)).toBeNull()
    expect(stockFromText('Forging', null)).toBeNull()
    expect(stockFromText('Hex 24 A/F x 50', null)).toBeNull()
    expect(stockFromText('bar stock', null)).toBeNull()
  })
})

describe('geometry: stock, density and weights with their reasons', () => {
  const en8 = { text: 'EN8', from: 'request' as const }
  test('from the STEP model and the requester\'s EN8', () => {
    const g = buildGeometry({ model: step(48, 48, 115, [48]), prev: null, partType: null, material: en8 })
    expect(g.stock).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    expect(g.densityGcc).toBe(7.85)
    expect(g.inputWeightKg).toBe(1.85)
    expect(g.partWeightKg).toBeNull()
    expect(g.notes.some((n) => n.startsWith('Stock: from the 3D model'))).toBe(true)
    expect(g.notes.some((n) => n.includes('7.85 g/cm³') && n.includes('"EN8"'))).toBe(true)
  })
  test('the finished weight from an STL volume', () => {
    const g = buildGeometry({ model: stl(50, 50, 120, 200), prev: null, partType: 'TURNED', material: en8 })
    expect(g.partWeightKg).toBe(1.57)
  })
  test('a typed stock stays when the model is measured again; null goes back to automatic', () => {
    const typed = buildGeometry({ model: null, prev: null, partType: null, material: en8, typed: { stock: { shape: 'ROUND', diaMm: 60, lengthMm: 130 } } })
    expect(typed.notes).toContain(TYPED_STOCK)
    const again = buildGeometry({ model: step(48, 48, 115, [48]), prev: typed, partType: null, material: en8 })
    expect(again.stock).toEqual({ shape: 'ROUND', diaMm: 60, lengthMm: 130 })
    const auto = buildGeometry({ model: step(48, 48, 115, [48]), prev: typed, partType: null, material: en8, typed: { stock: null } })
    expect(auto.stock).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
  })
  test('the drawing sizes are kept on later recalculations, until a model arrives', () => {
    const first = buildGeometry({ model: null, prev: null, partType: 'TURNED', material: en8, drawingSize: { shape: 'ROUND', diaMm: 48, lengthMm: 115 } })
    expect(first.stock).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    const later = buildGeometry({ model: null, prev: first, partType: 'TURNED', material: en8, stockText: 'Ø60 x 200' })
    expect(later.stock).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    const model = buildGeometry({ model: step(38, 38, 95, [38]), prev: later, partType: 'TURNED', material: en8 })
    expect(model.stock).toEqual({ shape: 'ROUND', diaMm: 40, lengthMm: 100 })
  })
  test('the stock suggestion when nothing else is known', () => {
    const g = buildGeometry({ model: null, prev: null, partType: null, material: en8, stockText: 'Ø50 x 120' })
    expect(g.stock).toEqual({ shape: 'ROUND', diaMm: 50, lengthMm: 120 })
    expect(g.inputWeightKg).toBe(1.85)
  })
  test('an unknown material gives no weight but says so; a typed density fills it', () => {
    const g = buildGeometry({ model: null, prev: null, partType: null, material: { text: 'Hastelloy', from: 'drawing' }, stockText: 'Ø50 x 120' })
    expect(g.densityGcc).toBeNull()
    expect(g.inputWeightKg).toBeNull()
    expect(g.notes.some((n) => n.includes('"Hastelloy" is not in the list'))).toBe(true)
    const typed = buildGeometry({ model: null, prev: g, partType: null, material: { text: 'Hastelloy', from: 'drawing' }, stockText: 'Ø50 x 120', typed: { densityGcc: 8.89 } })
    expect(typed.notes).toContain(TYPED_DENSITY)
    expect(typed.inputWeightKg).toBe(weightKg(stockVolumeCm3({ shape: 'ROUND', diaMm: 50, lengthMm: 120 }), 8.89))
  })
  test('no model and nothing on the drawing: asks for the stock size', () => {
    const g = buildGeometry({ model: null, prev: null, partType: null, material: null })
    expect(g.stock).toBeNull()
    expect(g.inputWeightKg).toBeNull()
    expect(g.notes.some((n) => n.includes('type the stock size'))).toBe(true)
  })
})

const dim = (over: Partial<AiExtractResult['dimensions'][number]>): AiExtractResult['dimensions'][number] => ({
  balloonNo: null, calloutAt: null, featureDescription: null, dimensionName: '', dimensionType: 'LENGTH', tableColumn: null, nominalValue: null,
  toleranceText: null, limitType: 'BILATERAL', appliesToSizes: [], quantity: 1, featureKind: 'EXTERNAL', unit: 'mm', gdtSymbol: null,
  datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null, ...over,
})
const extraction = (dimensions: AiExtractResult['dimensions']): AiExtractResult => ({
  titleBlock: { drawingNo: 'SH-101', documentNo: null, partNumber: null, title: 'Shaft', revision: 'B', customer: null, company: null, drawnBy: null, checkedBy: null, approvedBy: null, issueDate: null, issueNo: null, scale: null },
  part: { partType: 'TURNED', description: 'Drive shaft', material: 'EN8D', heatTreatment: null, surfaceTreatment: null, generalTolerance: 'ISO 2768-m', generalSurfaceFinish: null, maxDiameterMm: 48, overallLengthMm: 115, overallWidthMm: null, overallHeightMm: null, stockSuggestion: 'Ø50 x 120', estimatedWeightKg: null },
  sizeTable: { isParametric: false, columns: [], rows: [] },
  unit: 'mm', dimensions, notes: ['Remove all burrs'], warnings: [], pageCount: 1,
})

describe('the AI reading → dimension rows with limits', () => {
  const x = extraction([
    dim({ balloonNo: '1', dimensionName: 'Ø25 h6', dimensionType: 'DIAMETER', nominalValue: '25', toleranceText: 'h6' }),
    dim({ balloonNo: '2', dimensionName: '40', nominalValue: '40', toleranceText: '±0.1' }),
    dim({ balloonNo: '3', dimensionName: '100', nominalValue: '100', limitType: 'NONE' }),
  ])
  const r = readingFromExtraction(x, { partNo: null, partName: 'Shaft' }, new Date('2026-12-25T10:00:00Z'))
  test('title block, part and notes', () => {
    expect(r).toMatchObject({ source: 'AI', reusedFrom: null, partType: 'TURNED', drawingNo: 'SH-101', drawingRevision: 'B', material: 'EN8D', stockSuggestion: 'Ø50 x 120', generalTolerance: 'ISO 2768-m', notes: ['Remove all burrs'], readAt: '2026-12-25T10:00:00.000Z' })
  })
  test('rows D1, D2, D3 with limits worked out in code (fit, ±, general tolerance)', () => {
    expect(r.dimensions.map((d) => d.ref)).toEqual(['D1', 'D2', 'D3'])
    expect(r.dimensions[0]).toMatchObject({ upperLimit: '25.000', lowerLimit: '24.987', isCritical: true })
    expect(r.dimensions[1]).toMatchObject({ upperLimit: '40.1', lowerLimit: '39.9' })
    expect(r.dimensions[2]).toMatchObject({ upperLimit: '100.3', lowerLimit: '99.7' })
  })
})

describe('the engineer\'s corrections', () => {
  const before = readingFromExtraction(extraction([
    dim({ balloonNo: '1', dimensionName: 'Ø25 h6', dimensionType: 'DIAMETER', nominalValue: '25', toleranceText: 'h6' }),
    dim({ balloonNo: '2', dimensionName: '40', nominalValue: '40', toleranceText: '±0.1' }),
  ]), { partNo: null, partName: 'Shaft' }).dimensions
  const asInput = (d: (typeof before)[number]): DimensionInput => ({ ...d })

  test('an untouched row keeps its limits; a re-numbered one too', () => {
    const { dimensions } = mergeDimensions(before, [asInput(before[0]), { ...asInput(before[1]), balloonNo: '7' }], 'ISO 2768-m')
    expect(dimensions[0]).toEqual(before[0])
    expect(dimensions[1]).toMatchObject({ ref: 'D2', balloonNo: '7', upperLimit: '40.1', lowerLimit: '39.9' })
  })
  test('a changed tolerance is worked out again', () => {
    const { dimensions } = mergeDimensions(before, [asInput(before[0]), { ...asInput(before[1]), toleranceText: '+0.2/-0.1' }], 'ISO 2768-m')
    expect(dimensions[1]).toMatchObject({ ref: 'D2', upperLimit: '40.2', lowerLimit: '39.9' })
  })
  test('a new row gets the next ref and its limits; a removed row is gone', () => {
    const added: DimensionInput = { dimensionName: 'Ø30', dimensionType: 'DIAMETER', nominalValue: '30', toleranceText: '±0.05', unit: 'mm', quantity: 1, isCritical: false }
    const { dimensions } = mergeDimensions(before, [asInput(before[1]), added], 'ISO 2768-m')
    expect(dimensions.map((d) => d.ref)).toEqual(['D2', 'D3'])
    expect(dimensions[1]).toMatchObject({ nominalValue: '30', upperLimit: '30.05', lowerLimit: '29.95' })
  })
  test('limits typed by hand stay when the tolerance gives none', () => {
    const added: DimensionInput = { dimensionName: 'Groove', dimensionType: 'OTHER', unit: 'mm', quantity: 1, isCritical: false, upperLimit: '3.1', lowerLimit: '3.0' }
    const { dimensions } = mergeDimensions([], [added], null)
    expect(dimensions[0]).toMatchObject({ ref: 'D1', upperLimit: '3.1', lowerLimit: '3.0' })
  })
  test('the same ref twice: the second row becomes a new one', () => {
    const { dimensions } = mergeDimensions(before, [asInput(before[0]), asInput(before[0])], null)
    expect(dimensions.map((d) => d.ref)).toEqual(['D1', 'D3'])
  })
})

describe('the automatic chain: a drawing read by itself is approved by itself only when it can be planned', () => {
  const reading = (dims: number) => ({
    source: 'AI' as const, reusedFrom: null, partType: null, partDescription: null, drawingNo: null, drawingRevision: null, material: null,
    stockSuggestion: null, generalTolerance: null, notes: [], warnings: [], readAt: '2026-12-25T08:14:00Z',
    dimensions: Array.from({ length: dims }, (_, i) => ({ ref: `D${i + 1}` }) as never),
  })
  test('dimensions read → goes on by itself', () => {
    expect(canApproveByItself({ reading: reading(12), geometry: null })).toBe(true)
  })
  test('no dimensions but a measured 3D model → goes on by itself', () => {
    expect(canApproveByItself({ reading: reading(0), geometry: { model: step(50, 50, 120), stock: null, densityGcc: 7.85, inputWeightKg: null, partWeightKg: null, notes: [] } })).toBe(true)
  })
  test('nothing to plan from, or no reading → waits for the engineer', () => {
    expect(canApproveByItself({ reading: reading(0), geometry: null })).toBe(false)
    expect(canApproveByItself({ reading: null, geometry: null })).toBe(false)
  })
})