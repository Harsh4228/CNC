// Pure helpers of the web app (run: bun test in apps/web)
import { describe, expect, test } from 'bun:test'
import { insertCostPerPiece, toolCostPerPiece, toolLineCostPerPiece } from './toolCost'
import { formatStepTime, materialYield, minToSec, partsPerHour, pocketNumber, pocketPosition, secToMin } from './stepTime'
import { enumLabel } from './machineCost'
import { daysUntil, formatCurrency, formatDuration, formatQty, getFileUrl, getInitials, isPieceUnit } from './utils'

describe('tool cost (same rule as the API quote costing)', () => {
  test('price ÷ life × tools used', () => {
    expect(toolCostPerPiece(400, 200)).toBe(2)
    expect(toolCostPerPiece(400, 200, 2)).toBe(4)
  })
  test('missing price or life → null', () => {
    expect(toolCostPerPiece('', 200)).toBeNull()
    expect(toolCostPerPiece(null, 200)).toBeNull()
    expect(toolCostPerPiece(-5, 200)).toBeNull()
    expect(toolCostPerPiece(400, 0)).toBeNull()
    expect(toolCostPerPiece(400, 'abc')).toBeNull()
  })
})

describe('labels and formatting', () => {
  test('enumLabel keeps machine acronyms', () => {
    expect(enumLabel('TURNING_CENTER')).toBe('Turning Center')
    expect(enumLabel('VMC')).toBe('VMC')
    expect(enumLabel(null)).toBe('-')
  })
  test('piece units show whole pieces, other units 3 decimals', () => {
    expect(isPieceUnit(' nos ')).toBe(true)
    expect(formatQty(200, 'PCS')).toBe('200 PCS')
    expect(formatQty('12.5', 'kg')).toBe('12.500 KG')
    expect(formatQty(200, 'PCS', 20)).toBe('200 PCS (4,000 kg)')
  })
  test('currency, duration, initials', () => {
    expect(formatCurrency(null)).toBe('₹0')
    expect(formatCurrency(150000)).toBe('₹1,50,000.00')
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(135)).toBe('2h 15m')
    expect(getInitials('Ravi kumar sharma')).toBe('RK')
    expect(getInitials('')).toBe('?')
  })
  test('daysUntil: unparseable date is no date', () => {
    expect(daysUntil('not a date')).toBeNull()
    expect(daysUntil(null)).toBeNull()
    expect(daysUntil(new Date(Date.now() + 2.5 * 86_400_000))).toBe(3)
  })
})

describe('getFileUrl', () => {
  test('stored path → URL on the API origin (backslashes and leading slash cleaned)', () => {
    const url = getFileUrl('uploads\\abc.pdf')!
    expect(url.endsWith('/uploads/abc.pdf')).toBe(true)
    expect(url).not.toContain('/api/v1')
    expect(getFileUrl('/uploads/x.png')!.endsWith('/uploads/x.png')).toBe(true)
    expect(getFileUrl(null)).toBeNull()
  })
})

describe('insert cost by the edge (same rule as the API toolLineCost)', () => {
  test('price ÷ edges ÷ pieces per edge', () => {
    expect(insertCostPerPiece(420, 6, 150)).toBe(0.47)
    expect(insertCostPerPiece(400, 4, 100, 2)).toBe(2)
    expect(insertCostPerPiece(400, 4, 0)).toBeNull()
    expect(insertCostPerPiece('', 4, 100)).toBeNull()
    // Face mill with 6 insert pockets: 420 ÷ 4 ÷ 200 × 6
    expect(insertCostPerPiece(420, 4, 200, 1, 6)).toBe(3.15)
  })
  test('a holder pays only for its insert', () => {
    expect(toolLineCostPerPiece({ stepLife: 100, tool: { costPerUnit: 6500, totalLife: 20000, isConsumable: false }, insert: { pricePerInsert: 400, cuttingEdges: 4 } })).toBe(1)
  })
  test('a wearing tool with an insert pays for both, and the step number is pieces per edge', () => {
    expect(toolLineCostPerPiece({ stepLife: 100, tool: { costPerUnit: 1000, totalLife: 500 }, insert: { pricePerInsert: 400, cuttingEdges: 4 } })).toBe(3)
  })
  test('without an insert the step life replaces the tool life', () => {
    expect(toolLineCostPerPiece({ stepLife: 250, tool: { costPerUnit: 1000, totalLife: 500 } })).toBe(4)
  })
  test('anything missing gives no number rather than a wrong one', () => {
    expect(toolLineCostPerPiece({ tool: { isConsumable: false }, insert: { pricePerInsert: 400, cuttingEdges: 4 } })).toBeNull()
  })
})

describe('routing step time', () => {
  test('seconds and minutes', () => {
    expect(secToMin(55)).toBe('0.9167')
    expect(minToSec('0.9167')).toBe(55)
  })
  test('reads like a person says it', () => {
    expect(formatStepTime(secToMin(55))).toBe('55s')
    expect(formatStepTime(secToMin(1745))).toBe('29m 5s')
    expect(formatStepTime(65)).toBe('1h 5m')
    expect(formatStepTime(null)).toBe('')
  })
  test('parts per hour counts load and unload', () => {
    expect(partsPerHour(1, 1)).toBe(30)
    expect(partsPerHour(null, null)).toBeNull()
  })
  test('yield needs both weights', () => {
    expect(materialYield(2, 1.5)).toBe(75)
    expect(materialYield(2, null)).toBeNull()
  })
  test('pockets read T01 and 1 alike; other labels are not pockets', () => {
    expect(pocketNumber('T01')).toBe(1)
    expect(pocketNumber('12')).toBe(12)
    expect(pocketNumber('T5A')).toBeNull()
    expect(pocketPosition(3)).toBe('T03')
  })
})
