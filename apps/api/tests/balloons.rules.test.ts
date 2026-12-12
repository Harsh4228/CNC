import { describe, expect, test } from 'bun:test'
import { balloonSpot, findCallout, inBalloonOrder, numberBalloons, type TextItem } from '@/modules/engineering/balloons/rules'

const at = (x: number, y: number, page = 1) => ({ page, x, y })

describe('ballooning rules', () => {
  test('order runs clockwise from the top left, page by page', () => {
    const rows = [
      { id: 'bottom', pos: at(0.5, 0.9) }, { id: 'topRight', pos: at(0.8, 0.2) }, { id: 'left', pos: at(0.1, 0.65) },
      { id: 'topLeft', pos: at(0.2, 0.15) }, { id: 'page2', pos: at(0.2, 0.2, 2) }, { id: 'none', pos: null },
    ]
    expect(inBalloonOrder(rows).map(r => r.id)).toEqual(['topLeft', 'topRight', 'bottom', 'left', 'page2', 'none'])
  })
  test('a callout just left of the top-left corner diagonal is still number 1', () => {
    const n = numberBalloons([{ id: 'right', balloonNo: null, pos: at(0.84, 0.22) }, { id: 'topLeft', balloonNo: null, pos: at(0.17, 0.18) }])
    expect(n.get('topLeft')).toBe('1')
  })
  test('rows without a number are numbered 1..N in that order', () => {
    const n = numberBalloons([{ id: 'b', balloonNo: null, pos: at(0.8, 0.8) }, { id: 'a', balloonNo: null, pos: at(0.2, 0.2) }])
    expect([n.get('a'), n.get('b')]).toEqual(['1', '2'])
  })
  test('printed numbers are kept, the rest continue after the highest; renumber starts over', () => {
    const rows = [{ id: 'p', balloonNo: '7', pos: at(0.8, 0.8) }, { id: 'q', balloonNo: null, pos: at(0.2, 0.2) }]
    expect([numberBalloons(rows).get('p'), numberBalloons(rows).get('q')]).toEqual(['7', '8'])
    expect([numberBalloons(rows, true).get('q'), numberBalloons(rows, true).get('p')]).toEqual(['1', '2'])
  })
  test('two balloons at one spot do not sit on each other, and stay on the page', () => {
    const first = balloonSpot({ x: 0.5, y: 0.5 })
    expect(balloonSpot({ x: 0.5, y: 0.5 }, [first])).not.toEqual(first)
    expect(balloonSpot({ x: 0, y: 0 }).x).toBeGreaterThan(0)
  })

  const items: TextItem[] = [
    { page: 1, text: 'Ø25 h6', x: 0.3, y: 0.3 }, { page: 1, text: '25', x: 0.7, y: 0.7 },
    { page: 1, text: 'MATERIAL EN8 25 MM PLATE NOTE LINE', x: 0.1, y: 0.9 },
    { page: 1, text: '40', x: 0.2, y: 0.6 }, { page: 1, text: '40', x: 0.8, y: 0.2 },
  ]
  test('the printed callout wins over another item with the same number', () => {
    expect(findCallout(items, { dimensionName: 'Ø25 h6', nominalValue: '25' }, null, new Set())).toBe(items[0])
  })
  test('the reader estimate picks between equal values, and an item is used once', () => {
    const used = new Set<TextItem>()
    const first = findCallout(items, { dimensionName: '40', nominalValue: '40' }, at(0.82, 0.22), used)!
    expect(first).toBe(items[4])
    used.add(first)
    expect(findCallout(items, { dimensionName: '40', nominalValue: '40' }, at(0.82, 0.22), used)).toBe(items[3])
  })
  test('nothing found for a value that is not printed', () => {
    expect(findCallout(items, { dimensionName: 'R9', nominalValue: '9' }, null, new Set())).toBeNull()
  })
})
