// The printed inspection forms (F QA 13 / final piece wise, F QA 11 setting approval): what each column shows
import { describe, expect, test } from 'bun:test'
import {
  pieceWisePart, qualityDocument, settingApprovalPart, setupApprovalPart, withLetterhead, type InspectionSheet, type SettingApprovalDoc,
} from '../src/lib/qualityDocs'

const LOGO = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="navy"/></svg>')
type Char = InspectionSheet['characteristics'][number]
const char = (balloonNo: string | null, name: string, nominal: string, tol: string, upper: number | null, lower: number | null, instrument = 'Vernier caliper (inside jaws) [GO/VC-01]'): Char =>
  ({ seqNo: 1, balloonNo, characteristic: `${balloonNo ? `#${balloonNo} ` : ''}${name}`, specification: `${nominal} ${tol}`, nominal, upper, lower, instrument, values: [] })
const sheet = (characteristics: Char[], qty = 20): InspectionSheet => ({
  kind: 'all', company: { name: 'Globe Overseas', logoUrl: LOGO },
  header: {
    woNo: 'PI-1252-1-20', woQty: qty, lotNo: 'PI-1252-1-20', released: true, itemCode: 'GJ-1001', itemName: 'REAR PLATE', partNo: 'PI-1252', material: 'EN8',
    customer: 'PAVAN INDUSTRIES', drawingNo: 'D100032114.8', drawingRev: '8', dieNo: null, heatLot: null, setupNo: 2, operation: 'Op 2 — VMC BED SETUP', jcNo: 'JC-1', machine: null,
  },
  machineSettings: [], warnings: [], characteristics,
  pieces: Array.from({ length: qty }, (_, i) => ({ no: i + 1, serial: `PI-1252-1-20-${String(i + 1).padStart(3, '0')}`, status: null })),
})
const ctx = { company: 'Fallback', printedBy: 'ADI253770' }
const rows = [char('1', 'Ø16 H10 HOLE', '16', '+0.07/-0.00', 16.07, 16), char('43', '5 DISTANCE', '5', '+0.5/-0.5', 5.5, 4.5)]
const pagesOf = (html: string) => html.split('<section').length - 1

describe('piece-wise inspection report', () => {
  const html = pieceWisePart(sheet(rows), ctx, true)

  test('Sr. No. is the balloon number and the parameter does not repeat it', () => {
    expect(html).toContain('<td class="c">43</td><td>DISTANCE</td>')
    expect(html).not.toContain('#43')
  })
  test('the specification leaves out the tolerance shown in Upper / Lower', () => {
    expect(html).toContain('<td>H10 HOLE</td><td class="c">16</td><td class="c">16.07</td><td class="c">16</td>')
    expect(html).not.toContain('+0.07')
  })
  test('a tolerance without limits stays, or it would be lost', () => {
    expect(pieceWisePart(sheet([char('2', 'BORE', '16', 'H7', null, null)]), ctx, true)).toContain('16 H7')
  })
  test('rows without a balloon: a dash beside balloons, 1, 2, 3 when there are none', () => {
    expect(pieceWisePart(sheet([rows[0], char(null, 'FLATNESS', '0.1', '', 0.1, null)]), ctx, true)).toContain('<td class="c">–</td><td>FLATNESS</td>')
    expect(pieceWisePart(sheet([char(null, 'A', '1', '', 2, 1), char(null, 'B', '1', '', 2, 1)]), ctx, true)).toContain('<td class="c">2</td><td>B</td>')
  })
  test('only a size that repeats the specification leaves the parameter', () => {
    const one = (name: string, nominal: string) => pieceWisePart(sheet([char('1', name, nominal, '±0.1', 99, 1)]), ctx, true)
    expect(one('2 X R5', '5')).toContain('<td>2 X R5</td><td class="c">5</td>')
    expect(one('Ø16', '16')).toContain('<td>Ø16</td>')
    expect(one('HOLE', 'Ø16')).toContain('<td>HOLE</td><td class="c">16</td>')
    expect(one('Ø10 HOLE', '10.5')).toContain('<td>Ø10 HOLE</td>')
  })
  test('5 pieces in one row', () => {
    const heads = html.split('<tr class="num">').slice(1).map((r) => r.split('</tr>')[0].split('class="serial"').length - 1)
    expect(heads).toEqual([5, 5, 5, 5])
  })
  test('part code, company logo and full piece numbers', () => {
    expect(html).toContain('Part Code:</span> GJ-1001')
    expect(html).not.toContain('Die No')
    expect(html).not.toContain('W.O. No')
    expect(html).toContain('All dimensions are in mm')
    expect(html).toContain(`<img class="logo" src="${LOGO}"`)
    expect(html).toContain('PI-1252-1-20-020')
  })
  test('only a real image is accepted as the logo', () => {
    const s = sheet(rows)
    s.company = { name: 'X', logoUrl: 'data:image/png;base64,AA" onerror="alert(1)' }
    expect(pieceWisePart(s, ctx, true)).not.toContain('onerror')
  })
  test('A4, and every piece and dimension is printed once however many pages', () => {
    const many = Array.from({ length: 60 }, (_, i) => char(String(i + 1), `DIM${i + 1}X LONG PARAMETER NAME`, '10', '±0.1', 10.1, 9.9))
    const long = pieceWisePart(sheet(many, 20), ctx, true)
    expect(qualityDocument('t', [long])).toContain('@page{size:A4 landscape')
    expect(pagesOf(long)).toBeGreaterThan(2)
    for (let i = 1; i <= 60; i++) expect(long.split(`>DIM${i}X `).length - 1).toBe(4)
  })
})

test('the forms keep room at the sides, so the print area does not cut the outer lines', () => {
  expect(qualityDocument('t', [])).toContain('.part{box-sizing:border-box;padding:0 1mm}')
})

describe('setting approval report (F QA 11)', () => {
  const saved = (productParams: unknown[]): SettingApprovalDoc => ({ approvalNo: 'SA-1', status: 'PENDING', machineParams: [], productParams })
  const param = (productCharacteristic: string, productSpecification: string, up: number | null, low: number | null) =>
    ({ productCharacteristic, productSpecification, toleranceUpperMm: up, toleranceLowerMm: low, instrument: 'Vernier' })

  test('a setup of a batch: logo, balloon number in Sr. No., size only in the specification', () => {
    const html = setupApprovalPart(sheet(rows, 5), ctx, true)
    expect(html).toContain('<td class="c">43</td><td>DISTANCE</td><td class="c">5</td><td class="c">5.5</td>')
    expect(html).toContain('<img class="logo"')
    expect(html).toContain('Globe Overseas')
  })
  test('a saved report: balloon and size are read from its texts', () => {
    const html = settingApprovalPart(saved([param('#12 BORE', '16 +0.07/-0.00', 16.07, 16), param('#13 PIN', '20 h6', 20, 19.987)]), false, withLetterhead(ctx, { name: 'Globe', logoUrl: LOGO }))
    expect(html).toContain('<td class="c">12</td><td>BORE</td><td class="c">16</td>')
    expect(html).toContain('<td class="c">13</td><td>PIN</td><td class="c">20</td>')
    expect(html).toContain('<img class="logo"')
  })
  test('texts that are not a tolerance, or have no limits, stay whole', () => {
    const html = settingApprovalPart(saved([param('RADIUS', '2 X R5', 5.1, 4.9), param('BORE', '16 ±0.1', null, null), param('CHAMFER', '1 x 45° ±0.2', 1.2, 0.8)]), false, ctx)
    expect(html).toContain('>2 X R5<')
    expect(html).toContain('>16 ±0.1<')
    expect(html).toContain('>1 x 45°<')
  })
  test('the empty form has no numbers in the characteristic rows', () => {
    expect(settingApprovalPart(null, false, ctx)).toContain('<tr><td class="c"></td><td></td>')
  })
})
