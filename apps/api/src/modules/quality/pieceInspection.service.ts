// Inspection results per piece. A report (Excel / CSV — e.g. a CMM export or the inspector's sheet) is matched
// row by row to a piece by lot no. + piece no. (or the serial), and column by column to the drawing's dimensions
// by balloon number (else by name). Each value is judged against the dimension's limits → OK / NG; text values
// (OK, NG, GO, NO-GO…) are taken as written. The latest value per piece and characteristic counts.
import ExcelJS from 'exceljs'
import fs from 'fs/promises'
import path from 'path'
import { and, asc, eq, ilike, inArray, or, desc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  productionLots, productionPieces, pieceOperations, pieceMeasurements, jobTimeLogs, workOrders, items, jobCards,
  operations, machines, employees, materialLots, drawingDimensions, inspections,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { findPrimaryRevision } from '@/modules/engineering/drawingLinks'

const OK_WORDS = new Set(['OK', 'ACCEPT', 'ACCEPTED', 'GO', 'PASS', 'YES', 'Y'])
const NG_WORDS = new Set(['NG', 'NOT OK', 'REJECT', 'REJECTED', 'NO GO', 'NO-GO', 'NOGO', 'FAIL', 'NO', 'N'])
const MAX_ROWS = 5000

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(/[^\d.+-eE]/g, ''))
  return Number.isFinite(n) && /\d/.test(String(v)) ? n : null
}

type Dim = typeof drawingDimensions.$inferSelect

/** Lower / upper limit of a dimension: its resolved limits, else nominal ± tolerances. */
const limitsOf = (d: Dim) => {
  let lower = num(d.lowerLimit)
  let upper = num(d.upperLimit)
  const nominal = num(d.nominalValue)
  if ((lower === null || upper === null) && nominal !== null) {
    const plus = num(d.tolerancePlus)
    const minus = num(d.toleranceMinus)
    if (upper === null && plus !== null) upper = nominal + Math.abs(plus)
    if (lower === null && minus !== null) lower = nominal - Math.abs(minus)
  }
  if (d.limitType === 'MIN') upper = null
  if (d.limitType === 'MAX') lower = null
  return { lower, upper, nominal }
}

const judge = (measured: number | null, text: string | null, lower: number | null, upper: number | null): 'OK' | 'NG' | null => {
  if (measured !== null) {
    if (lower === null && upper === null) return null
    if (lower !== null && measured < lower - 1e-9) return 'NG'
    if (upper !== null && measured > upper + 1e-9) return 'NG'
    return 'OK'
  }
  const t = text?.trim().toUpperCase() ?? ''
  if (OK_WORDS.has(t)) return 'OK'
  if (NG_WORDS.has(t)) return 'NG'
  return null
}

/** Dimensions of the lot's item (its primary drawing revision), in balloon order. */
const dimensionsForLot = async (lotId: string) => {
  const [lot] = await db.select({ id: productionLots.id, lotNo: productionLots.lotNo, woId: productionLots.woId, itemId: workOrders.itemId })
    .from(productionLots).innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .where(eq(productionLots.id, lotId)).limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  const rev = await findPrimaryRevision(db, lot.itemId)
  const dims = rev ? await db.select().from(drawingDimensions).where(eq(drawingDimensions.revisionId, rev.id)) : []
  const balloonKey = (b: string | null) => {
    const m = /^(\d+)(.*)$/.exec(b ?? '')
    return m ? Number(m[1]) * 100 + (m[2] ? m[2].charCodeAt(0) : 0) : 1e9
  }
  dims.sort((a, b) => balloonKey(a.balloonNo) - balloonKey(b.balloonNo))
  return { lot, dims }
}

const headerOf = (d: Dim) => `${d.balloonNo ? `${d.balloonNo} | ` : ''}${d.dimensionName}`

/** Excel to fill: one row per piece of the lot, one column per dimension, limits in the second row. */
export const measurementTemplate = async (lotId: string) => {
  const { lot, dims } = await dimensionsForLot(lotId)
  const pieces = await db.select({ pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo })
    .from(productionPieces).where(eq(productionPieces.lotId, lotId)).orderBy(asc(productionPieces.pieceNo))
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Inspection')
  ws.addRow(['Lot No', 'Piece No', 'Serial No', ...dims.map(headerOf), 'Remarks'])
  ws.addRow(['Limits →', '', '', ...dims.map(d => {
    const { lower, upper, nominal } = limitsOf(d)
    if (lower !== null && upper !== null) return `${lower} – ${upper}`
    if (lower !== null) return `min ${lower}`
    if (upper !== null) return `max ${upper}`
    return nominal !== null ? `${nominal}` : 'OK / NG'
  }), ''])
  for (const p of pieces) ws.addRow([lot.lotNo, p.pieceNo, p.serialNo])
  ws.getRow(1).font = { bold: true }
  ws.getRow(2).font = { italic: true, color: { argb: 'FF666666' } }
  ws.columns.forEach((c, i) => { c.width = i < 3 ? 14 : 18 })
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 2 }]
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), fileName: `${lot.lotNo}-inspection.xlsx` }
}

/** Rows of an uploaded sheet as arrays of cell texts. */
const readSheet = async (filePath: string, originalName: string): Promise<string[][]> => {
  const ext = path.extname(originalName).toLowerCase()
  if (ext === '.csv' || ext === '.txt') {
    const text = await fs.readFile(filePath, 'utf8')
    const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
    return text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split(sep).map(c => c.replace(/^"|"$/g, '').trim()))
  }
  if (ext !== '.xlsx') throw new AppError('Upload an Excel (.xlsx) or CSV file', 422)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)
  const ws = wb.worksheets[0]
  if (!ws) throw new AppError('The file has no sheet', 422)
  const rows: string[][] = []
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = []
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      const v = cell.value as unknown
      const text = v && typeof v === 'object' && 'result' in (v as object) ? (v as { result: unknown }).result
        : v && typeof v === 'object' && 'richText' in (v as object) ? (v as { richText: { text: string }[] }).richText.map(r => r.text).join('')
        : v
      cells[col - 1] = text === null || text === undefined ? '' : String(text).trim()
    })
    rows.push(cells)
  })
  return rows
}

export interface UploadOptions { lotId?: string | null; jobCardId?: string | null; inspectionType?: 'FIRST_PIECE' | 'PATROL' | 'FINAL'; userId: string; employeeId: string | null; source?: 'UPLOAD' | 'MANUAL' }

export interface MeasurementRow { pieceId: string; dimensionId?: string | null; characteristic?: string | null; measured?: number | null; measuredText?: string | null; instrument?: string | null }

/** Stores measurements (latest per piece + characteristic wins) and updates each piece's inspection result. */
const saveMeasurements = async (rows: MeasurementRow[], dims: Dim[], opts: UploadOptions) => {
  const byId = new Map(dims.map(d => [d.id, d]))
  const now = new Date()
  const prepared = rows.map(r => {
    const d = r.dimensionId ? byId.get(r.dimensionId) : undefined
    const { lower, upper } = d ? limitsOf(d) : { lower: null, upper: null }
    return {
      pieceId: r.pieceId, jobCardId: opts.jobCardId ?? null, dimensionId: d?.id ?? null, balloonNo: d?.balloonNo ?? null,
      characteristic: d?.dimensionName ?? r.characteristic ?? 'Check',
      nominal: d?.nominalValue ?? null, lowerLimit: lower === null ? null : String(lower), upperLimit: upper === null ? null : String(upper),
      measured: r.measured === null || r.measured === undefined ? null : String(r.measured), measuredText: r.measuredText ?? null,
      result: judge(r.measured ?? null, r.measuredText ?? null, lower, upper), unit: d?.unit ?? null,
      instrument: r.instrument ?? d?.measuringInstrument ?? null, source: opts.source ?? 'UPLOAD', measuredBy: opts.userId, measuredAt: now,
    }
  })
  const pieceIds = [...new Set(prepared.map(p => p.pieceId))]
  const ngCount = prepared.filter(p => p.result === 'NG').length

  await db.transaction(async (tx) => {
    let inspectionId: string | null = null
    // An inspection record per report when it belongs to an operation and the uploader is an employee
    if (opts.jobCardId && opts.employeeId && prepared.length) {
      const [ins] = await tx.insert(inspections).values({
        inspectionNo: await generateNumber('INSPECTION', tx), jobCardId: opts.jobCardId, inspectionType: opts.inspectionType ?? 'FINAL',
        inspectorId: opts.employeeId, status: ngCount ? 'REJECTED' : 'APPROVED', inspectedAt: now,
        notes: `Piece measurements: ${pieceIds.length} piece(s), ${prepared.length} value(s), ${ngCount} NG`,
      }).returning({ id: inspections.id })
      inspectionId = ins.id
    }
    for (const p of prepared) {
      await tx.delete(pieceMeasurements).where(and(
        eq(pieceMeasurements.pieceId, p.pieceId),
        p.dimensionId ? eq(pieceMeasurements.dimensionId, p.dimensionId) : eq(pieceMeasurements.characteristic, p.characteristic),
        p.jobCardId ? eq(pieceMeasurements.jobCardId, p.jobCardId) : sql`${pieceMeasurements.jobCardId} is null`,
      ))
    }
    for (let i = 0; i < prepared.length; i += 500) {
      await tx.insert(pieceMeasurements).values(prepared.slice(i, i + 500).map(p => ({ ...p, inspectionId })))
    }
    // Piece summary: NG if any latest value is NG, OK once it has judged values and none NG
    for (const pieceId of pieceIds) {
      const [agg] = await tx.select({
        ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
        judged: sql<number>`count(*) filter (where ${pieceMeasurements.result} is not null)::int`,
      }).from(pieceMeasurements).where(eq(pieceMeasurements.pieceId, pieceId))
      await tx.update(productionPieces)
        .set({ inspectionResult: Number(agg.ng) ? 'NG' : Number(agg.judged) ? 'OK' : null })
        .where(eq(productionPieces.id, pieceId))
    }
  })
  return { values: prepared.length, pieces: pieceIds.length, ng: ngCount }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ø.]/g, '')

/**
 * Upload of an inspection report. Pieces: by "Serial No", else "Lot No" + "Piece No" (or the chosen lot + piece
 * no.). Characteristics: by the balloon number at the start of the header ("3 | Ø25", "B3", "#3"), else by name.
 */
export const uploadMeasurements = async (file: { path: string; originalname: string }, opts: UploadOptions) => {
  try {
    const rows = await readSheet(file.path, file.originalname)
    const headerIdx = rows.findIndex(r => r.some(c => /^piece\s*(no|number|#)?\.?$/i.test(c) || /^serial\s*(no|number)?\.?$/i.test(c)))
    if (headerIdx < 0) throw new AppError('No header row with "Piece No" or "Serial No" found', 422)
    const header = rows[headerIdx]
    const col = (re: RegExp) => header.findIndex(c => re.test(c))
    const lotCol = col(/^lot\s*(no|number)?\.?$/i)
    const pieceCol = col(/^piece\s*(no|number|#)?\.?$/i)
    const serialCol = col(/^serial\s*(no|number)?\.?$/i)
    const skip = new Set([lotCol, pieceCol, serialCol].filter(i => i >= 0))
    const ignored = /^(remarks?|notes?|date|time|inspector|operator|result|status)$/i

    // Lots referenced by the sheet (or the chosen one)
    const lotNos = lotCol >= 0 ? [...new Set(rows.slice(headerIdx + 1).map(r => r[lotCol]).filter(Boolean))] : []
    const lotRows = await db.select({ id: productionLots.id, lotNo: productionLots.lotNo }).from(productionLots)
      .where(opts.lotId ? eq(productionLots.id, opts.lotId) : lotNos.length ? inArray(productionLots.lotNo, lotNos) : sql`false`)
    const serials = serialCol >= 0 ? rows.slice(headerIdx + 1).map(r => r[serialCol]).filter(Boolean) : []
    const pieceRows = await db.select({ id: productionPieces.id, lotId: productionPieces.lotId, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo })
      .from(productionPieces)
      .where(or(
        lotRows.length ? inArray(productionPieces.lotId, lotRows.map(l => l.id)) : sql`false`,
        serials.length ? inArray(productionPieces.serialNo, serials.slice(0, MAX_ROWS)) : sql`false`,
      ))
    if (!pieceRows.length) throw new AppError('None of the pieces in the file exist — check the lot / serial numbers', 422)
    const firstLotId = opts.lotId ?? lotRows[0]?.id ?? pieceRows[0].lotId
    const { dims } = await dimensionsForLot(firstLotId)

    // Columns → dimensions
    const columns = header.map((h, i) => {
      if (skip.has(i) || !h || ignored.test(h)) return null
      const balloon = /^\s*(?:b|#|balloon\s*)?(\d+[a-z]?)\b/i.exec(h)?.[1]
      const name = h.includes('|') ? h.split('|').slice(1).join('|').trim() : h
      const d = (balloon && dims.find(x => (x.balloonNo ?? '').toLowerCase() === balloon.toLowerCase()))
        || dims.find(x => norm(x.dimensionName) === norm(name))
        || null
      return { index: i, header: h, dimension: d }
    }).filter((c): c is NonNullable<typeof c> => !!c)
    const unmatchedColumns = columns.filter(c => !c.dimension).map(c => c.header)

    const lotByNo = new Map(lotRows.map(l => [l.lotNo, l.id]))
    const bySerial = new Map(pieceRows.map(p => [p.serialNo, p]))
    const byLotPiece = new Map(pieceRows.map(p => [`${p.lotId}:${p.pieceNo}`, p]))
    const out: MeasurementRow[] = []
    const unknownRows: string[] = []
    for (const r of rows.slice(headerIdx + 1, headerIdx + 1 + MAX_ROWS)) {
      const pieceNo = pieceCol >= 0 ? num(r[pieceCol]) : null
      if (serialCol < 0 && pieceNo === null) continue // limits row / blank
      const lotId = lotCol >= 0 && r[lotCol] ? lotByNo.get(r[lotCol]) : opts.lotId ?? undefined
      const piece = (serialCol >= 0 && r[serialCol] ? bySerial.get(r[serialCol]) : undefined)
        ?? (lotId && pieceNo !== null ? byLotPiece.get(`${lotId}:${pieceNo}`) : undefined)
      if (!piece) {
        if (pieceNo !== null || r[serialCol]) unknownRows.push(r[serialCol] || `${r[lotCol] ?? ''} piece ${pieceNo}`)
        continue
      }
      for (const c of columns) {
        const raw = r[c.index]
        if (raw === undefined || raw === '') continue
        const measured = num(raw)
        out.push({
          pieceId: piece.id, dimensionId: c.dimension?.id ?? null, characteristic: c.dimension ? null : c.header,
          measured, measuredText: measured === null ? raw : null,
        })
      }
    }
    if (!out.length) throw new AppError('No measured values found in the file', 422)
    const saved = await saveMeasurements(out, dims, opts)
    return { ...saved, matchedColumns: columns.length - unmatchedColumns.length, unmatchedColumns, unknownRows: unknownRows.slice(0, 50) }
  } finally {
    await fs.unlink(file.path).catch(() => {})
  }
}

/** Measurements typed in for one piece. */
export const addMeasurements = async (pieceId: string, rows: Omit<MeasurementRow, 'pieceId'>[], opts: UploadOptions) => {
  const [piece] = await db.select({ lotId: productionPieces.lotId }).from(productionPieces).where(eq(productionPieces.id, pieceId)).limit(1)
  if (!piece) throw new AppError('Piece not found', 404)
  const { dims } = await dimensionsForLot(piece.lotId)
  return saveMeasurements(rows.map(r => ({ ...r, pieceId })), dims, { ...opts, source: 'MANUAL' })
}

// ── Piece history ────────────────────────────────────────────────────────────

/** Serial-number search (partial). */
export const searchPieces = async (term: string) => {
  return db.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status,
    inspectionResult: productionPieces.inspectionResult, itemCode: items.code })
    .from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .where(ilike(productionPieces.serialNo, `%${term.replace(/[%_]/g, '')}%`))
    .orderBy(asc(productionPieces.serialNo))
    .limit(20)
}

/** Everything about one piece: lot, material heat, each operation with its times, and its measurements. */
export const pieceHistory = async (idOrSerial: string) => {
  const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSerial)
  const [piece] = await db
    .select({
      id: productionPieces.id, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, status: productionPieces.status,
      inspectionResult: productionPieces.inspectionResult, rejectReason: productionPieces.rejectReason, createdAt: productionPieces.createdAt,
      lotId: productionLots.id, lotNo: productionLots.lotNo, lotQty: productionLots.qty, lotStatus: productionLots.status,
      woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name, drawingNo: items.drawingNo,
      materialLotNo: materialLots.lotNo, supplierLotNo: materialLots.supplierLotNo,
    })
    .from(productionPieces)
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .leftJoin(materialLots, eq(productionLots.materialLotId, materialLots.id))
    .where(isUuid ? eq(productionPieces.id, idOrSerial) : eq(productionPieces.serialNo, idOrSerial.trim().toUpperCase()))
    .limit(1)
  if (!piece) throw new AppError('No piece with that serial number', 404)

  const [ops, logs, measurements] = await Promise.all([
    db.select({
      jobCardId: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, isExternal: jobCards.isExternal, operationName: operations.name,
      status: pieceOperations.status, startedAt: pieceOperations.startedAt, completedAt: pieceOperations.completedAt,
      rejectReason: pieceOperations.rejectReason, operatorName: employees.name, machineName: machines.name,
    })
      .from(jobCards)
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(pieceOperations, and(eq(pieceOperations.jobCardId, jobCards.id), eq(pieceOperations.pieceId, piece.id)))
      .leftJoin(employees, eq(pieceOperations.operatorId, employees.id))
      .leftJoin(machines, eq(pieceOperations.machineId, machines.id))
      .where(eq(jobCards.woId, piece.woId))
      .orderBy(asc(jobCards.sequence)),
    db.select({ jobCardId: jobTimeLogs.jobCardId, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt,
      endedAt: jobTimeLogs.endedAt, durationSec: jobTimeLogs.durationSec })
      .from(jobTimeLogs).where(eq(jobTimeLogs.pieceId, piece.id)).orderBy(asc(jobTimeLogs.startedAt)),
    db.select().from(pieceMeasurements).where(eq(pieceMeasurements.pieceId, piece.id))
      .orderBy(desc(pieceMeasurements.measuredAt)),
  ])
  return {
    piece,
    operations: ops.map(o => {
      const mine = logs.filter(l => l.jobCardId === o.jobCardId)
      const byActivity: Record<string, number> = {}
      for (const l of mine) byActivity[l.activity] = +((byActivity[l.activity] ?? 0) + Number(l.durationSec ?? 0) / 60).toFixed(2)
      return { ...o, minutesByActivity: byActivity, timeline: mine }
    }),
    measurements: measurements.map(m => ({ ...m, measured: m.measured === null ? null : Number(m.measured),
      lowerLimit: m.lowerLimit === null ? null : Number(m.lowerLimit), upperLimit: m.upperLimit === null ? null : Number(m.upperLimit) })),
  }
}

/** Lots for pickers (upload screen), newest first. */
export const searchLots = async (term?: string) => {
  return db.select({ id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty, status: productionLots.status,
    woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name })
    .from(productionLots)
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .where(term ? or(ilike(productionLots.lotNo, `%${term}%`), ilike(workOrders.woNo, `%${term}%`), ilike(items.code, `%${term}%`)) : undefined)
    .orderBy(desc(productionLots.createdAt))
    .limit(30)
}
