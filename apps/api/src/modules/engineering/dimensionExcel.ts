// Third way to enter a drawing's dimensions (besides AI reading and typing them in): Excel.
//   - Blank template → fill one row per dimension → upload → rows are ADDED
//   - Current dimensions (AI / manual / Excel) → edit in Excel → upload → rows are UPDATED, new rows ADDED and
//     rows deleted from the sheet REMOVED. A hidden ID column links each line to its dimension; removals only
//     happen for such a sheet (one with IDs), so uploading a blank template can never wipe the list.
// Every upload is previewed first (new / updated / unchanged / removed / errors). Saved rows go through the same
// resolver as typed ones (limits, criticality, gauge). New rows and changed rows are NOT verified — a person
// ticks them off against the drawing; unchanged rows keep their tick, and operation links are kept.
import ExcelJS from 'exceljs'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingDimensions, dimensionTypeEnum } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { loadRevision, recompute, dimensionColumns, type DimensionInput, type DimensionType } from './engineeringFlow.service'

const DATA_SHEET = 'Dimensions'
const MAX_ROWS = 1000
const DIMENSION_TYPES = dimensionTypeEnum.enumValues
const LIMIT_TYPES = ['BILATERAL', 'MIN', 'MAX', 'REF', 'BASIC'] as const
const UNITS = ['mm', 'inch', 'deg', 'µm'] as const
const ID_HEADER = 'ID (do not change)'

/** Sheet columns: key, header, width, help text. Order = column order in the sheet; the ID column comes last (hidden). */
const COLUMNS = [
  { key: 'balloonNo', header: 'Balloon No', width: 11, help: 'Balloon number on the drawing, e.g. 1, 2, 3A' },
  { key: 'dimensionName', header: 'Dimension *', width: 22, help: 'Required. What is measured, e.g. Ø25 OD, Length 120, M10x1.5' },
  { key: 'featureDescription', header: 'Feature', width: 24, help: 'Optional, e.g. Bearing seat, Keyway' },
  { key: 'dimensionType', header: 'Type *', width: 12, help: `Required. One of: ${DIMENSION_TYPES.join(', ')}` },
  { key: 'nominalValue', header: 'Nominal', width: 11, help: 'Number only, e.g. 25 or 25.4' },
  { key: 'toleranceText', header: 'Tolerance', width: 14, help: 'As printed: ±0.05, +0.1/-0, h6, H7, min, max' },
  { key: 'limitType', header: 'Limit type', width: 12, help: `Optional: ${LIMIT_TYPES.join(', ')} (empty = from the tolerance)` },
  { key: 'unit', header: 'Unit', width: 8, help: `${UNITS.join(', ')} (empty = mm)` },
  { key: 'quantity', header: 'Qty', width: 6, help: 'How many identical features (4X → 4). Empty = 1' },
  { key: 'isCritical', header: 'Critical (Y/N)', width: 13, help: 'Y for critical / special characteristics' },
  { key: 'measuringInstrument', header: 'Instrument', width: 18, help: 'e.g. Vernier, Micrometer, Bore gauge, CMM' },
  { key: 'surfaceFinishRa', header: 'Ra', width: 7, help: 'Surface finish Ra, e.g. 1.6' },
  { key: 'gdtSymbol', header: 'GD&T', width: 10, help: 'e.g. ⊥ ∥ ⌖ ◎ ⌭ (or text: PERPENDICULARITY)' },
  { key: 'datumReference', header: 'Datum', width: 8, help: 'e.g. A, A-B' },
  { key: 'notes', header: 'Notes', width: 30, help: 'Anything else' },
  { key: 'id', header: ID_HEADER, width: 38, help: 'Links the row to its dimension — keep it as is; leave empty on new rows' },
] as const
type ColumnKey = (typeof COLUMNS)[number]['key']
type ValueKey = Exclude<ColumnKey, 'id'>
const VALUE_KEYS = COLUMNS.map(c => c.key).filter((k): k is ValueKey => k !== 'id')

export type ImportRowStatus = 'NEW' | 'UPDATED' | 'UNCHANGED' | 'ERROR'

export interface ImportRow {
  row: number
  values: Partial<Record<ColumnKey, string>>
  status: ImportRowStatus
  /** Fields that differ from the dimension on the drawing (UPDATED rows) */
  changed: ValueKey[]
  errors: string[]
  warnings: string[]
}

type DimRow = Awaited<ReturnType<typeof currentDimensions>>[number]

const currentDimensions = (revisionId: string) =>
  db.select(dimensionColumns).from(drawingDimensions).where(eq(drawingDimensions.revisionId, revisionId))

/** A stored dimension as the sheet shows it (same text a re-upload is compared with). */
const asSheetValues = (d: DimRow): Record<ValueKey, string> => ({
  balloonNo: d.balloonNo ?? '',
  dimensionName: d.dimensionName ?? '',
  featureDescription: d.featureDescription ?? '',
  dimensionType: d.dimensionType ?? '',
  nominalValue: d.nominalValue ?? '',
  toleranceText: d.toleranceText ?? '',
  limitType: d.limitType ?? '',
  unit: d.unit ?? 'mm',
  quantity: String(d.quantity ?? 1),
  isCritical: d.isCritical ? 'Y' : 'N',
  measuringInstrument: d.measuringInstrument ?? '',
  surfaceFinishRa: d.surfaceFinishRa ?? '',
  gdtSymbol: d.gdtSymbol ?? '',
  datumReference: d.datumReference ?? '',
  notes: d.notes ?? '',
})

/** Same value? Numbers compare as numbers (Excel turns 25.0 into 25), Y/N and enums case-insensitively. */
const sameValue = (key: ValueKey, a: string | undefined, b: string | undefined) => {
  const x = (a ?? '').trim(), y = (b ?? '').trim()
  if (key === 'unit') return (x || 'mm') === (y || 'mm')
  if (key === 'quantity') return (Number(x) || 1) === (Number(y) || 1)
  if (key === 'isCritical') return /^(y|yes|true|1)$/i.test(x) === /^(y|yes|true|1)$/i.test(y)
  if (key === 'dimensionType' || key === 'limitType') return x.toUpperCase() === y.toUpperCase()
  const nx = Number(x.replace(',', '.')), ny = Number(y.replace(',', '.'))
  if (x && y && Number.isFinite(nx) && Number.isFinite(ny)) return nx === ny
  return x === y
}

/**
 * The .xlsx for a revision: a blank template (`current` = false) or the revision's current dimensions to edit
 * and upload again. Both carry an Instructions sheet.
 */
export const buildDimensionTemplate = async (revisionId: string, current = false) => {
  const rev = await loadRevision(revisionId)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CNC MES'

  const sheet = wb.addWorksheet(DATA_SHEET, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = COLUMNS.map(c => ({ header: c.header, key: c.key, width: c.width }))
  const header = sheet.getRow(1)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }
  COLUMNS.forEach((c, i) => { header.getCell(i + 1).note = c.help })
  sheet.getColumn(COLUMNS.length).hidden = true

  let rowCount = 0
  if (current) {
    const dims = (await currentDimensions(revisionId)).sort((a, b) =>
      (a.balloonNo ?? '').localeCompare(b.balloonNo ?? '', undefined, { numeric: true }))
    for (const d of dims) sheet.addRow({ ...asSheetValues(d), id: d.id })
    rowCount = dims.length
  }

  // Dropdowns on the data rows (existing ones + room to add)
  const list = (values: readonly string[]) => ({ type: 'list' as const, allowBlank: true, formulae: [`"${values.join(',')}"`] })
  const colOf = (key: ColumnKey) => String.fromCharCode(65 + COLUMNS.findIndex(c => c.key === key))
  for (let r = 2; r <= Math.min(MAX_ROWS, rowCount + 300) + 1; r++) {
    sheet.getCell(`${colOf('dimensionType')}${r}`).dataValidation = list(DIMENSION_TYPES)
    sheet.getCell(`${colOf('limitType')}${r}`).dataValidation = list(LIMIT_TYPES)
    sheet.getCell(`${colOf('unit')}${r}`).dataValidation = list(UNITS)
    sheet.getCell(`${colOf('isCritical')}${r}`).dataValidation = list(['Y', 'N'])
  }

  const help = wb.addWorksheet('Instructions')
  help.columns = [{ width: 22 }, { width: 95 }]
  help.addRow([`Drawing ${rev.itemCode ?? ''} — Rev ${rev.revision}`]).font = { bold: true, size: 13 }
  if (current) {
    help.addRow([`These are the ${rowCount} dimensions on the drawing. Edit them, add rows at the bottom, delete rows you do not want, then upload the file.`])
    help.addRow(['Rows you change and new rows must be verified (ticked) again on the drawing page; unchanged rows keep their tick.'])
    help.addRow(['Deleted rows are removed after you confirm the upload. Keep the hidden ID column — it links each row to its dimension.'])
  } else {
    help.addRow(['Fill one row per dimension on the "Dimensions" sheet, then upload the file on the drawing page.'])
    help.addRow(['Imported rows are suggestions: tick them off (verify) before the drawing can be approved.'])
  }
  help.addRow([])
  help.addRow(['Column', 'How to fill it']).font = { bold: true }
  COLUMNS.filter(c => c.key !== 'id').forEach(c => help.addRow([c.header, c.help]))
  help.addRow([])
  help.addRow(['Example rows']).font = { bold: true }
  help.addRow(COLUMNS.filter(c => c.key !== 'id').map(c => c.header)).font = { italic: true }
  help.addRow(['1', 'Ø25 OD', 'Bearing seat', 'DIAMETER', '25', 'h6', '', 'mm', '1', 'Y', 'Micrometer', '0.8', '', '', ''])
  help.addRow(['2', 'Length 120', '', 'LENGTH', '120', '±0.1', '', 'mm', '1', 'N', 'Vernier', '', '', '', ''])
  help.addRow(['3', 'M10x1.5', 'Tapped hole', 'THREAD', '10', '6H', '', 'mm', '4', 'N', 'Thread plug gauge', '', '', '', ''])

  const buffer = Buffer.from(await wb.xlsx.writeBuffer())
  const base = (rev.itemCode ?? 'drawing').replace(/[^A-Za-z0-9_-]+/g, '_')
  const fileName = `${current ? 'dimensions-current' : 'dimensions-template'}-${base}-rev${rev.revision}.xlsx`
  return { buffer, fileName }
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(t => t.text).join('').trim()
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text).trim()
    if (v instanceof Date) return v.toISOString().slice(0, 10)
  }
  return String(v).trim()
}

/** Reads the uploaded sheet into rows with per-row errors (columns matched by header text). */
const readRows = async (file: Buffer): Promise<ImportRow[]> => {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer)
  } catch {
    throw new AppError('Could not read the file — upload the .xlsx downloaded from the drawing page', 400)
  }
  const sheet = wb.getWorksheet(DATA_SHEET) ?? wb.worksheets[0]
  if (!sheet) throw new AppError('The file has no sheets', 400)

  const headerOf = (s: string) => s.replace(/\*/g, '').trim().toLowerCase()
  const colByKey = new Map<ColumnKey, number>()
  sheet.getRow(1).eachCell((cell, col) => {
    const match = COLUMNS.find(c => headerOf(c.header) === headerOf(cellText(cell.value)))
    if (match) colByKey.set(match.key, col)
  })
  if (!colByKey.has('dimensionName')) throw new AppError('Header "Dimension" not found — use the file from the drawing page', 400)

  const rows: ImportRow[] = []
  sheet.eachRow((row, r) => {
    if (r === 1) return
    const values: ImportRow['values'] = {}
    for (const [key, col] of colByKey) {
      const text = cellText(row.getCell(col).value)
      if (text) values[key] = text
    }
    // A row with only an ID left (values cleared) counts as deleted, like a removed row
    if (!Object.keys(values).some(k => k !== 'id')) return
    const errors: string[] = []
    if (!values.dimensionName) errors.push('Dimension is required')
    const type = (values.dimensionType ?? '').toUpperCase()
    if (!type) errors.push('Type is required')
    else if (!DIMENSION_TYPES.includes(type as DimensionType)) errors.push(`Type "${values.dimensionType}" is not one of ${DIMENSION_TYPES.join(', ')}`)
    if (values.limitType && !LIMIT_TYPES.includes(values.limitType.toUpperCase() as (typeof LIMIT_TYPES)[number])) errors.push(`Limit type "${values.limitType}" is not valid`)
    if (values.quantity && !/^\d+$/.test(values.quantity)) errors.push('Qty must be a whole number')
    if (values.nominalValue && !/^[+-]?\d+([.,]\d+)?$/.test(values.nominalValue)) errors.push('Nominal must be a number')
    if (values.isCritical && !/^(y|n|yes|no|true|false|1|0)$/i.test(values.isCritical)) errors.push('Critical must be Y or N')
    if (values.balloonNo && values.balloonNo.length > 10) errors.push('Balloon No is too long (max 10)')
    rows.push({ row: r, values, status: errors.length ? 'ERROR' : 'NEW', changed: [], errors, warnings: [] })
  })
  if (rows.length > MAX_ROWS) throw new AppError(`Too many rows (${rows.length}); at most ${MAX_ROWS} per file`, 400)
  return rows
}

/** Sheet values → dimension input (only the columns the sheet carries). */
const toInput = (v: ImportRow['values']): DimensionInput & { dimensionName: string; dimensionType: DimensionType } => ({
  balloonNo: v.balloonNo ?? null,
  dimensionName: (v.dimensionName ?? '').slice(0, 100),
  featureDescription: v.featureDescription?.slice(0, 300) ?? null,
  dimensionType: (v.dimensionType ?? 'OTHER').toUpperCase() as DimensionType,
  nominalValue: v.nominalValue?.replace(',', '.') ?? null,
  toleranceText: v.toleranceText?.slice(0, 60) ?? null,
  limitType: v.limitType?.toUpperCase() ?? null,
  unit: v.unit ?? 'mm',
  quantity: v.quantity ? Number(v.quantity) : 1,
  isCritical: /^(y|yes|true|1)$/i.test(v.isCritical ?? ''),
  measuringInstrument: v.measuringInstrument?.slice(0, 200) ?? null,
  surfaceFinishRa: v.surfaceFinishRa?.slice(0, 20) ?? null,
  gdtSymbol: v.gdtSymbol?.slice(0, 20) ?? null,
  datumReference: v.datumReference?.slice(0, 20) ?? null,
  notes: v.notes ?? null,
})

/**
 * Preview (confirm = false): every row with its status (new / updated / unchanged / error) and, for a sheet of
 * current dimensions, the dimensions that would be removed. Nothing is saved.
 * Apply (confirm = true): refused while any row has an error; otherwise adds, updates and removes in one transaction.
 */
export const importDimensions = async (revisionId: string, file: Buffer, confirm: boolean) => {
  await loadRevision(revisionId)
  const rows = await readRows(file)
  const existing = await currentDimensions(revisionId)
  const byId = new Map(existing.map(d => [d.id, d]))

  // Match rows to dimensions by the hidden ID
  const seenIds = new Map<string, number>()
  for (const r of rows) {
    const id = r.values.id
    if (!id) continue
    const dim = byId.get(id)
    if (!dim) { r.errors.push('This ID is not a dimension of this drawing revision (copied from another file?) — clear the ID to add it as new'); r.status = 'ERROR'; continue }
    if (seenIds.has(id)) { r.errors.push(`Same ID as row ${seenIds.get(id)} — clear the ID on the copy to add it as a new dimension`); r.status = 'ERROR'; continue }
    seenIds.set(id, r.row)
    if (r.status === 'ERROR') continue
    const stored = asSheetValues(dim)
    r.changed = VALUE_KEYS.filter(k => !sameValue(k, r.values[k], stored[k]))
    r.status = r.changed.length ? 'UPDATED' : 'UNCHANGED'
  }

  // Removed = dimensions not in a sheet that carries IDs (a blank template never removes anything)
  const isCurrentSheet = rows.some(r => r.values.id)
  const removed = isCurrentSheet
    ? existing.filter(d => !seenIds.has(d.id)).map(d => ({ id: d.id, balloonNo: d.balloonNo, dimensionName: d.dimensionName, linked: !!d.routingOperationId }))
    : []

  // Balloons used twice (in the file, or by a dimension the file does not touch)
  const balloonOwner = new Map<string, string>()
  existing.filter(d => !seenIds.has(d.id) && !removed.some(x => x.id === d.id)).forEach(d => d.balloonNo && balloonOwner.set(d.balloonNo.trim(), 'the drawing'))
  for (const r of rows) {
    const b = r.values.balloonNo?.trim()
    if (!b) continue
    const owner = balloonOwner.get(b)
    if (owner) r.warnings.push(`Balloon #${b} is also used by ${owner}`)
    else balloonOwner.set(b, `row ${r.row}`)
  }

  const counts = {
    total: rows.length,
    new: rows.filter(r => r.status === 'NEW').length,
    updated: rows.filter(r => r.status === 'UPDATED').length,
    unchanged: rows.filter(r => r.status === 'UNCHANGED').length,
    errors: rows.filter(r => r.status === 'ERROR').length,
    removed: removed.length,
  }
  const preview = { rows, removed, counts, isCurrentSheet, applied: false }
  if (!confirm) return preview
  if (counts.errors) throw new AppError(`Fix the ${counts.errors} row(s) with errors and upload again`, 422)
  if (!counts.new && !counts.updated && !counts.removed) throw new AppError('Nothing to change — the sheet matches the drawing', 400)

  // Resolve limits / instrument before the transaction (reads only)
  const inserts = await Promise.all(rows.filter(r => r.status === 'NEW').map(async r => ({
    ...(await recompute(revisionId, toInput(r.values))), revisionId, source: 'EXCEL',
  })))
  const updates = await Promise.all(rows.filter(r => r.status === 'UPDATED').map(async r => {
    const dim = byId.get(r.values.id!)!
    // Keep what the sheet does not carry (inside / outside, size-table data, operation link)
    const values = await recompute(revisionId, { ...dim, ...toInput(r.values) })
    return { id: dim.id, values, routingOperationId: dim.routingOperationId }
  }))

  await db.transaction(async (tx) => {
    if (inserts.length) await tx.insert(drawingDimensions).values(inserts)
    for (const u of updates) {
      // Changed in Excel → back to "not verified": someone ticks it against the drawing again
      await tx.update(drawingDimensions)
        .set({ ...u.values, routingOperationId: u.routingOperationId, verifiedAt: null, verifiedBy: null, updatedAt: new Date() })
        .where(and(eq(drawingDimensions.id, u.id), eq(drawingDimensions.revisionId, revisionId)))
    }
    if (removed.length) {
      await tx.delete(drawingDimensions)
        .where(and(eq(drawingDimensions.revisionId, revisionId), inArray(drawingDimensions.id, removed.map(r => r.id))))
    }
  })
  return { ...preview, applied: true }
}
