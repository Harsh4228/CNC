import { describe, expect, test } from 'bun:test'
import { byNumber, moveNumber, nextNumber, removeRow, panTo, commonStyle, resized, sizeStep, leaderEnd, movedWith, markFrom } from './ballooning'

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

describe('adding a number in the middle', () => {
  test('a new balloon given 3 pushes the old 3 and 4 up', () => expect(numbers(moveNumber(rows('1', '2', '3', '4', '5'), 'r4', '3'))).toBe('1,2,4,5,3'))
})

describe('balloon style', () => {
  test('nothing chosen is red at normal size', () => expect(commonStyle([{}, {}])).toEqual({ balloonColor: '#dc2626', balloonSize: 100 }))
  test('one balloon changed on its own does not change what a new one gets', () =>
    expect(commonStyle([{ balloonColor: '#2563eb', balloonSize: 150 }, { balloonColor: '#2563eb', balloonSize: 150 }, { balloonColor: '#15803d' }]))
      .toEqual({ balloonColor: '#2563eb', balloonSize: 150 }))
})

describe('resizing a balloon', () => {
  const row = { x: 0.4, y: 0.4, anchorX: 0.5, anchorY: 0.5, balloonSize: null }
  test('twice the size stands twice as far from its dimension', () => {
    const big = resized(row, 200)
    expect([big.x!.toFixed(2), big.y!.toFixed(2), big.balloonSize]).toEqual(['0.30', '0.30', 200])
  })
  test('one that is not on the drawing only gets the size', () => expect(resized({ x: null, y: null }, 150)).toEqual({ x: null, y: null, balloonSize: 150 } as never))
})

describe('small balloons', () => {
  test('minus steps down to 20% and stops there', () => expect([sizeStep(100, -1), sizeStep(30, -1), sizeStep(20, -1)]).toEqual([75, 20, 20]))
  test('a smaller balloon is not pulled onto its dimension', () => {
    const small = resized({ x: 0.4, y: 0.4, anchorX: 0.5, anchorY: 0.5, balloonSize: 100 }, 30)
    expect([small.x!.toFixed(2), small.y!.toFixed(2)]).toEqual(['0.40', '0.40'])
  })
})

describe('the line to the dimension', () => {
  const anchor = { x: 0.5, y: 0.5 }
  test('stops at the edge of the text', () => expect(leaderEnd({ x: 0.4, y: 0.5 }, anchor, 1.5)!.x).toBeCloseTo(0.478))
  test('is not drawn when the balloon is next to the text', () => expect(leaderEnd({ x: 0.51, y: 0.505 }, anchor, 1.5)).toBeNull())
})

describe('moving the place of a dimension', () => {
  test('the circle moves by the same amount', () => {
    const to = movedWith({ x: 0.3, y: 0.3 }, { x: 0.35, y: 0.33 }, { x: 0.55, y: 0.43 })
    expect([to.x.toFixed(2), to.y.toFixed(2)]).toEqual(['0.50', '0.40'])
  })
})

describe('stretching the mark round a value', () => {
  test('the corner gives half the width and height', () => expect(markFrom(0.05, -0.01)).toEqual({ markW: 0.1, markH: 0.02 }))
  test('the line stops at the edge of a stretched mark', () =>
    expect(leaderEnd({ x: 0.3, y: 0.5 }, { x: 0.5, y: 0.5 }, 1.5, { x: 0.08, y: 0.02 })!.x).toBeCloseTo(0.42))
})
