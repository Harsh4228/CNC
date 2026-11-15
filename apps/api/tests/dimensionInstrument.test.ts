// A person's own instrument (from their inspection report) beats the rule's suggestion
import { test, expect } from 'bun:test'
import { keepTypedInstrument } from '../src/modules/engineering/dimensionInstrument'

const ruled = { measuringInstrument: 'Vernier caliper 0-300 mm', gaugeId: 'g-1', upperLimit: '177.749' }

test('typed instrument is kept; the gauge match made for the rule instrument is dropped', () => {
  expect(keepTypedInstrument(ruled, 'Micrometer')).toEqual({ measuringInstrument: 'Micrometer', gaugeId: null, upperLimit: '177.749' })
})

test('nothing typed (or the same) → the rule result stays as it is', () => {
  expect(keepTypedInstrument(ruled, null)).toBe(ruled)
  expect(keepTypedInstrument(ruled, '  ')).toBe(ruled)
  expect(keepTypedInstrument(ruled, 'Vernier caliper 0-300 mm')).toBe(ruled)
})
