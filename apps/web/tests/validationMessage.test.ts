import { describe, expect, it } from 'bun:test'
import { explainValidation, fieldLabel } from '../src/lib/api'

describe('server form errors in toasts', () => {
  it('labels fields', () => {
    expect(fieldLabel('gstNumber')).toBe('GST number')
    expect(fieldLabel('creditTermsDays')).toBe('Credit terms days')
    expect(fieldLabel('items.0.qtyReceived')).toBe('Line 1 · Qty received')
  })

  it('replaces "Validation failed" with the field problems', () => {
    const data = { message: 'Validation failed', errors: [{ field: 'gstNumber', message: 'This GST number has a typo' }] }
    explainValidation(422, data)
    expect(data.message).toBe('GST number: This GST number has a typo')
  })

  it('leaves other errors alone', () => {
    const a = { message: 'Customer code already exists' }
    explainValidation(409, a)
    expect(a.message).toBe('Customer code already exists')
    const b = { message: 'Validation failed', errors: [] }
    explainValidation(422, b)
    expect(b.message).toBe('Validation failed')
  })
})
