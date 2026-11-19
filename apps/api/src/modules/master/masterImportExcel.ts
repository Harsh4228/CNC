// Excel import of master data, step 1 (no database): the template a shop fills in, and reading an uploaded file back
// into rows. Same library and layout as the dimension sheet (engineering/dimensionExcel.ts): dark header with a
// note per column, dropdowns for fixed lists, an Instructions sheet. Row 2 holds an example; left unchanged it is
// skipped on upload, so a shop that forgets to delete it does not get a sample record.
import ExcelJS from 'exceljs'
import { AppError } from '@/middleware/errorHandler'
import { headerText, isRequired, type MasterSpec } from './masterImportSpecs'
import type { SheetRow } from './masterImportRows'

export const MAX_IMPORT_ROWS = 2000
const DROPDOWN_ROWS = 500

const columnLetter = (n: number) => {
  let s = ''
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s
  return s
}

const helpOf = (spec: MasterSpec, c: MasterSpec['columns'][number]) =>
  [isRequired(spec, c) ? 'Required.' : '', c.help].filter(Boolean).join(' ')

/** The blank template for a master: header + example row, dropdowns, Instructions sheet. */
export const buildMasterTemplate = async (spec: MasterSpec) => {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CNC MES'
  const sheet = wb.addWorksheet(spec.sheet, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = spec.columns.map(c => ({ header: headerText(spec, c), key: c.key, width: Math.max(12, Math.min(34, c.header.length + 6)) }))
  const header = sheet.getRow(1)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }
  spec.columns.forEach((c, i) => { const help = helpOf(spec, c); if (help) header.getCell(i + 1).note = help })

  const example = sheet.addRow(Object.fromEntries(spec.columns.map(c => [c.key, c.example ?? ''])))
  example.font = { italic: true, color: { argb: 'FF6B7280' } }

  spec.columns.forEach((c, i) => {
    const values = c.type === 'bool' ? ['Y', 'N'] : c.type === 'enum' ? c.options : undefined
    if (!values) return
    const col = columnLetter(i + 1)
    for (let r = 2; r <= DROPDOWN_ROWS + 1; r++) {
      sheet.getCell(`${col}${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${values.join(',')}"`] }
    }
  })

  const help = wb.addWorksheet('Instructions')
  help.columns = [{ width: 28 }, { width: 100 }]
  help.addRow([`Import ${spec.plural}`]).font = { bold: true, size: 13 }
  help.addRow([`Fill one row per ${spec.singular} on the "${spec.sheet}" sheet, then upload the file on the ${spec.plural} page (Import from Excel).`])
  help.addRow(['Columns marked * are required. Keep the header row as it is; you may delete columns you do not use (except required ones).'])
  help.addRow(['Row 2 is an example: overwrite it with your first record or delete it. If it is left unchanged it is skipped.'])
  help.addRow(['"Check file" shows every row as New, Update or Error before anything is saved. Nothing is saved while a row has an error, unless you choose to import only the valid rows.'])
  help.addRow([spec.codeGenerated
    ? `Codes of new ${spec.plural} are given automatically. To change existing ${spec.plural}, fill in their code and choose "update existing".`
    : `A code that already exists is an error, unless you choose "update existing": then that ${spec.singular} is changed to match the row.`])
  help.addRow(['When updating, only the columns in the file are changed; an empty cell clears that field.'])
  help.addRow(['Yes / no columns: Y or N. Dates: 31-03-2025 or 2025-03-31. Numbers without units (₹, kg, mm are in the header).'])
  help.addRow([`At most ${MAX_IMPORT_ROWS} rows per file.`])
  help.addRow([])
  help.addRow(['Column', 'How to fill it']).font = { bold: true }
  spec.columns.forEach(c => help.addRow([headerText(spec, c), helpOf(spec, c)]))

  const buffer = Buffer.from(await wb.xlsx.writeBuffer())
  return { buffer, fileName: `${spec.key}-import-template.xlsx` }
}

export const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(t => t.text).join('').trim()
    if ('error' in v) return ''
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text).trim()
    return ''
  }
  return String(v).trim()
}

/** Header text → column key: "Name *", "name", "NAME" all match; the field name itself is accepted too. */
const headerKey = (spec: MasterSpec, text: string) => {
  const t = text.replace(/\*/g, '').trim().toLowerCase().replace(/\s+/g, ' ')
  return spec.columns.find(c => c.header.toLowerCase() === t || c.key.toLowerCase() === t)?.key
}

/** Every column the file has still holds the template's example */
const sameAsExample = (spec: MasterSpec, keys: string[], values: Record<string, string>) =>
  spec.columns.filter(c => keys.includes(c.key)).every(c => (values[c.key] ?? '') === (c.example ?? ''))

/** Reads the uploaded file: known columns by header text, blank rows and an unchanged example row skipped. */
export const readMasterSheet = async (spec: MasterSpec, file: Buffer) => {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer)
  } catch {
    throw new AppError(`Could not read the file — upload the .xlsx template from the ${spec.plural} page`, 400)
  }
  const sheet = wb.getWorksheet(spec.sheet) ?? wb.worksheets.find(w => w.name !== 'Instructions')
  if (!sheet) throw new AppError('The file has no sheets', 400)

  const colByKey = new Map<string, number>()
  const unknownHeaders: string[] = []
  sheet.getRow(1).eachCell((cell, col) => {
    const text = cellText(cell.value)
    if (!text) return
    const key = headerKey(spec, text)
    if (key && !colByKey.has(key)) colByKey.set(key, col)
    else unknownHeaders.push(text)
  })
  const missing = spec.columns.filter(c => isRequired(spec, c) && !colByKey.has(c.key)).map(c => headerText(spec, c))
  if (missing.length) {
    throw new AppError(`The sheet has no column ${missing.map(m => `"${m}"`).join(', ')} — use the template from the ${spec.plural} page`, 400)
  }

  const rows: SheetRow[] = []
  sheet.eachRow((row, r) => {
    if (r === 1) return
    const values: Record<string, string> = {}
    for (const [key, col] of colByKey) {
      const text = cellText(row.getCell(col).value)
      if (text) values[key] = text
    }
    if (!Object.keys(values).length) return
    if (r === 2 && sameAsExample(spec, [...colByKey.keys()], values)) return
    rows.push({ row: r, values })
  })
  if (!rows.length) throw new AppError(`The sheet has no ${spec.plural} — fill one row per ${spec.singular} under the header`, 400)
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(`Too many rows (${rows.length}); at most ${MAX_IMPORT_ROWS} per file`, 400)
  return { rows, headerKeys: [...colByKey.keys()], unknownHeaders }
}
