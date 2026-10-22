// Pure helpers of the web app (run: bun test in apps/web)
import { describe, expect, test } from 'bun:test'
import { costPerEdge, toolCostPerPiece } from './toolCost'
import { enumLabel } from './machineCost'
import { daysUntil, formatCurrency, formatDuration, formatQty, getFileUrl, getInitials, isPieceUnit } from './utils'

describe('tool cost (same rule as the API quote costing)', () => {
  test('price ÷ edges, then ÷ pieces per edge × tools used', () => {
    expect(costPerEdge(400, 4)).toBe(100)
    expect(toolCostPerPiece(400, 4, 50)).toBe(2)
    expect(toolCostPerPiece(400, 4, 50, 2)).toBe(4)
  })
  test('missing price or pieces per edge → null; bad edge count counts as 1', () => {
    expect(costPerEdge('', 4)).toBeNull()
    expect(costPerEdge(null, 4)).toBeNull()
    expect(costPerEdge(-5, 4)).toBeNull()
    expect(costPerEdge(90, 0)).toBe(90)
    expect(toolCostPerPiece(400, 4, 0)).toBeNull()
    expect(toolCostPerPiece(400, 4, 'abc')).toBeNull()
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
