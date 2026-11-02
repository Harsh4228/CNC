import { Request, Response, NextFunction } from 'express'
import type { z } from 'zod'
import { success } from '@/utils/response'
import { operatorShiftReport, machineHourlyReport } from '../shiftReports'
import { operatorReportExcel, machineReportExcel } from '../shiftReportExcel'
import type { operatorShiftQuery, machineHourlyQuery, myShiftQuery } from '../reports.validation'
import { AppError } from '@/middleware/errorHandler'
import { resolveEmployeeId } from '@/modules/shopfloor/shopfloorOps'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export const shiftReportController = {
  operator: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as z.infer<typeof operatorShiftQuery>
      const report = await operatorShiftReport(q.operatorId, q.date, q.shiftId)
      if (q.format === 'xlsx') {
        const { buffer, fileName } = await operatorReportExcel(report)
        res.setHeader('Content-Type', XLSX)
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        res.send(buffer)
        return
      }
      success(res, report)
    } catch (err) { next(err) }
  },

  /** The signed-in operator's own shift — the operator comes from the login, never from the request */
  mine: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as z.infer<typeof myShiftQuery>
      const operatorId = req.user?.userId ? await resolveEmployeeId(req.user.userId) : null
      if (!operatorId) throw new AppError('Your login is not linked to an employee — ask the admin to link it', 400)
      const report = await operatorShiftReport(operatorId, q.date, q.shiftId)
      if (q.format === 'xlsx') {
        const { buffer, fileName } = await operatorReportExcel(report)
        res.setHeader('Content-Type', XLSX)
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        res.send(buffer)
        return
      }
      success(res, report)
    } catch (err) { next(err) }
  },

  machine: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as z.infer<typeof machineHourlyQuery>
      const report = await machineHourlyReport(q.machineId, q.date, q.shiftId)
      if (q.format === 'xlsx') {
        const { buffer, fileName } = await machineReportExcel(report)
        res.setHeader('Content-Type', XLSX)
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        res.send(buffer)
        return
      }
      success(res, report)
    } catch (err) { next(err) }
  },
}
