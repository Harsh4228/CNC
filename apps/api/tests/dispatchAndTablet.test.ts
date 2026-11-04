// Run: bun test tests/dispatchAndTablet.test.ts   (from apps/api)
// Sales order status follows the work; a partial dispatch keeps the rest in stock; a tablet PIN is real and limited.
import { test, expect, describe } from 'bun:test'
import { nextSoStatus } from '../src/modules/sales/salesOrderStatus'
import { dispatchSplit } from '../src/modules/dispatch/dispatchSplit'
import { createDispatchNoteSchema } from '../src/modules/dispatch/dispatch.validation'
import { tabletLoginSchema } from '../src/modules/auth/auth.validation'
import { tabletPinSchema } from '../src/utils/validation'
import { SECRET_KEYS } from '../src/utils/visibility'

const UUID = '11111111-1111-4111-8111-111111111111'
const so = (over: Partial<Parameters<typeof nextSoStatus>[0]>) => nextSoStatus({
  current: 'OPEN', lines: [{ qty: 10, dispatched: 0 }], workStarted: false, anyDispatchNotInvoiced: false, ...over,
})

describe('sales order status', () => {
  test('nothing started: open', () => expect(so({})).toBe('OPEN'))
  test('a work order released: in progress', () => expect(so({ workStarted: true })).toBe('IN_PROGRESS'))
  test('part dispatched: still in progress', () => {
    expect(so({ lines: [{ qty: 10, dispatched: 4 }], anyDispatchNotInvoiced: true })).toBe('IN_PROGRESS')
  })
  test('all dispatched, invoice missing: dispatched', () => {
    expect(so({ lines: [{ qty: 10, dispatched: 10 }], anyDispatchNotInvoiced: true })).toBe('DISPATCHED')
  })
  test('all dispatched and invoiced: invoiced', () => {
    expect(so({ lines: [{ qty: 10, dispatched: 10 }] })).toBe('INVOICED')
  })
  test('cancelling the invoice moves it back', () => {
    expect(so({ current: 'INVOICED', lines: [{ qty: 10, dispatched: 10 }], anyDispatchNotInvoiced: true })).toBe('DISPATCHED')
  })
  test('every line counts', () => {
    expect(so({ lines: [{ qty: 10, dispatched: 10 }, { qty: 5, dispatched: 0 }], anyDispatchNotInvoiced: true })).toBe('IN_PROGRESS')
  })
  test('cancelled and closed are final', () => {
    expect(so({ current: 'CANCELLED', workStarted: true })).toBe('CANCELLED')
    expect(so({ current: 'CLOSED', lines: [{ qty: 10, dispatched: 10 }] })).toBe('CLOSED')
  })
  test('an order with no lines is not dispatched', () => expect(so({ lines: [] })).toBe('OPEN'))
})

describe('dispatch', () => {
  test('a partial dispatch leaves the rest', () => {
    expect(dispatchSplit(50, 20)).toBe(30)
    expect(dispatchSplit(50, 50)).toBe(0)
    expect(dispatchSplit(1.5, 0.5)).toBe(1)
  })
  test('a note needs at least one line', () => {
    expect(createDispatchNoteSchema.safeParse({ soId: UUID }).success).toBe(false)
    expect(createDispatchNoteSchema.safeParse({ soId: UUID, items: [] }).success).toBe(false)
    expect(createDispatchNoteSchema.safeParse({ soId: UUID, items: [{ soItemId: UUID, finishedGoodsId: UUID, qty: 5 }] }).success).toBe(true)
  })
})

describe('tablet PIN', () => {
  const login = { machineId: UUID, machinePin: '4821', employeeId: UUID, operatorPin: '739201' }
  test('a proper login passes', () => expect(tabletLoginSchema.safeParse(login).success).toBe(true))
  test('a missing or malformed PIN is refused before any lookup', () => {
    expect(tabletLoginSchema.safeParse({ ...login, machinePin: '' }).success).toBe(false)
    expect(tabletLoginSchema.safeParse({ ...login, operatorPin: 123456 }).success).toBe(false)
    expect(tabletLoginSchema.safeParse({ ...login, operatorPin: '12' }).success).toBe(false)
    expect(tabletLoginSchema.safeParse({ ...login, employeeId: 'x' }).success).toBe(false)
  })
  test('setting: digits only, or null to remove', () => {
    expect(tabletPinSchema.safeParse({ pin: '4821' }).success).toBe(true)
    expect(tabletPinSchema.safeParse({ pin: null }).success).toBe(true)
    expect(tabletPinSchema.safeParse({ pin: '12a4' }).success).toBe(false)
    expect(tabletPinSchema.safeParse({ pin: '1234567' }).success).toBe(false)
  })
  test('the stored PIN never leaves the API', () => expect(SECRET_KEYS as readonly string[]).toContain('tabletPin'))
})
