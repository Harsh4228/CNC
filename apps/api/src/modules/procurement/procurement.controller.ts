import { Request, Response, NextFunction } from 'express'
import { procurementService } from './procurement.service'
import { success, paginated } from '@/utils/response'
import type { PoListQuery, GrnListQuery } from './procurement.validators'

// Visibility decision: every procurement route is limited (procurement.routes.ts) to
// ADMIN, MANAGER, STORE_KEEPER and FINANCE. STORE_KEEPER raises POs and books GRNs, so PO unit
// prices, line totals and PO totals are kept for them; no margin / valuation data is exposed here.
// That is why no redact() cost rule is applied (costing.view would strip prices from STORE_KEEPER).

export const procurementController = {
  listPurchaseOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await procurementService.listPurchaseOrders(req.query as unknown as PoListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getPurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.getPurchaseOrder(req.params.id))
    } catch (err) { next(err) }
  },

  createPurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.createPurchaseOrder(req.body, req.user!.userId), 'Purchase order created', 201)
    } catch (err) { next(err) }
  },

  updatePurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.updatePurchaseOrder(req.params.id, req.body), 'Purchase order updated')
    } catch (err) { next(err) }
  },

  addPoItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.addPoItem(req.params.id, req.body), 'Item added', 201)
    } catch (err) { next(err) }
  },

  removePoItem: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await procurementService.removePoItem(req.params.id, req.params.itemId)
      success(res, null, 'Item removed')
    } catch (err) { next(err) }
  },

  sendPurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.sendPurchaseOrder(req.params.id), 'Purchase order sent to vendor')
    } catch (err) { next(err) }
  },

  cancelPurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.cancelPurchaseOrder(req.params.id), 'Purchase order cancelled')
    } catch (err) { next(err) }
  },

  closePurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.closePurchaseOrder(req.params.id), 'Purchase order closed')
    } catch (err) { next(err) }
  },

  receivePurchaseOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.receivePurchaseOrder(req.params.id, req.body, req.user!.userId), 'GRN created', 201)
    } catch (err) { next(err) }
  },

  listGrns: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await procurementService.listGrns(req.query as unknown as GrnListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getGrn: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.getGrn(req.params.id))
    } catch (err) { next(err) }
  },

  getVendorPoHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.getVendorPoHistory(req.params.id))
    } catch (err) { next(err) }
  },

  getVendorPerformance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await procurementService.getVendorPerformance(req.params.id))
    } catch (err) { next(err) }
  },
}
