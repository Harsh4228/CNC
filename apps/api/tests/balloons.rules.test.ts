import { describe, expect, test } from 'bun:test'
import { balloonSpot, calloutBeside, findCallout, findCalloutScored, SURE_CALLOUT, inBalloonOrder, numberBalloons, printedBalloons, renumberAround, type TextItem } from '@/modules/engineering/balloons/rules'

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
  const ten = Array.from({ length: 10 }, (_, i) => ({ id: `r${i + 1}`, balloonNo: String(i + 1) }))
  const after = (changes: [string, string][], rows = ten) => {
    const m = renumberAround(rows, new Map(changes))
    return rows.map(r => m.get(r.id) ?? r.balloonNo).join(',')
  }
  test('moving a balloon up or down moves the numbers in between', () => {
    expect(after([['r8', '3']])).toBe('1,2,4,5,6,7,8,3,9,10')
    expect(after([['r3', '8']])).toBe('1,2,8,3,4,5,6,7,9,10')
  })
  test('a new balloon given a used number pushes the rest up', () => {
    const rows = [...ten.slice(0, 4), { id: 'new', balloonNo: null as string | null }]
    expect(after([['new', '2']], rows as typeof ten)).toBe('1,3,4,5,2')
  })
  test('a free number moves nothing, and a swap stays a swap', () => {
    expect(after([['r2', '25']])).toBe('1,25,3,4,5,6,7,8,9,10')
    expect(after([['r3', '4'], ['r4', '3']])).toBe('1,2,4,3,5,6,7,8,9,10')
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

describe('a drawing that is already ballooned', () => {
  const t = (text: string, x: number, y: number, h = 12): TextItem => ({ page: 1, text, x, y, h })
  const marks = Array.from({ length: 12 }, (_, i) => t(String(i + 1), 0.1 + i * 0.05, 0.3))

  test('the printed numbers are found; values, zone numbers and other sizes are not', () => {
    const found = printedBalloons([...marks, t('125', 0.7, 0.6, 14.4), t('1', 0.75, 0.9, 8), t('3', 0.67, 0.986, 12), t('6.75', 0.4, 0.2, 17)])
    expect(found.size).toBe(12)
    expect([found.get('3')!.x.toFixed(2), found.get('3')!.y]).toEqual(['0.20', 0.3])
  })
  test('scattered whole numbers are not balloons', () => {
    expect(printedBalloons([t('10', 0.2, 0.2), t('25', 0.3, 0.3), t('40', 0.4, 0.4), t('55', 0.5, 0.5), t('90', 0.6, 0.6)]).size).toBe(0)
    expect(printedBalloons([t('1', 0.2, 0.2), t('2', 0.3, 0.3)]).size).toBe(0)
  })
  test('the line goes to the callout beside the printed balloon', () => {
    const callouts = [t('6.75', 0.47, 0.237, 17), t('6.62', 0.6, 0.237, 17), t('.62', 0.5, 0.456, 17)]
    expect(calloutBeside(callouts, t('3', 0.457, 0.224), { dimensionName: 'Ø6.75', nominalValue: '6.75' }, new Set())!.text).toBe('6.75')
    expect(calloutBeside(callouts, t('9', 0.2, 0.8), { dimensionName: 'X' }, new Set())).toBeNull()
  })
})

describe('how sure a callout match is', () => {
  const at = (text: string, x: number, y: number): TextItem => ({ page: 1, text, x, y })
  test('the printed callout is sure; a number inside a long note is not', () => {
    const sure = findCalloutScored([at('Ø25 h6', 0.3, 0.3)], { dimensionName: 'Ø25 h6', nominalValue: '25' }, null, new Set())
    expect(sure!.score).toBeGreaterThanOrEqual(SURE_CALLOUT)
    const weak = findCalloutScored([at('MATERIAL 25 CRMO4 HEAT TREATED', 0.5, 0.9)], { dimensionName: 'Ø25 h6', nominalValue: '25' }, null, new Set())
    expect(weak!.score).toBeLessThan(SURE_CALLOUT)
  })
  test('distance from the reader\'s estimate does not make a weak match look sure', () => {
    const far = findCalloutScored([at('Ø25 h6', 0.9, 0.9)], { dimensionName: 'Ø25 h6' }, { page: 1, x: 0.1, y: 0.1 }, new Set())
    expect(far!.score).toBe(100)
  })
  test('a value printed several times is a tie: the text alone cannot say which one is meant', () => {
    const items = [at('6', 0.2, 0.2), at('6', 0.5, 0.5), at('6', 0.8, 0.8), at('Ø25 h6', 0.3, 0.7)]
    const used = new Set<TextItem>()
    expect(findCalloutScored(items, { dimensionName: '6', nominalValue: '6' }, null, used)!.ties).toBe(3)
    used.add(items[0])
    expect(findCalloutScored(items, { dimensionName: '6', nominalValue: '6' }, null, used)!.ties).toBe(3)
    expect(findCalloutScored(items, { dimensionName: 'Ø25 h6', nominalValue: '25' }, null, new Set())!.ties).toBe(1)
  })
})
