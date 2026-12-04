// Run: bun test   (from apps/api) — company prefix on document numbers, GRN lot numbers, counter names (no database)
import { test, expect } from 'bun:test'
import { formatNumber, gstNumberProblem } from '../src/utils/documentNumber'
import { grnLotBase, grnLotNo, lotQtyText } from '../src/modules/procurement/controllers/grn.controller'
import { describeCounter } from '../src/modules/admin/counters'

const PO = { prefix: 'PO', year: 'YY' as const, separator: '-' as const, padLength: 5, resetEachYear: false }

test('the company prefix goes first, in the document\'s own separator', () => {
  expect(formatNumber(PO, 1, '2026-12-04')).toBe('PO-26-00001')
  expect(formatNumber(PO, 1, '2026-12-04', 'GO')).toBe('GO-PO-26-00001')
  expect(formatNumber({ ...PO, separator: '/', year: 'FY' }, 7, '2026-12-04', 'GO')).toBe('GO/PO/26-27/00007')
})

test('the company prefix counts toward the 16 characters of a GST invoice', () => {
  const INV = { ...PO, prefix: 'INV' }
  expect(gstNumberProblem(INV, 'GO')).toBeNull()            // GO-INV-26-99999 = 15
  expect(gstNumberProblem(INV, 'GLOBEX')).not.toBeNull()    // GLOBEX-INV-26-99999 = 19
})

test('GRN lot number: L<vendor prefix><challan>-<count>-<qty>, spaces and odd characters dropped', () => {
  expect(grnLotBase('PI', '4521')).toBe('LPI4521-')
  expect(grnLotBase('PI', ' DC 45/21 ')).toBe('LPIDC45/21-')
  expect(grnLotBase('', '')).toBe('LV0-')
  expect(grnLotNo('LPI4521-', 1, 100)).toBe('LPI4521-001-100')
  expect(grnLotNo('LPI4521-', 12, '12.5')).toBe('LPI4521-012-12.5')
  expect(lotQtyText('40.000')).toBe('40')
})

test('counters are named and grouped', () => {
  expect(describeCounter('PURCHASE_ORDER').group).toBe('Documents')
  expect(describeCounter('PURCHASE_ORDER@FY2026').period).toBe('FY 2026-27')
  expect(describeCounter('BATCH:7845-A')).toMatchObject({ group: 'Batches', label: 'Batches of part 7845-A' })
  expect(describeCounter('ITEM_GI')).toMatchObject({ group: 'Master codes', label: 'Item code (in-house)' })
})

test('more separators: "_", "." or none', () => {
  expect(formatNumber({ ...PO, separator: '_' }, 3, '2026-12-04', 'GO')).toBe('GO_PO_26_00003')
  expect(formatNumber({ ...PO, separator: '' }, 3, '2026-12-04')).toBe('PO2600003')
})
