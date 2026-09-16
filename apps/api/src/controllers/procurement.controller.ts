import { Request, Response, NextFunction } from 'express'
import { procurementService } from '../services/procurement.service'
import { success, paginated } from '../utils/response'

export const procurementController = {
  async listPurchaseOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await procurementService.listPurchaseOrders({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        vendorId: req.query.vendorId as string | undefined,
        status: req.query.status as string | undefined,
        poType: req.query.poType as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getPurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.getPurchaseOrder(req.params.id)
      success(res, po)
    } catch (err) { next(err) }
  },

  async createPurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.createPurchaseOrder(req.body, req.user!.userId)
      success(res, po, 'Purchase order created', 201)
    } catch (err) { next(err) }
  },

  async updatePurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.updatePurchaseOrder(req.params.id, req.body)
      success(res, po, 'Purchase order updated')
    } catch (err) { next(err) }
  },

  async addPoItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await procurementService.addPoItem(req.params.id, req.body)
      success(res, item, 'Item added', 201)
    } catch (err) { next(err) }
  },

  async removePoItem(req: Request, res: Response, next: NextFunction) {
    try {
      await procurementService.removePoItem(req.params.id, req.params.itemId)
      success(res, null, 'Item removed')
    } catch (err) { next(err) }
  },

  async sendPurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.sendPurchaseOrder(req.params.id)
      success(res, po, 'Purchase order sent to vendor')
    } catch (err) { next(err) }
  },

  async cancelPurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.cancelPurchaseOrder(req.params.id)
      success(res, po, 'Purchase order cancelled')
    } catch (err) { next(err) }
  },

  async closePurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const po = await procurementService.closePurchaseOrder(req.params.id)
      success(res, po, 'Purchase order closed')
    } catch (err) { next(err) }
  },

  async receivePurchaseOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await procurementService.receivePurchaseOrder(req.params.id, req.body, req.user!.userId)
      success(res, result, 'GRN created', 201)
    } catch (err) { next(err) }
  },

  async listGrns(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await procurementService.listGrns({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        vendorId: req.query.vendorId as string | undefined,
        poId: req.query.poId as string | undefined,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getGrn(req: Request, res: Response, next: NextFunction) {
    try {
      const grn = await procurementService.getGrn(req.params.id)
      success(res, grn)
    } catch (err) { next(err) }
  },

  async getVendorPoHistory(req: Request, res: Response, next: NextFunction) {
    try {
      const history = await procurementService.getVendorPoHistory(req.params.id)
      success(res, history)
    } catch (err) { next(err) }
  },

  async getVendorPerformance(req: Request, res: Response, next: NextFunction) {
    try {
      const perf = await procurementService.getVendorPerformance(req.params.id)
      success(res, perf)
    } catch (err) { next(err) }
  },
}
