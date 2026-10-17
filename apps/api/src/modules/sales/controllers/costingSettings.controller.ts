import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { getCostingSettings, updateCostingSettings, getQuoteTerms, updateQuoteTerms } from '@/services/costingSettings'

// Shop costing defaults (utilization, validity days, scrap, overhead, margin) and the default quotation terms.
export const costingSettingsController = {
  getCostingSettings: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await getCostingSettings())
    } catch (err) { next(err) }
  },

  updateCostingSettings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await updateCostingSettings(req.body, req.user!.userId), 'Costing settings saved')
    } catch (err) { next(err) }
  },

  getQuoteTerms: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await getQuoteTerms())
    } catch (err) { next(err) }
  },

  updateQuoteTerms: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await updateQuoteTerms(req.body, req.user!.userId), 'Quotation terms saved')
    } catch (err) { next(err) }
  },
}
