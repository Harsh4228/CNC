import { Request, Response, NextFunction } from 'express'
import { dashboardService } from '../services/dashboard.service'
import { success } from '../utils/response'

export const dashboardController = {
  async getManagementDashboard(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getManagementDashboard()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getOwnerDashboard(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getOwnerDashboard()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getShopFloorStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getShopFloorStatus()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getMachineOEE(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getOEEForMachine(
        req.params.machineId,
        req.query.fromDate as string,
        req.query.toDate as string
      )
      success(res, data)
    } catch (err) { next(err) }
  },

  async getDeliveryRisk(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getDeliveryRisk()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getMaintenanceCalendar(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await dashboardService.getMaintenanceCalendar()
      success(res, data)
    } catch (err) { next(err) }
  },

  async getOEEReport(req: Request, res: Response, next: NextFunction) {
    try {
      const { machineId, dateFrom, dateTo } = req.query as Record<string, string>
      const data = await dashboardService.getOEEReport(machineId, dateFrom, dateTo)
      success(res, data)
    } catch (err) { next(err) }
  },

  async getOrderPipeline(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, risk } = req.query as Record<string, string>
      const data = await dashboardService.getOrderPipeline(customerId, risk)
      success(res, data)
    } catch (err) { next(err) }
  },
}
