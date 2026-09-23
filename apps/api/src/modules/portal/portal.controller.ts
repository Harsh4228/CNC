import { Request, Response, NextFunction } from 'express'
import { portalService, PortalJwt } from './portal.service'
import { success } from '@/utils/response'
import type { PortalQuery } from './portal.validators'

// The customer is always resolved server-side from the signed token (see portalService.resolveCustomerId).
const customerOf = (req: Request) =>
  portalService.resolveCustomerId(req.user as PortalJwt | undefined, (req.query as unknown as PortalQuery).customerId)

export const portalController = {
  authenticate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await portalService.authenticate(req.body.customerCode, req.body.accessToken)
      success(res, result, 'Portal authentication successful')
    } catch (err) { next(err) }
  },

  getOrders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      success(res, await portalService.getCustomerOrders(customerId, req.query as unknown as PortalQuery))
    } catch (err) { next(err) }
  },

  getOrderDetails: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      success(res, await portalService.getOrderDetails(customerId, req.params.soId))
    } catch (err) { next(err) }
  },

  getOrderTracking: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      success(res, await portalService.getOrderTracking(customerId, req.params.soId))
    } catch (err) { next(err) }
  },

  getInvoices: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      success(res, await portalService.getCustomerInvoices(customerId))
    } catch (err) { next(err) }
  },

  raiseComplaint: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = await customerOf(req)
      success(res, await portalService.raiseComplaint(customerId, req.body), 'Complaint raised', 201)
    } catch (err) { next(err) }
  },
}
