// Run: bun test tests/pmHours.test.ts   (from apps/api)
// PM by running hours (#18): due after the machine has run its hours since the last PM. No database.
import { test, expect, describe } from 'bun:test'
import { pmHoursDue } from '../src/modules/maintenance/pmHours'
import { createPmBody, updatePmBody } from '../src/modules/maintenance/maintenance.validation'

const UUID = '11111111-1111-4111-8111-111111111111'

describe('running-hours PM', () => {
  // Spindle oil change every 500 running hours
  test('320 h run of 500: 180 h left, not due', () => {
    expect(pmHoursDue(320, 500)).toEqual({ hoursRun: 320, hoursLeft: 180, isOverdue: false, isDueSoon: false, percentUsed: 64 })
  })
  test('the last 10 % (455 h of 500) is "due soon"', () => {
    expect(pmHoursDue(455, 500)).toMatchObject({ hoursLeft: 45, isDueSoon: true, isOverdue: false })
  })
  test('500 h reached: overdue, nothing left', () => {
    expect(pmHoursDue(500, 500)).toMatchObject({ hoursLeft: 0, isOverdue: true, isDueSoon: false, percentUsed: 100 })
  })
  test('ran past the interval: still 0 left, 100 %', () => {
    expect(pmHoursDue(612.37, 500)).toMatchObject({ hoursRun: 612.4, hoursLeft: 0, isOverdue: true, percentUsed: 100 })
  })
  test('nothing run yet', () => expect(pmHoursDue(0, 250)).toMatchObject({ hoursRun: 0, hoursLeft: 250, percentUsed: 0 }))
})

describe('PM schedule input', () => {
  const base = { machineId: UUID, pmType: 'Spindle oil change', frequencyDays: 365 }
  test('a days schedule as before', () => expect(createPmBody.safeParse(base).success).toBe(true))
  test('running hours needs the hours', () => {
    expect(createPmBody.safeParse({ ...base, basis: 'RUNNING_HOURS' }).success).toBe(false)
    expect(createPmBody.safeParse({ ...base, basis: 'RUNNING_HOURS', frequencyHours: 500 }).success).toBe(true)
  })
  test('hours must be whole and positive', () => {
    expect(createPmBody.safeParse({ ...base, basis: 'RUNNING_HOURS', frequencyHours: 0 }).success).toBe(false)
    expect(createPmBody.safeParse({ ...base, basis: 'RUNNING_HOURS', frequencyHours: 2.5 }).success).toBe(false)
  })
  test('an edit that only switches it off needs nothing else', () => expect(updatePmBody.safeParse({ isActive: false }).success).toBe(true))
})
