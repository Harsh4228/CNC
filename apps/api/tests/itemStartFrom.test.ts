// Run: bun test tests/itemStartFrom.test.ts   (from apps/api)
// How an item starts decides what is issued before release and what a quote charges; setup can have its own rate.
import { test, expect, describe } from 'bun:test'
import { barNeedForWorkOrder, normaliseStartFrom } from '../src/modules/master/itemStart'
import { stepMachineCost } from '../src/modules/sales/stepMachineCost'
import { setMachineTypeRateSchema } from '../src/modules/master/master.validation'

describe('starts from', () => {
  test('a job-work item is always the customer\'s part, with no purchase price', () => {
    expect(normaliseStartFrom('JOB_WORK', 'BAR', '100')).toEqual({ startFrom: 'CUSTOMER', boughtPricePerPiece: null })
    expect(normaliseStartFrom('JOB_WORK', null, null)).toEqual({ startFrom: 'CUSTOMER', boughtPricePerPiece: null })
  })
  test('an in-house item is never the customer\'s part', () => {
    expect(normaliseStartFrom('IN_HOUSE', 'CUSTOMER', null).startFrom).toBeNull()
  })
  test('only a bought part keeps a purchase price', () => {
    expect(normaliseStartFrom('IN_HOUSE', 'BOUGHT', '850')).toEqual({ startFrom: 'BOUGHT', boughtPricePerPiece: '850' })
    expect(normaliseStartFrom('IN_HOUSE', 'BAR', '850').boughtPricePerPiece).toBeNull()
  })
  test('not set stays not set: nothing changes for items nobody has decided', () => {
    expect(normaliseStartFrom('IN_HOUSE', null, null)).toEqual({ startFrom: null, boughtPricePerPiece: null })
    expect(normaliseStartFrom('IN_HOUSE', undefined, undefined)).toEqual({ startFrom: null, boughtPricePerPiece: null })
  })
})

describe('bar a work order needs', () => {
  test('kg: input weight × quantity', () => {
    expect(barNeedForWorkOrder('KG', 14, 100)).toBe(1400)
    expect(barNeedForWorkOrder('kg', 0.62, 3)).toBe(1.86)
  })
  test('a cut piece kept in pieces: one per part', () => {
    expect(barNeedForWorkOrder('PCS', 5.5, 50)).toBe(50)
  })
  test('it says so when it cannot be worked out', () => {
    expect(barNeedForWorkOrder('KG', null, 100)).toBeNull()
    expect(barNeedForWorkOrder('KG', 0, 100)).toBeNull()
    expect(barNeedForWorkOrder('LTR', 2, 100)).toBeNull()
    expect(barNeedForWorkOrder(null, 2, 100)).toBeNull()
  })
})

describe('machine cost of a step', () => {
  const step = { setupMin: 30, cycleMin: 5, loadUnloadMin: 1, rate: 600, lotSize: 100 }
  test('setup is not in the piece cost; its cost once is given for information', () => {
    expect(stepMachineCost(step)).toEqual({ setupCost: 0, setupInfo: 300, cycleCost: 60 })
  })
  test('a setup rate changes only the setup information', () => {
    expect(stepMachineCost({ ...step, setupRate: 400 })).toEqual({ setupCost: 0, setupInfo: 200, cycleCost: 60 })
  })
  test('time per piece = cycle + load + unload + measuring', () => {
    expect(stepMachineCost({ ...step, unloadMin: 1, measureMin: 2 }).cycleCost).toBe(90)
  })
  test('no rate at all costs nothing here (the quote reports the gap)', () => {
    expect(stepMachineCost({ ...step, rate: null })).toEqual({ setupCost: 0, setupInfo: 0, cycleCost: 0 })
  })
})

describe('machine rate input', () => {
  test('blank means not set', () => {
    expect(setMachineTypeRateSchema.parse({ hourlyRate: '', setupHourlyRate: '' })).toEqual({ hourlyRate: null, setupHourlyRate: null })
  })
  test('a setup rate must be more than 0', () => {
    expect(setMachineTypeRateSchema.safeParse({ hourlyRate: null, setupHourlyRate: 0 }).success).toBe(false)
    expect(setMachineTypeRateSchema.parse({ hourlyRate: 500, setupHourlyRate: '450' })).toEqual({ hourlyRate: 500, setupHourlyRate: 450 })
  })
})
