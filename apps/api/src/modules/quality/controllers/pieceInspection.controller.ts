// Piece traceability: inspection report template / upload per lot, typed measurements, piece history.
import { Request, Response, NextFunction } from 'express'
import { and, asc, eq, ilike, or, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  users, productionLots, productionPieces, pieceOperations, pieceMeasurements, jobTimeLogs, workOrders, items, jobCards,
  operations, machines, employees, materialLots,
} from '@/db/schema'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import type { MeasurementUploadInput, PieceMeasurementsInput } from '../quality.validation'
import { measurementTemplate, uploadMeasurements, dimensionsForLot, saveMeasurements } from '../pieceMeasurements'

/** Who uploads: the user, and their employee record (inspection records need an inspector) */
const uploader = async (req: Request) => {
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, req.user!.userId)).limit(1)
  return { userId: req.user!.userId, employeeId: u?.employeeId ?? null }
}

export const pieceInspectionController = {
  /** Lots for pickers (upload screen), newest first. */
  lots: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const term = (req.query as { search?: string }).search
      const lots = await db.select({ id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty, status: productionLots.status,
        woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name })
        .from(productionLots)
        .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .where(term ? or(ilike(productionLots.lotNo, `%${term}%`), ilike(workOrders.woNo, `%${term}%`), ilike(items.code, `%${term}%`)) : undefined)
        .orderBy(desc(productionLots.createdAt))
        .limit(30)
      success(res, lots)
    } catch (err) { next(err) }
  },

  measurementTemplate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { buffer, fileName } = await measurementTemplate(req.params.id)
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      res.send(buffer)
    } catch (err) { next(err) }
  },

  upload: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the inspection report (.xlsx or .csv)', 422)
      const body = req.body as MeasurementUploadInput
      const result = await uploadMeasurements(req.file, { ...body, ...(await uploader(req)), source: 'UPLOAD', stage: 'FINAL' })
      success(res, result, `${result.values} values recorded on ${result.pieces} pieces`)
    } catch (err) { next(err) }
  },

  /** Measurements typed in for one piece. */
  addMeasurements: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pieceId = req.params.id
      const body = req.body as PieceMeasurementsInput
      const rows = body.rows
      const opts = { ...body, ...(await uploader(req)) }
      const [piece] = await db.select({ lotId: productionPieces.lotId }).from(productionPieces).where(eq(productionPieces.id, pieceId)).limit(1)
      if (!piece) throw new AppError('Piece not found', 404)
      const { dims } = await dimensionsForLot(piece.lotId)
      // Typed here by quality (the operator's readings come from the tablet)
      const saved = await saveMeasurements(rows.map(r => ({ ...r, pieceId })), dims, { ...opts, source: 'MANUAL', stage: 'FINAL' })
      success(res, saved, 'Measurements saved')
    } catch (err) { next(err) }
  },

  /** Serial-number search (partial). */
  searchPieces: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const term = (req.query as { search?: string }).search
      const pieces = term
        ? await db.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status,
          inspectionResult: productionPieces.inspectionResult, itemCode: items.code })
          .from(productionPieces)
          .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
          .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
          .leftJoin(items, eq(workOrders.itemId, items.id))
          .where(ilike(productionPieces.serialNo, `%${term.replace(/[%_]/g, '')}%`))
          .orderBy(asc(productionPieces.serialNo))
          .limit(20)
        : []
      success(res, pieces)
    } catch (err) { next(err) }
  },

  /** Everything about one piece: lot, material heat, each operation with its times, and its measurements. */
  pieceHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idOrSerial = req.params.serial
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
      success(res, {
        piece,
        operations: ops.map(o => {
          const mine = logs.filter(l => l.jobCardId === o.jobCardId)
          const byActivity: Record<string, number> = {}
          for (const l of mine) byActivity[l.activity] = +((byActivity[l.activity] ?? 0) + Number(l.durationSec ?? 0) / 60).toFixed(2)
          return { ...o, minutesByActivity: byActivity, timeline: mine }
        }),
        measurements: measurements.map(m => ({ ...m, measured: m.measured === null ? null : Number(m.measured),
          lowerLimit: m.lowerLimit === null ? null : Number(m.lowerLimit), upperLimit: m.upperLimit === null ? null : Number(m.upperLimit) })),
      })
    } catch (err) { next(err) }
  },
}
