import { Request, Response, NextFunction } from 'express'
import { salesService } from '../services/sales.service'
import { success, paginated } from '../utils/response'

export const salesController = {
  async listRfqs(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await salesService.listRfqs({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getRfq(req: Request, res: Response, next: NextFunction) {
    try {
      const rfq = await salesService.getRfq(req.params.id)
      success(res, rfq)
    } catch (err) { next(err) }
  },

  async createRfq(req: Request, res: Response, next: NextFunction) {
    try {
      const rfq = await salesService.createRfq(req.body, req.user!.userId)
      success(res, rfq, 'RFQ created', 201)
    } catch (err) { next(err) }
  },

  async updateRfq(req: Request, res: Response, next: NextFunction) {
    try {
      const rfq = await salesService.updateRfq(req.params.id, req.body)
      success(res, rfq, 'RFQ updated')
    } catch (err) { next(err) }
  },

  async addRfqItems(req: Request, res: Response, next: NextFunction) {
    try {
      const items = await salesService.addRfqItems(req.params.id, req.body)
      success(res, items, 'RFQ items added', 201)
    } catch (err) { next(err) }
  },

  async removeRfqItem(req: Request, res: Response, next: NextFunction) {
    try {
      await salesService.removeRfqItem(req.params.id, req.params.itemId)
      success(res, null, 'RFQ item removed')
    } catch (err) { next(err) }
  },

  async listQuotations(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await salesService.listQuotations({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.getQuotation(req.params.id)
      success(res, quot)
    } catch (err) { next(err) }
  },

  async createQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.createQuotation(req.body, req.user!.userId)
      success(res, quot, 'Quotation created', 201)
    } catch (err) { next(err) }
  },

  async updateQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.updateQuotation(req.params.id, req.body)
      success(res, quot, 'Quotation updated')
    } catch (err) { next(err) }
  },

  async createQuotationFromRfq(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.createQuotationFromRfq(req.params.rfqId, req.user!.userId)
      success(res, quot, 'Quotation created from RFQ', 201)
    } catch (err) { next(err) }
  },

  async sendQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.sendQuotation(req.params.id)
      success(res, quot, 'Quotation sent')
    } catch (err) { next(err) }
  },

  async acceptQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.acceptQuotation(req.params.id, req.user!.userId)
      success(res, so, 'Quotation accepted, Sales Order created', 201)
    } catch (err) { next(err) }
  },

  async rejectQuotation(req: Request, res: Response, next: NextFunction) {
    try {
      const quot = await salesService.rejectQuotation(req.params.id)
      success(res, quot, 'Quotation rejected')
    } catch (err) { next(err) }
  },

  async addQuotationItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await salesService.upsertQuotationItem(req.params.id, req.body)
      success(res, item, 'Quotation item added', 201)
    } catch (err) { next(err) }
  },

  async updateQuotationItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await salesService.upsertQuotationItem(req.params.id, { ...req.body, id: req.params.itemId })
      success(res, item, 'Quotation item updated')
    } catch (err) { next(err) }
  },

  async removeQuotationItem(req: Request, res: Response, next: NextFunction) {
    try {
      await salesService.removeQuotationItem(req.params.id, req.params.itemId)
      success(res, null, 'Quotation item removed')
    } catch (err) { next(err) }
  },

  async listSalesOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await salesService.listSalesOrders({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        customerId: req.query.customerId as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getSalesOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.getSalesOrder(req.params.id)
      success(res, so)
    } catch (err) { next(err) }
  },

  async createSalesOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.createSalesOrder(req.body, req.user!.userId)
      success(res, so, 'Sales order created', 201)
    } catch (err) { next(err) }
  },

  async updateSalesOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.updateSalesOrder(req.params.id, req.body)
      success(res, so, 'Sales order updated')
    } catch (err) { next(err) }
  },

  async cancelSalesOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.cancelSalesOrder(req.params.id)
      success(res, so, 'Sales order cancelled')
    } catch (err) { next(err) }
  },

  async closeSalesOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const so = await salesService.closeSalesOrder(req.params.id)
      success(res, so, 'Sales order closed')
    } catch (err) { next(err) }
  },

  async addSoItem(req: Request, res: Response, next: NextFunction) {
    try {
      const item = await salesService.addSoItem(req.params.id, req.body)
      success(res, item, 'SO item added', 201)
    } catch (err) { next(err) }
  },

  async removeSoItem(req: Request, res: Response, next: NextFunction) {
    try {
      await salesService.removeSoItem(req.params.id, req.params.itemId)
      success(res, null, 'SO item removed')
    } catch (err) { next(err) }
  },

  async listComplaints(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await salesService.listComplaints({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const complaint = await salesService.getComplaint(req.params.id)
      success(res, complaint)
    } catch (err) { next(err) }
  },

  async createComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const complaint = await salesService.createComplaint(req.body)
      success(res, complaint, 'Complaint created', 201)
    } catch (err) { next(err) }
  },

  async updateComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const complaint = await salesService.updateComplaint(req.params.id, req.body)
      success(res, complaint, 'Complaint updated')
    } catch (err) { next(err) }
  },

  async closeComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const complaint = await salesService.closeComplaint(req.params.id)
      success(res, complaint, 'Complaint closed')
    } catch (err) { next(err) }
  },
}
