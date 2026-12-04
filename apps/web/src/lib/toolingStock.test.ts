import { describe, expect, test } from 'bun:test'
import { moveText, onShelf, stockText, stockValue, usedCost, usedNotEntered } from './toolingStock'

describe('tooling stock as shown', () => {
  test('the shelf is never below 0', () => {
    expect(onShelf(5)).toBe(5)
    expect(onShelf(0)).toBe(0)
    expect(onShelf(-3)).toBe(0)
    expect(onShelf(null)).toBe(0)
  })
  test('used before stock was entered is a positive count', () => {
    expect(usedNotEntered(-3)).toBe(3)
    expect(usedNotEntered(4)).toBe(0)
  })
  test('stock text has no minus', () => {
    expect(stockText(12)).toBe('12 in stock')
    expect(stockText(-3)).toBe('0 in stock · 3 used, not entered')
  })
  test('value: a tool code is worth its price until rejected; inserts are shelf x price', () => {
    expect(stockValue({ kind: 'tool', qty: 0, price: 1200 })).toBe(1200)
    expect(stockValue({ kind: 'tool', qty: -1, price: 1200 })).toBe(1200)
    expect(stockValue({ kind: 'tool', qty: 0, price: 1200, rejectedAt: '2026-12-04' })).toBe(0)
    expect(stockValue({ kind: 'insert', qty: 10, price: 250 })).toBe(2500)
    expect(stockValue({ kind: 'insert', qty: -3, price: 250 })).toBe(0)
    expect(stockValue({ kind: 'tool', qty: 0, price: null })).toBeNull()
  })
  test('cost used: a rejected tool is its price, inserts used x price', () => {
    expect(usedCost({ kind: 'tool', used: 1, price: 1200, rejectedAt: '2026-12-04' })).toBe(1200)
    expect(usedCost({ kind: 'tool', used: 0, price: 1200 })).toBe(0)
    expect(usedCost({ kind: 'insert', used: 7, price: 250 })).toBe(1750)
    expect(usedCost({ kind: 'insert', used: 7, price: null })).toBeNull()
  })
  test('movements are positive: in with +, out as "N out"', () => {
    expect(moveText(5)).toBe('+5')
    expect(moveText(-1)).toBe('1 out')
    expect(moveText(0)).toBe('—')
  })
})
