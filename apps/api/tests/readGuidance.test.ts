// Re-read with instructions: balloon lists, the balloon count printed in the PDF, the text sent to the AI
import { describe, expect, it } from 'bun:test'
import { parseBalloonList, balloonsInTextLayer, guidanceText } from '@/modules/engineering/readGuidance'

describe('parseBalloonList', () => {
  it('reads ranges and single numbers, sorted, no repeats', () => {
    expect(parseBalloonList('34-36, 7 12;7')).toEqual(['7', '12', '34', '35', '36'])
    expect(parseBalloonList('53–51')).toEqual(['51', '52', '53'])
    expect(parseBalloonList('')).toEqual([])
    expect(parseBalloonList('abc, 5')).toEqual(['5'])
  })
})

describe('balloonsInTextLayer', () => {
  it('finds the balloon numbers a balloon tool wrote (PI-1729: 1…53, some two per line)', () => {
    const lines = ['Ballooned By SOLIDWORKS Inspection®', '1', '2', '3', '4 5', '6', '7', '8 9', '10', '12 11']
    for (let n = 13; n <= 36; n++) lines.push(String(n))
    lines.push('38 37'); for (let n = 39; n <= 53; n++) lines.push(String(n))
    lines.push('3.82', '.62', '2X 45°', 'SHEET 1 OF 1', '8 | 7 | 6 | 5 | 4 | 3 | 2 | 1', '250')
    expect(balloonsInTextLayer(lines.join('\n'))).toBe(53)
  })
  it('numbers beside other text in a row count too (the text layer joins a row with " | ")', () => {
    const rows = ['25 | 51', 'A | 2X | .313 THRU | .50 | 3.16', '26 | 3/8-16 UNC - 2B THRU | 33 | 3.70']
    for (let n = 1; n <= 53; n++) if (![25, 51, 26, 33].includes(n)) rows.push(`${n} | x`)
    expect(balloonsInTextLayer(rows.join("\n"))).toBe(53)
  })
  it('nothing when the text layer has no balloon numbers', () => {
    expect(balloonsInTextLayer('Ø25 h7\n3.82\nSECTION A-A')).toBeNull()
    expect(balloonsInTextLayer(null)).toBeNull()
  })
})

describe('guidanceText', () => {
  it('says which balloons and what the engineer asked', () => {
    const t = guidanceText('Section A-A is on the right; inches', ['34', '35'])
    expect(t).toContain('Read ONLY these balloons')
    expect(t).toContain('34, 35')
    expect(t).toContain('Section A-A is on the right')
    expect(guidanceText('  ', [])).toBe('')
  })
})
