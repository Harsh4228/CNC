import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, lotPieces } from '@/db/schema'
import { success } from '@/utils/response'
import type { LotPiecesQuery } from '../stores.validation'
import { pageOf, whereOf } from '../stores.helpers'
import { generateLotPieces } from '../stockBooking'

// Piece-level traceability. Visibility: quantities only — nothing to redact per role.

export const pieceController = {
  generate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await generateLotPieces(req.params.id), 'Piece IDs generated')
    } catch (err) { next(err) }
  },

  listByLot: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(lotPieces, ['id', 'pieceNo', 'sequence', 'status', 'jobCardId', 'processedAt', 'rejectReason']), lotPieces.id)
      const lotId = req.params.id
      const params: Partial<LotPiecesQuery> = req.query as unknown as LotPiecesQuery
      const { page, pageSize, offset } = pageOf(params, 100)
      const where = tq.whereWith(whereOf([
        eq(lotPieces.lotId, lotId),
        params.status ? eq(lotPieces.status, params.status) : undefined,
        params.jobCardId ? eq(lotPieces.jobCardId, params.jobCardId) : undefined,
      ]))

      const pieces = await db
        .select({
          id: lotPieces.id,
          pieceNo: lotPieces.pieceNo,
          sequence: lotPieces.sequence,
          status: lotPieces.status,
          jobCardId: lotPieces.jobCardId,
          processedAt: lotPieces.processedAt,
          rejectReason: lotPieces.rejectReason,
        })
        .from(lotPieces)
        .where(where)
        .orderBy(...tq.orderBy(lotPieces.sequence))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(lotPieces).where(where)

      // Summary counts per status (whole lot)
      const summary = await db
        .select({ status: lotPieces.status, cnt: count() })
        .from(lotPieces)
        .where(eq(lotPieces.lotId, lotId))
        .groupBy(lotPieces.status)
      const counts = Object.fromEntries(summary.map((s) => [s.status, Number(s.cnt)]))

      success(res, { items: pieces, total: Number(total), page, pageSize, counts })
    } catch (err) { next(err) }
  },

  listByJobCard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobCardId = req.params.jobCardId
      const pieces = await db
        .select({
          id: lotPieces.id,
          pieceNo: lotPieces.pieceNo,
          sequence: lotPieces.sequence,
          status: lotPieces.status,
          processedAt: lotPieces.processedAt,
          rejectReason: lotPieces.rejectReason,
          lotNo: materialLots.lotNo,
          lotId: lotPieces.lotId,
        })
        .from(lotPieces)
        .leftJoin(materialLots, eq(lotPieces.lotId, materialLots.id))
        .where(eq(lotPieces.jobCardId, jobCardId))
        .orderBy(lotPieces.sequence)

      const summary = pieces.reduce((acc, p) => {
        acc[p.status] = (acc[p.status] ?? 0) + 1
        return acc
      }, {} as Record<string, number>)

      success(res, { pieces, summary })
    } catch (err) { next(err) }
  },
}
