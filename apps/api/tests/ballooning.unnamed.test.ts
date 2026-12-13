import { describe, expect, test } from 'bun:test'
import { resolveDimension } from '@/services/drawingNormalize/resolve'

const resolve = (dimensionName: string) => resolveDimension({
  balloonNo: '12', featureDescription: null, dimensionName, dimensionType: 'LENGTH', tableColumn: null, nominalValue: null,
  toleranceText: null, limitType: null, appliesToSizes: [], quantity: 1, featureKind: null, unit: 'mm', gdtSymbol: null,
  datumReference: null, surfaceFinishRa: null, markedSpecial: false, measuringInstrument: null, notes: null,
}, { row: null, table: null, generalTolerance: null, gauges: [] })

describe('a balloon saved without a name', () => {
  test('gets no size from its balloon number', () => expect(resolve('Balloon 12').nominalValue).toBeNull())
  test('a named one still reads its size from the name', () => expect(Number(resolve('Length 120').nominalValue)).toBe(120))
})
