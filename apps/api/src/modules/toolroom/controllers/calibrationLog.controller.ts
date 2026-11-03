import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { gauges, gaugeCalibrations } from '@/db/schema'
import { paginated } from '@/utils/response'
import { calibrationColumns, type Page } from '../toolroom.types'
import { q, paging, whereAll, like } from '../toolroom.helpers'

export const calibrationLogController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(gaugeCalibrations, ['id', 'gaugeId', 'calibrationDate', 'doneBy', 'certificateNo', 'validUntil', 'result', 'notes']),
        gaugeCode: gauges.code, gaugeName: gauges.name,
      }, gaugeCalibrations.id)
      const params = q<Page & { gaugeId?: string; search?: string }>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.gaugeId ? eq(gaugeCalibrations.gaugeId, params.gaugeId) : undefined,
        params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
      ]))
      const rows = await db
        .select(calibrationColumns)
        .from(gaugeCalibrations)
        .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(gaugeCalibrations.calibrationDate)))
        .limit(pageSize)
        .offset(offset)
      const [{ total }] = await db
        .select({ total: count() })
        .from(gaugeCalibrations)
        .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
        .where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },
}
