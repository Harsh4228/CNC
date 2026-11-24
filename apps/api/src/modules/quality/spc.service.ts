// SPC / capability per dimension of an item (feature #20): the piece measurements recorded on the shop floor and
// in inspection, grouped by drawing dimension (balloon), in measuring order. spc.ts does the arithmetic.
// The Excel capability study is the "process capability" element of the PPAP pack.
import ExcelJS from 'exceljs'
import { and, asc, eq, gte, isNotNull, lte } from 'drizzle-orm'
import { db } from '@/config/database'
import { pieceMeasurements, productionPieces, productionLots, workOrders, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { spcFor, CPK_TARGET, type SpcResult } from './spc'

export interface DimensionSpc extends SpcResult {
  key: string
  dimensionId: string | null
  balloonNo: string | null
  characteristic: string
  nominal: string | null
  lsl: number | null
  usl: number | null
  unit: string | null
}

const num = (v: string | null) => (v === null || v === '' ? null : Number(v))

/** Capability of every measured dimension of an item in a period (default: everything recorded). */
export const itemSpc = async (itemId: string, opts: { from?: Date | null; to?: Date | null; subgroupSize?: number } = {}) => {
  const [item] = await db.select({ id: items.id, code: items.code, name: items.name }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const rows = await db.select({
    dimensionId: pieceMeasurements.dimensionId, balloonNo: pieceMeasurements.balloonNo, characteristic: pieceMeasurements.characteristic,
    nominal: pieceMeasurements.nominal, lsl: pieceMeasurements.lowerLimit, usl: pieceMeasurements.upperLimit,
    measured: pieceMeasurements.measured, unit: pieceMeasurements.unit, measuredAt: pieceMeasurements.measuredAt,
  })
    .from(pieceMeasurements)
    .innerJoin(productionPieces, eq(pieceMeasurements.pieceId, productionPieces.id))
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .where(and(
      eq(workOrders.itemId, itemId), isNotNull(pieceMeasurements.measured),
      opts.from ? gte(pieceMeasurements.measuredAt, opts.from) : undefined,
      opts.to ? lte(pieceMeasurements.measuredAt, opts.to) : undefined,
    ))
    .orderBy(asc(pieceMeasurements.measuredAt))
    .limit(50_000)

  // One series per dimension: the drawing dimension when linked, else balloon + characteristic
  const series = new Map<string, { head: Omit<DimensionSpc, keyof SpcResult>; values: number[] }>()
  for (const r of rows) {
    const key = r.dimensionId ?? `${r.balloonNo ?? ''}|${r.characteristic}`
    let s = series.get(key)
    if (!s) {
      s = { head: { key, dimensionId: r.dimensionId, balloonNo: r.balloonNo, characteristic: r.characteristic, nominal: r.nominal, lsl: num(r.lsl), usl: num(r.usl), unit: r.unit }, values: [] }
      series.set(key, s)
    }
    s.values.push(Number(r.measured))
  }
  const dimensions: DimensionSpc[] = [...series.values()]
    .map(s => ({ ...s.head, ...spcFor(s.values, s.head.lsl, s.head.usl, opts.subgroupSize ?? 5) }))
    .sort((a, b) => (a.balloonNo ?? '').localeCompare(b.balloonNo ?? '', undefined, { numeric: true }) || a.characteristic.localeCompare(b.characteristic))
  return {
    item, target: CPK_TARGET, dimensions,
    summary: {
      dimensions: dimensions.length,
      capable: dimensions.filter(d => d.verdict === 'CAPABLE').length,
      notCapable: dimensions.filter(d => d.verdict === 'NOT_CAPABLE').length,
      tooFew: dimensions.filter(d => d.verdict === 'TOO_FEW').length,
    },
  }
}

/** Excel capability study (PPAP element "Initial process studies"): a summary sheet + one sheet per dimension. */
export const spcExcel = async (itemId: string, opts: { from?: Date | null; to?: Date | null; subgroupSize?: number } = {}) => {
  const study = await itemSpc(itemId, opts)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CNC MES'
  const sum = wb.addWorksheet('Capability summary')
  sum.addRow([`Process capability study — ${study.item.code} ${study.item.name}`]).font = { bold: true, size: 14 }
  sum.addRow([`Generated ${new Date().toLocaleString()} · target Cpk ≥ ${CPK_TARGET}`])
  sum.addRow([])
  const head = sum.addRow(['Balloon', 'Characteristic', 'Nominal', 'LSL', 'USL', 'Unit', 'Readings', 'Mean', 'Min', 'Max', 'σ within', 'σ overall', 'Cp', 'Cpk', 'Pp', 'Ppk', 'Out of spec', 'Result'])
  head.font = { bold: true }
  for (const d of study.dimensions) {
    sum.addRow([d.balloonNo, d.characteristic, d.nominal, d.lsl, d.usl, d.unit, d.count, d.mean, d.min, d.max, d.sigmaWithin, d.sigmaOverall, d.cp, d.cpk, d.pp, d.ppk, d.outOfSpec,
      d.verdict === 'CAPABLE' ? 'Capable' : d.verdict === 'NOT_CAPABLE' ? 'Not capable' : d.verdict === 'TOO_FEW' ? 'Too few readings' : 'No limits'])
  }
  sum.columns.forEach((c, i) => { c.width = i === 1 ? 32 : 12 })
  study.dimensions.slice(0, 200).forEach((d, i) => {
    const ws = wb.addWorksheet(`${i + 1} ${d.balloonNo ?? ''} ${d.characteristic}`.replace(/[*?:\\/[\]]/g, ' ').slice(0, 31))
    ws.addRow([`${d.balloonNo ? `Balloon ${d.balloonNo} — ` : ''}${d.characteristic}`]).font = { bold: true }
    ws.addRow(['Chart', d.chart === 'XBAR_R' ? `X̄–R, subgroups of ${d.subgroupSize}` : 'Individuals / moving range'])
    if (d.limits) {
      ws.addRow(['Centre', d.limits.center, 'UCL', d.limits.ucl, 'LCL', d.limits.lcl])
      ws.addRow(['R̄ / MR̄', d.limits.rCenter, 'R UCL', d.limits.rUcl, 'R LCL', d.limits.rLcl])
    }
    ws.addRow([])
    ws.addRow([d.chart === 'XBAR_R' ? 'Subgroup' : 'Reading', d.chart === 'XBAR_R' ? 'Mean' : 'Value', d.chart === 'XBAR_R' ? 'Range' : 'Moving range', 'Out of control']).font = { bold: true }
    for (const p of d.points) ws.addRow([p.index, p.value, p.range, p.outOfControl ? 'Yes' : ''])
  })
  const buffer = Buffer.from(await wb.xlsx.writeBuffer())
  return { buffer, fileName: `capability-${study.item.code}.xlsx` }
}
