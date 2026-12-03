// Run: bun test tests/masterImport.test.ts   (from apps/api) — Excel import of master data without a database:
// template columns = create-schema fields, reading a filled template, row checks, references, codes, plan limit.
import { test, expect, describe } from 'bun:test'
import ExcelJS from 'exceljs'
import { MASTER_KEYS, MASTER_SPECS, shapeOf, headerText, type MasterSpec } from '../src/modules/master/masterImportSpecs'
import { buildMasterTemplate, readMasterSheet } from '../src/modules/master/masterImportExcel'
import {
  checkRows, applyMachineLimit, countRows, matchRef, dateValue, numberValue, enumValue,
  type ExistingRecord, type RefLists, type SheetRow,
} from '../src/modules/master/masterImportRows'

const CUST_ID = '11111111-1111-4111-8111-111111111111'
const MAT_ID = '22222222-2222-4222-8222-222222222222'
const refs: RefLists = {
  customer: [
    { id: CUST_ID, code: 'C001', name: 'Precision Pumps' },
    { id: '33333333-3333-4333-8333-333333333333', code: 'C002', name: 'Twin Co' },
    { id: '44444444-4444-4444-8444-444444444444', code: 'C003', name: 'Twin Co' },
  ],
  material: [{ id: MAT_ID, code: 'MI001', name: 'EN8 round bar 40' }],
  scrapType: [],
}
const none = new Map<string, ExistingRecord>()
const row = (n: number, values: Record<string, string>): SheetRow => ({ row: n, values })
const allKeys = (spec: MasterSpec) => spec.columns.map(c => c.key)

describe('template columns follow the create schemas', () => {
  for (const key of MASTER_KEYS) {
    test(`${key}: every create field has a column and every column is a create field`, () => {
      const spec = MASTER_SPECS[key]
      const fields = Object.keys(shapeOf(spec.schema)).filter(f => !spec.notInSheet.includes(f)).sort()
      const columns = spec.columns.filter(c => !c.matchOnly).map(c => c.target ?? c.key).sort()
      expect(columns).toEqual(fields)
    })
  }

  test('required columns are marked with *', () => {
    const c = MASTER_SPECS.customers
    expect(c.columns.map(col => headerText(c, col)).slice(0, 3)).toEqual(['Code', 'Name *', 'Contact person'])
    const items = MASTER_SPECS.items
    // Item codes are generated: the Code column only finds an item to update
    expect(headerText(items, items.columns[0])).toBe('Code')
    expect(headerText(items, items.columns[1])).toBe('Item type *')
    const tools = MASTER_SPECS.tools
    expect(headerText(tools, tools.columns.find(x => x.key === 'costPerUnit')!)).toBe('Cost per tool (₹) *')
    expect(headerText(tools, tools.columns.find(x => x.key === 'lifeUnit')!)).toBe('Life unit')
  })

  test('the example row of every template passes its own schema', () => {
    for (const key of MASTER_KEYS) {
      const spec = MASTER_SPECS[key]
      const values = Object.fromEntries(spec.columns.filter(c => c.example).map(c => [c.key, c.example!]))
      if (key === 'items') values.customer = 'C001'
      const [r] = checkRows({ spec, rows: [row(2, values)], headerKeys: allKeys(spec), refs, existing: none, mode: 'create' })
      expect({ key, errors: r.errors }).toEqual({ key, errors: [] })
    }
  })
})

describe('reading the Excel file', () => {
  /** Types rows under the example (row 3 on), as a person would in the template */
  const fill = async (spec: MasterSpec, rows: (string | number | Date | null)[][]) => {
    const { buffer } = await buildMasterTemplate(spec)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const sheet = wb.getWorksheet(spec.sheet)!
    rows.forEach((r, i) => { sheet.getRow(3 + i).values = r })
    return Buffer.from(await wb.xlsx.writeBuffer())
  }

  test('template has the data sheet with headers and an Instructions sheet', async () => {
    const spec = MASTER_SPECS.vendors
    const { buffer, fileName } = await buildMasterTemplate(spec)
    expect(fileName).toBe('vendors-import-template.xlsx')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    expect(wb.worksheets.map(w => w.name)).toEqual(['Vendors', 'Instructions'])
    expect(wb.getWorksheet('Vendors')!.getRow(1).getCell(1).value).toBe('Code')
    expect(wb.getWorksheet('Vendors')!.getRow(2).getCell(1).value).toBe('V001')
  })

  test('an untouched example row is skipped; a file with only it has no rows', async () => {
    const spec = MASTER_SPECS.customers
    const { buffer } = await buildMasterTemplate(spec)
    await expect(readMasterSheet(spec, buffer)).rejects.toThrow('no customers')
  })

  test('filled rows are read by header; numbers and dates become text', async () => {
    const spec = MASTER_SPECS.gauges
    const buf = await fill(spec, [['G-9', 'Instrument', 'Micrometer', 'SN1', 'Mitutoyo', '0-25', 2150, 'Micrometer 0-25', 0, 25, 0.001, 'QC', 365, new Date(Date.UTC(2025, 2, 31)), null, null, 'VALID', 'Y']])
    const { rows, headerKeys } = await readMasterSheet(spec, buf)
    expect(rows).toHaveLength(1)
    expect(rows[0].row).toBe(3)
    expect(rows[0].values).toMatchObject({ code: 'G-9', category: 'Instrument', rangeText: '0-25', price: '2150', rangeMax: '25', leastCount: '0.001', lastCalibratedAt: '2025-03-31', isActive: 'Y' })
    expect(headerKeys).toContain('calibrationStatus')
  })

  test('a missing required column is refused; garbage is refused', async () => {
    const spec = MASTER_SPECS.operations
    const wb = new ExcelJS.Workbook()
    const s = wb.addWorksheet('Operations')
    s.addRow(['Code', 'Description'])
    s.addRow(['OP1', 'x'])
    const buf = Buffer.from(await wb.xlsx.writeBuffer())
    await expect(readMasterSheet(spec, buf)).rejects.toThrow('"Name *"')
    await expect(readMasterSheet(spec, Buffer.from('not excel'))).rejects.toThrow('Could not read the file')
  })
})

describe('row checks', () => {
  const customers = MASTER_SPECS.customers
  const keys = allKeys(customers)

  test('a valid row is NEW; bad email and credit days are errors in the words of the sheet', () => {
    const rows = checkRows({
      spec: customers, headerKeys: keys, refs, existing: none, mode: 'create',
      rows: [row(2, { code: 'C010', name: 'Acme', creditTermsDays: '45' }), row(3, { code: 'C011', name: 'Bad', email: 'nope', creditTermsDays: 'abc' })],
    })
    expect(rows[0]).toMatchObject({ status: 'NEW', key: 'C010', errors: [] })
    expect(rows[0].data).toMatchObject({ code: 'C010', name: 'Acme', creditTermsDays: 45 })
    expect(rows[1].status).toBe('ERROR')
    expect(rows[1].errors).toEqual(['Email: Invalid email', 'Credit days: Enter a number'])
    expect(rows[1].data).toBeUndefined()
  })

  test('missing required fields are reported', () => {
    const [r] = checkRows({ spec: customers, headerKeys: keys, refs, existing: none, mode: 'create', rows: [row(2, { city: 'Rajkot' })] })
    // The code may be left empty: the next V#### is given
    expect(r.errors).toEqual(['Name: Required'])
  })

  test('existing code: error in create-only mode, UPDATE of the file\'s columns in upsert mode', () => {
    const existing = new Map([['c001', { id: CUST_ID, code: 'C001', isActive: true }]])
    const rows = [row(2, { code: 'c001', name: 'Precision Pumps Ltd' })]
    const [created] = checkRows({ spec: customers, headerKeys: keys, refs, existing, mode: 'create', rows })
    expect(created.status).toBe('ERROR')
    expect(created.errors[0]).toContain('C001 already exists')
    const [up] = checkRows({ spec: customers, headerKeys: ['code', 'name', 'phone'], refs, existing, mode: 'upsert', rows })
    expect(up.status).toBe('UPDATE')
    expect(up.existingId).toBe(CUST_ID)
    // Only the columns in the file: phone is cleared (empty cell), city is not touched
    expect(up.data).toEqual({ code: 'c001', name: 'Precision Pumps Ltd', phone: null })
  })

  test('the same code twice in the file', () => {
    const rows = checkRows({ spec: customers, headerKeys: keys, refs, existing: none, mode: 'create', rows: [row(2, { code: 'X1', name: 'A' }), row(3, { code: 'x1', name: 'B' })] })
    expect(rows[0].status).toBe('NEW')
    expect(rows[1].errors).toEqual(['Code x1 is also on row 2'])
    expect(countRows(rows)).toEqual({ total: 2, new: 1, update: 0, errors: 1 })
  })

  test('Y / N, enum words and Indian number / date formats', () => {
    expect(enumValue('in house')).toBe('IN_HOUSE')
    expect(enumValue('Round-bar')).toBe('ROUND_BAR')
    expect(dateValue('5/4/2025')).toBe('2025-04-05')
    expect(dateValue('2025-04-05')).toBe('2025-04-05')
    expect(numberValue('₹ 1,20,000')).toBe('120000')
    const [r] = checkRows({
      spec: MASTER_SPECS.vendors, headerKeys: allKeys(MASTER_SPECS.vendors), refs, existing: none, mode: 'create',
      rows: [row(2, { code: 'V1', name: 'Steel', vendorType: 'material', isActive: 'n', leadTimeDays: '7' })],
    })
    expect(r.data).toMatchObject({ vendorType: 'MATERIAL', isActive: false, leadTimeDays: 7 })
    const [bad] = checkRows({
      spec: MASTER_SPECS.vendors, headerKeys: allKeys(MASTER_SPECS.vendors), refs, existing: none, mode: 'create',
      rows: [row(2, { code: 'V2', name: 'X', vendorType: 'Goods', isActive: 'maybe' })],
    })
    expect(bad.errors).toEqual(['Active (Y/N): Use Y or N', 'Supplies: "GOODS" is not one of MATERIAL, SERVICE, BOTH'])
  })

  test('tool: full life remaining is left to the create rules; cost must be more than 0', () => {
    const spec = MASTER_SPECS.tools
    const base = { code: 'T1', name: 'Drill', make: 'OSG', specification: 'D10', toolType: 'Drill', costPerUnit: '900', totalLife: '400' }
    const [ok] = checkRows({ spec, headerKeys: allKeys(spec), refs, existing: none, mode: 'create', rows: [row(2, base)] })
    expect(ok.data).toMatchObject({ lifeUnit: 'PIECES', costPerUnit: '900', currentLifeRemaining: null })
    const [bad] = checkRows({ spec, headerKeys: allKeys(spec), refs, existing: none, mode: 'create', rows: [row(2, { ...base, costPerUnit: '0' })] })
    expect(bad.errors).toEqual(['Cost per tool (₹): Must be more than 0'])
  })
})

describe('references and generated codes', () => {
  const items = MASTER_SPECS.items
  const keys = allKeys(items)

  test('matchRef: code first, then a unique name; ambiguous and unknown are explained', () => {
    expect(matchRef('customer', refs.customer!, ' c001 ')).toEqual({ id: CUST_ID })
    expect(matchRef('customer', refs.customer!, 'precision pumps')).toEqual({ id: CUST_ID })
    expect(matchRef('customer', refs.customer!, 'Twin Co')).toEqual({ error: '2 customers are named "Twin Co" — use the code (C002, C003)' })
    expect(matchRef('material', refs.material!, 'EN9')).toEqual({ error: 'No material with code or name "EN9"' })
  })

  test('item: customer and raw material by code or name become ids', () => {
    const [r] = checkRows({
      spec: items, headerKeys: keys, refs, existing: none, mode: 'create',
      rows: [row(2, { itemType: 'Job work', name: 'Shaft', customer: 'Precision Pumps', rawMaterial: 'MI001', stockWeightKg: '2.5' })],
    })
    expect(r.status).toBe('NEW')
    expect(r.key).toBe('Shaft')
    expect(r.data).toMatchObject({ itemType: 'JOB_WORK', customerId: CUST_ID, rawMaterialId: MAT_ID, stockWeightKg: '2.5' })
  })

  test('item: unknown reference, and a job-work item without its customer', () => {
    const rows = checkRows({
      spec: items, headerKeys: keys, refs, existing: none, mode: 'create',
      rows: [row(2, { itemType: 'IN_HOUSE', name: 'A', customer: 'Nobody' }), row(3, { itemType: 'JOB_WORK', name: 'B' })],
    })
    expect(rows[0].errors).toEqual(['Customer: No customer with code or name "Nobody"'])
    expect(rows[1].errors).toEqual(['Customer: A job-work item needs its customer'])
  })

  test('item code: empty = new, unknown = error, existing = update (type cannot change)', () => {
    const existing = new Map([['gi0001', { id: 'x', code: 'GI0001', isActive: true, itemType: 'IN_HOUSE' }]])
    const rows = checkRows({
      spec: items, headerKeys: keys, refs, existing, mode: 'upsert',
      rows: [
        row(2, { code: 'GI0099', itemType: 'IN_HOUSE', name: 'A' }),
        row(3, { code: 'GI0001', itemType: 'IN_HOUSE', name: 'Renamed' }),
        row(4, { code: 'gi0001', itemType: 'JOB_WORK', name: 'C', customer: 'C001' }),
      ],
    })
    expect(rows[0].errors).toEqual(['No item with code GI0099 — leave the code empty to add a new item'])
    expect(rows[1].status).toBe('UPDATE')
    expect(rows[1].data).not.toHaveProperty('itemType')
    expect(rows[1].data).not.toHaveProperty('code')
    expect(rows[2].errors).toContain('Item type: GI0001 is IN_HOUSE — the type cannot be changed')
  })

  test('material scrap type by name', () => {
    const spec = MASTER_SPECS.materials
    const [r] = checkRows({
      spec, headerKeys: allKeys(spec), existing: none, mode: 'create',
      refs: { scrapType: [{ id: MAT_ID, code: 'MS', name: 'MS turnings' }] },
      rows: [row(2, { name: 'EN8 40', materialType: 'raw material', unit: 'kg', scrapType: 'ms turnings' })],
    })
    expect(r.data).toMatchObject({ materialType: 'RAW_MATERIAL', scrapTypeId: MAT_ID })
  })
})

describe('plan limit on machines', () => {
  const spec = MASTER_SPECS.machines
  const m = (n: number, extra: Record<string, string> = {}) => row(n, { code: `M${n}`, name: `M${n}`, machineType: 'VMC', ...extra })

  test('only the free places are taken; inactive machines do not count; no limit = no change', () => {
    const rows = checkRows({ spec, headerKeys: allKeys(spec), refs, existing: none, mode: 'create', rows: [m(2), m(3, { isActive: 'N' }), m(4), m(5)] })
    applyMachineLimit(rows, 2, 5)
    expect(rows.map(r => r.status)).toEqual(['NEW', 'NEW', 'NEW', 'ERROR'])
    expect(rows[3].errors[0]).toContain('Your plan allows 5 active machines')
    const again = checkRows({ spec, headerKeys: allKeys(spec), refs, existing: none, mode: 'create', rows: [m(2), m(3)] })
    expect(applyMachineLimit(again, null, null).every(r => r.status === 'NEW')).toBe(true)
  })

  test('switching an inactive machine back on takes a place; updating an active one does not', () => {
    const existing = new Map([
      ['m2', { id: 'a', code: 'M2', isActive: false }],
      ['m3', { id: 'b', code: 'M3', isActive: true }],
    ])
    const rows = checkRows({ spec, headerKeys: allKeys(spec), refs, existing, mode: 'upsert', rows: [m(2, { isActive: 'Y' }), m(3)] })
    applyMachineLimit(rows, 0, 3)
    expect(rows.map(r => r.status)).toEqual(['ERROR', 'UPDATE'])
  })
})
