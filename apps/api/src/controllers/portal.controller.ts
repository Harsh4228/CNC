import { Request, Response, NextFunction } from 'express'
import { portalService } from '../services/portal.service'
import { success } from '../utils/response'

export const portalController = {
  async authenticate(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, token } = req.body
      const result = await portalService.authenticate(customerId, token)
      success(res, result, 'Portal authentication successful')
    } catch (err) { next(err) }
  },

  async getOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.query
      const orders = await portalService.getCustomerOrders(customerId as string, {
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
      })
      success(res, orders)
    } catch (err) { next(err) }
  },

  async getOrderDetails(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.query
      const order = await portalService.getOrderDetails(customerId as string, req.params.soId)
      success(res, order)
    } catch (err) { next(err) }
  },

  async getInvoices(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.query
      const invoices = await portalService.getCustomerInvoices(customerId as string)
      success(res, invoices)
    } catch (err) { next(err) }
  },

  async raiseComplaint(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.query
      const complaint = await portalService.raiseComplaint(customerId as string, req.body)
      success(res, complaint, 'Complaint raised', 201)
    } catch (err) { next(err) }
  },

  async getOrderTracking(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.query
      const tracking = await portalService.getOrderTracking(customerId as string, req.params.soId)
      success(res, tracking)
    } catch (err) { next(err) }
  },
}
