import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { detectRuns } from '@/modules/engineering/balloons/blobs'
import { joinRuns, textItems } from '@/modules/engineering/balloons/place'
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

describe('pieces of one printed callout are joined', () => {
  const run = (text: string, sx: number, ex: number, sy = 100) => ({ text, sx, sy, ex, ey: sy, h: 10 })
  test('Ø + 432.8 + ±0.25 on one line become one callout', () => {
    const joined = joinRuns([run('Ø', 100, 106), run('432.8', 107, 137), run('±0.25', 141, 171)])
    expect(joined).toHaveLength(1)
    expect(joined[0].text).toBe('Ø432.8 ±0.25')
  })
  test('texts far apart, on other lines or in another direction stay separate', () => {
    expect(joinRuns([run('6', 100, 106), run('8', 200, 206)])).toHaveLength(2)
    expect(joinRuns([run('6', 100, 106), run('8', 107, 113, 140)])).toHaveLength(2)
    expect(joinRuns([run('6', 100, 106), { text: '8', sx: 107, sy: 100, ex: 107, ey: 94, h: 10 }])).toHaveLength(2)
  })
})

describe('the text layer of a real PDF', () => {
  test('gives each callout its exact place, also when split in pieces or turned', async () => {
    const content = `BT /F1 12 Tf 100 300 Td (25 h6) Tj ET
BT /F1 12 Tf 300 200 Td (1) Tj 7 0 Td (8) Tj 7 0 Td (.8) Tj ET
BT /F1 12 Tf 0 1 -1 0 500 100 Tm (VERT 40) Tj ET`
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    let pdf = '%PDF-1.4\n'
    const off: number[] = []
    objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
    const xref = pdf.length
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
    const dir = mkdtempSync(join(tmpdir(), 'balloons-'))
    try {
      writeFileSync(join(dir, 't.pdf'), pdf)
      const items = await textItems(join(dir, 't.pdf'))
      const at = (t: string) => items.find(i => i.text === t)!
      expect(items.map(i => i.text).sort()).toEqual(['18.8', '25 h6', 'VERT 40'])
      expect(at('25 h6').x).toBeCloseTo(0.19, 1); expect(at('25 h6').y).toBeCloseTo(0.235, 2)
      expect(at('18.8').x).toBeCloseTo(0.52, 1); expect(at('18.8').y).toBeCloseTo(0.485, 2)
      expect(at('VERT 40').x).toBeCloseTo(0.823, 2); expect(at('VERT 40').y).toBeCloseTo(0.69, 1)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('text-like marks found on a picture (no text layer)', () => {
  const W = 800; const H = 600
  const paint = (draw: (rect: (x: number, y: number, w: number, h: number) => void) => void) => {
    const grey = new Uint8Array(W * H).fill(255)
    draw((x, y, w, h) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) grey[j * W + i] = 0 })
    return detectRuns(grey, W, H)
  }
  test('glyphs in a row, in a column, and apart make separate runs; lines and the frame are not text', () => {
    const runs = paint(rect => {
      for (let k = 0; k < 4; k++) rect(100 + k * 9, 100, 6, 10)       // a horizontal word
      for (let k = 0; k < 4; k++) rect(300, 100 + k * 9, 10, 6)       // a vertical one
      for (let k = 0; k < 3; k++) rect(500 + k * 9, 400, 6, 10)       // a third one, far from both
      rect(50, 250, 600, 1)                                           // a long dimension line
      rect(20, 20, 760, 1); rect(20, 580, 760, 1); rect(20, 20, 1, 560); rect(779, 20, 1, 560)   // the frame
    })
    expect(runs).toHaveLength(3)
    const near = (x: number, y: number) => runs.some(r => r.x0 <= x && r.x1 >= x && r.y0 <= y && r.y1 >= y)
    expect(near(115, 105)).toBe(true)
    expect(near(305, 115)).toBe(true)
    expect(near(510, 405)).toBe(true)
  })
  test('a lone speck is dirt, not text', () => {
    expect(paint(rect => rect(200, 200, 2, 2))).toHaveLength(0)
  })
})
