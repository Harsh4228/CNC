import { Request, Response, NextFunction } from 'express'
import type { z } from 'zod'
import { success } from '@/utils/response'
import { operatorShiftReport, machineHourlyReport } from '../shiftReports'
import { operatorReportExcel, machineReportExcel } from '../shiftReportExcel'
import type { operatorShiftQuery, machineHourlyQuery } from '../reports.validation'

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
