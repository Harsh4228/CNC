// Run: bun test tests/deliverySchedule.test.ts   (from apps/api) — delivery schedule coverage (no database)
import { test, expect } from 'bun:test'
import { coverSchedule, scheduleProblem } from '../src/modules/sales/deliverySchedule'

const lines = [
  { id: 'c', dueDate: '2026-12-15', qty: 1000 },
  { id: 'a', dueDate: '2026-11-15', qty: 1000 },
  { id: 'b', dueDate: '2026-11-30', qty: 1000 },
]

test('dispatches cover the earliest dates first', () => {
  const c = coverSchedule(lines, 1600, '2026-11-24')
  expect(c.map(x => [x.dueDate, x.covered, x.short, x.state])).toEqual([
    ['2026-11-15', 1000, 0, 'DONE'],
    ['2026-11-30', 600, 400, 'SHORT'],
    ['2026-12-15', 0, 1000, 'DUE'],
  ])
})

test('past dates not fully covered are overdue', () => {
  const c = coverSchedule(lines, 400, '2026-12-01')
  expect(c.map(x => x.state)).toEqual(['OVERDUE', 'OVERDUE', 'DUE'])
  expect(c[0].short).toBe(600)
})

test('nothing dispatched, or more than scheduled', () => {
  expect(coverSchedule(lines, 0, '2026-11-01').every(x => x.state === 'DUE')).toBe(true)
  expect(coverSchedule(lines, 5000, '2026-12-31').every(x => x.state === 'DONE')).toBe(true)
})

test('schedule must fit the order line', () => {
  expect(scheduleProblem([{ dueDate: '2026-12-01', qty: 600 }, { dueDate: '2026-12-15', qty: 400 }], 1000)).toBeNull()
  expect(scheduleProblem([{ dueDate: '2026-12-01', qty: 600 }, { dueDate: '2026-12-15', qty: 401 }], 1000)).toContain('more than the 1000')
  expect(scheduleProblem([{ dueDate: '2026-12-01', qty: 1 }, { dueDate: '2026-12-01', qty: 1 }], 1000)).toContain('same date')
  expect(scheduleProblem([{ dueDate: '2026-12-01', qty: 0 }], 1000)).toContain('above 0')
})
