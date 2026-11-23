// Run: bun test tests/customerReturns.test.ts   (from apps/api) — rules of customer returns (no database)
import { test, expect } from 'bun:test'
import { returnQtyProblem, decisionProblem, creditablePieces } from '../src/modules/dispatch/returnRules'

test('cannot bring back more than was dispatched, over all returns', () => {
  expect(returnQtyProblem(20, 500, 480, 'FL-101')).toBeNull()
  expect(returnQtyProblem(21, 500, 480, 'FL-101')).toContain('only 20 of the 500')
  expect(returnQtyProblem(0, 500, 0, 'FL-101')).toContain('more than 0')
})

test('decision accounts for every received piece exactly once', () => {
  expect(decisionProblem(40, { okQty: 25, reworkQty: 10, scrapQty: 5, replaceQty: 15 }, 'FL-101')).toBeNull()
  expect(decisionProblem(40, { okQty: 25, reworkQty: 10, scrapQty: 4, replaceQty: 0 }, 'FL-101')).toContain('add up to the 40')
  expect(decisionProblem(40, { okQty: 40, reworkQty: 0, scrapQty: 0, replaceQty: 41 }, 'FL-101')).toContain('cannot replace more')
  expect(decisionProblem(40, { okQty: 41, reworkQty: -1, scrapQty: 0, replaceQty: 0 }, 'FL-101')).toContain('negative')
})

test('decimal quantities (kg-sold parts) add up without float noise', () => {
  expect(decisionProblem(0.3, { okQty: 0.1, reworkQty: 0.2, scrapQty: 0, replaceQty: 0 }, 'BAR')).toBeNull()
})

test('pieces left to credit = received − replaced − credited, never below zero', () => {
  expect(creditablePieces(40, 15, 10)).toBe(15)
  expect(creditablePieces(40, 30, 20)).toBe(0)
})
