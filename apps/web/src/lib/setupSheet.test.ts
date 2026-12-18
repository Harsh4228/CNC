import { describe, expect, test } from 'bun:test'
import { boxCorners, buildToolRows, clock, collectWarnings, diameterFromText, sheetTotals, toolNumber, viewDirection, BOX_EDGES } from './setupSheet'
import type { Frame } from './ncSimWorld'

const frame: Frame = { turned: false, o: [0, 0, 0], d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], zMin: -10, zMax: 0 }

describe('toolNumber', () => {
  test('reads tool numbers in the usual writings', () => {
    expect(toolNumber('T3')).toBe(3)
    expect(toolNumber('T03')).toBe(3)
    expect(toolNumber(12)).toBe(12)
    expect(toolNumber('T0303')).toBe(3)
    expect(toolNumber('boring bar')).toBeNull()
    expect(toolNumber(null)).toBeNull()
  })
})

describe('buildToolRows', () => {
  const plan = [
    { toolNo: 'T5', description: 'Drill D8', holder: null, stickOutMm: null, notes: null },
    { toolNo: 'T1', description: 'Face mill', holder: 'BT40 shell', stickOutMm: 60, notes: 'new insert' },
    { toolNo: 'T9', description: 'Spare', holder: null, stickOutMm: null, notes: null },
    { toolNo: 'T1', description: 'Face mill again', holder: null, stickOutMm: null, notes: null },
  ]
  const lib = [{ toolNumber: 5, name: 'Drill 8', diameterMm: '8', stickOutMm: '45', holderName: 'ER32 collet' }]
  const times = [{ tool: 'T1', cutSec: 60, rapidSec: 10 }, { tool: 'T5', cutSec: 30, rapidSec: 5 }, { tool: 'T7', cutSec: 20, rapidSec: 2 }, { tool: 'T?', cutSec: 1, rapidSec: 0 }]
  const rows = buildToolRows(plan, lib, times)

  test('ordered by tool number, a tool listed twice appears once', () => {
    expect(rows.map(r => r.label)).toEqual(['T1', 'T5', 'T7', 'T9'])
  })
  test('plan wins, library fills the gaps', () => {
    const t1 = rows[0], t5 = rows[1]
    expect(t1.holder).toBe('BT40 shell')
    expect(t1.stickOutMm).toBe(60)
    expect(t5.holder).toBe('ER32 collet')
    expect(t5.stickOutMm).toBe(45)
    expect(t5.diameterMm).toBe(8)
  })
  test('times and flags', () => {
    expect(rows[0].totalSec).toBe(70)
    expect(rows[2].flag).toBe('NOT_IN_PLAN')
    expect(rows[3].flag).toBe('NOT_USED')
    expect(rows[0].flag).toBeNull()
  })
  test('totals use the program total when given', () => {
    const t = sheetTotals(rows)
    expect(t.tools).toBe(4)
    expect(t.cutSec).toBe(110)
    expect(t.totalSec).toBe(70 + 35 + 22)
    expect(t.notInPlan).toBe(1)
    expect(t.notUsed).toBe(1)
    expect(sheetTotals(rows, 300).totalSec).toBe(300)
  })
  test('tools without a number go last in given order', () => {
    const r = buildToolRows([{ toolNo: 'boring bar', description: '', holder: null, stickOutMm: null, notes: null }, { toolNo: 'T2', description: '', holder: null, stickOutMm: null, notes: null }], [], [])
    expect(r.map(x => x.label)).toEqual(['T2', 'boring bar'])
  })
})

test('diameter from text', () => {
  expect(diameterFromText('End mill D10 4F')).toBe(10)
  expect(diameterFromText('Drill Ø6.5')).toBe(6.5)
  expect(diameterFromText('Face mill')).toBeNull()
})

test('warnings: errors first, same text once', () => {
  const w = collectWarnings([{ severity: 'info', text: 'a' }, { severity: 'error', text: 'b' }, { severity: 'warning', text: 'c' }, { severity: 'error', text: 'b' }])
  expect(w.map(x => x.text)).toEqual(['b', 'c', 'a'])
})

test('clock', () => {
  expect(clock(75)).toBe('1:15')
  expect(clock(3725)).toBe('1:02:05')
  expect(clock(-3)).toBe('0:00')
})

describe('views', () => {
  test('top looks down the tool axis', () => {
    const v = viewDirection('TOP', frame)
    expect(v.dir).toEqual([0, 0, 1])
    expect(v.up).toEqual([0, 1, 0])
  })
  test('front is from the -v side, z up; iso is unit length', () => {
    expect(viewDirection('FRONT', frame).dir).toEqual([0, -1, 0])
    const iso = viewDirection('ISO', frame).dir
    expect(Math.hypot(...iso)).toBeCloseTo(1, 9)
    expect(iso[2]).toBeGreaterThan(0)
  })
})

test('box corners and edges', () => {
  const c = boxCorners([0, 0, 0], [1, 2, 3])
  expect(c).toHaveLength(8)
  expect(c[7]).toEqual([1, 2, 3])
  for (const [a, b] of BOX_EDGES) {
    const d = [0, 1, 2].filter(k => c[a][k] !== c[b][k]).length
    expect(d).toBe(1)
  }
})
