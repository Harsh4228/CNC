import { Request, Response, NextFunction } from 'express'
import { financeService } from './finance.service'
import { success } from '@/utils/response'
import type { ArListQuery, CostReportQuery } from './finance.validators'

// Every finance route is restricted to COST_ROLES (ADMIN, MANAGER, FINANCE) in finance.routes.ts,
// so revenue / margin / receivable figures need no per-field redaction here.

export const financeController = {
  getAccountsReceivable: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await financeService.getAccountsReceivable(req.query as unknown as ArListQuery)
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  getReceivablesAgeing: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await financeService.getReceivablesAgeing())
    } catch (err) { next(err) }
  },

  recordPayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await financeService.recordPayment({ ...req.body, createdBy: req.user?.userId })
      success(res, result, 'Payment recorded')
    } catch (err) { next(err) }
  },

  getOverdueInvoices: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await financeService.getOverdueInvoices())
    } catch (err) { next(err) }
  },

  getCostAnalysisForOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await financeService.getCostAnalysisForOrder(req.params.soId))
    } catch (err) { next(err) }
  },

  getRevenueSummary: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await financeService.getRevenueSummary())
    } catch (err) { next(err) }
  },

  getCostReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await financeService.getCostReport(req.query as unknown as CostReportQuery))
    } catch (err) { next(err) }
  },

  exportTally: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { fromDate, toDate } = req.body as { fromDate: Date; toDate: Date }
      const xml = await financeService.exportTally(fromDate, toDate)
      res.setHeader('Content-Type', 'application/xml')
      res.setHeader('Content-Disposition', 'attachment; filename="tally-export.xml"')
      res.send(xml)
    } catch (err) { next(err) }
  },
}
