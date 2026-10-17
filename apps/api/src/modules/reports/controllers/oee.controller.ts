import { Request, Response, NextFunction } from 'express'
import type { z } from 'zod'
import { success } from '@/utils/response'
import { oeeReport } from '../oee'
import type { oeeQuery } from '../reports.validation'

export const oeeController = {
  report: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as z.infer<typeof oeeQuery>
      success(res, await oeeReport(q.machineId, q.dateFrom, q.dateTo))
    } catch (err) { next(err) }
  },
}
