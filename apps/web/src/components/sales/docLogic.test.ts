import { describe, expect, it } from 'bun:test'
import { daysLeft, portalSummary, quotationPrimary } from './docLogic'

describe('quotationPrimary', () => {
  it('sends a draft that has lines', () => expect(quotationPrimary('DRAFT', 2, 0)).toEqual({ key: 'send', label: 'Send to customer', disabled: false }))
  it('disables when blockers exist', () => expect(quotationPrimary('SENT', 1, 2).disabled).toBe(true))
  it('has no main action on an empty draft or a closed quotation', () => {
    expect(quotationPrimary('DRAFT', 0, 0).key).toBe('none')
    expect(quotationPrimary('ACCEPTED', 3, 0).key).toBe('none')
  })
})

describe('portalSummary', () => {
  it('counts open, pending pieces and late orders', () => {
    const s = portalSummary([
      { status: 'OPEN', totalQty: 10, dispatchedQty: 4, deliveryDate: '2026-01-01' },
      { status: 'CLOSED', totalQty: 5, dispatchedQty: 5 },
      { status: 'OPEN', totalQty: 3, dispatchedQty: 0, deliveryDate: '2099-01-01' },
    ], new Date('2026-06-01'))
    expect(s).toEqual({ orders: 3, open: 2, pending: 9, late: 1 })
  })
})

describe('daysLeft', () => {
  it('is null without a date and negative when past', () => {
    expect(daysLeft(null)).toBeNull()
    expect(daysLeft('2026-01-01', new Date('2026-01-10'))!).toBeLessThan(0)
    expect(daysLeft('2026-01-11', new Date('2026-01-10'))).toBe(2)
  })
})
