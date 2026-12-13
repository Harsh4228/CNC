import { describe, expect, test } from 'bun:test'
import { byNumber, moveNumber, nextNumber, removeRow, panTo } from './ballooning'

const rows = (...n: (string | null)[]) => n.map((balloonNo, i) => ({ key: `r${i}`, balloonNo }))
const numbers = (r: { balloonNo: string | null }[]) => r.map(x => x.balloonNo).join(',')

describe('balloon numbers on the ballooning screen', () => {
  const five = rows('1', '2', '3', '4', '5')
  test('typing a used number moves the ones in between', () => {
    expect(numbers(moveNumber(five, 'r4', '2'))).toBe('1,3,4,5,2')
    expect(numbers(moveNumber(five, 'r0', '4'))).toBe('4,1,2,3,5')
  })
  test('a number past the end stays at the end, so no gap appears', () => {
    expect(numbers(moveNumber(five, 'r1', '40'))).toBe('1,5,2,3,4')
  })
  test('a new row can be put in the middle', () => {
    expect(numbers(moveNumber(rows('1', '2', '3', '4'), 'r3', '1'))).toBe('2,3,4,1')
  })
  test('a label that is not a number moves nothing', () => {
    expect(numbers(moveNumber(five, 'r2', '3A'))).toBe('1,2,3A,4,5')
  })
  test('removing a balloon closes the gap', () => {
    expect(numbers(removeRow(five, 'r1'))).toBe('1,2,3,4')
    expect(numbers(removeRow(rows('1', '2', '2'), 'r1'))).toBe('1,2')
  })
  test('next number and order', () => {
    expect(nextNumber(five)).toBe('6')
    expect(nextNumber([])).toBe('1')
    expect(numbers([...rows('10', null, '2', '1')].sort(byNumber))).toBe('1,2,10,')
  })
})

describe('bringing a balloon into view', () => {
  const view = { left: 0, top: 0, width: 800, height: 600 }
  test('leaves the drawing alone when the place can be seen', () => expect(panTo(400, 300, view)).toBeNull())
  test('puts a place below the view in the middle', () => expect(panTo(400, 1500, view)).toEqual({ left: 0, top: 1200 }))
  test('moves for a place right at the edge', () => expect(panTo(790, 300, view)).toEqual({ left: 390, top: 0 }))
})
