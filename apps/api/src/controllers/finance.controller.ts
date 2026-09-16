import { Request, Response, NextFunction } from 'express'
import { financeService } from '../services/finance.service'
import { success } from '../utils/response'

export const financeController = {
  async getAccountsReceivable(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await financeService.getAccountsReceivable({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize || req.query.limit) || 20,
        search: req.query.search as string | undefined,
        status: req.query.status as string | undefined,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  async recordPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await financeService.recordPayment({
        ...req.body,
        createdBy: req.user?.userId,
      })
      success(res, result, 'Payment recorded')
    } catch (err) { next(err) }
  },

  async getOverdueInvoices(req: Request, res: Response, next: NextFunction) {
    try {
      const overdue = await financeService.getOverdueInvoices()
      success(res, overdue)
    } catch (err) { next(err) }
  },

  async getCostAnalysisForOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const analysis = await financeService.getCostAnalysisForOrder(req.params.soId)
      success(res, analysis)
    } catch (err) { next(err) }
  },

  async getRevenueSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const summary = await financeService.getRevenueSummary()
      success(res, summary)
    } catch (err) { next(err) }
  },

  async getCostReport(req: Request, res: Response, next: NextFunction) {
    try {
      const report = await financeService.getCostReport({
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        customerId: req.query.customerId as string | undefined,
      })
      success(res, report)
    } catch (err) { next(err) }
  },

  async exportTally(req: Request, res: Response, next: NextFunction) {
    try {
      const { fromDate, toDate } = req.body
      const xml = await financeService.exportTally(new Date(fromDate), new Date(toDate))
      res.setHeader('Content-Type', 'application/xml')
      res.setHeader('Content-Disposition', 'attachment; filename="tally-export.xml"')
      res.send(xml)
    } catch (err) { next(err) }
  },
}
