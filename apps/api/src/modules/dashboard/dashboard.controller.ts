import { Request, Response, NextFunction } from 'express'
import { dashboardService } from './dashboard.service'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'

type DateRange = { dateFrom?: Date; dateTo?: Date; fromDate?: Date; toDate?: Date }

export const dashboardController = {
  // Money KPIs (receivables / overdue) are computed only for roles with costing.view
  getManagementDashboard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dashboardService.getManagementDashboard(canSeeCosts(req.user?.role)))
    } catch (err) { next(err) }
  },

  getOwnerDashboard: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dashboardService.getOwnerDashboard(canSeeCosts(req.user?.role)))
    } catch (err) { next(err) }
  },

  getShopFloorStatus: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dashboardService.getShopFloorStatus())
    } catch (err) { next(err) }
  },

  getMachineOEE: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { fromDate, toDate } = req.query as unknown as DateRange
      success(res, await dashboardService.getOEEForMachine(req.params.machineId, fromDate, toDate))
    } catch (err) { next(err) }
  },

  getDeliveryRisk: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dashboardService.getDeliveryRisk())
    } catch (err) { next(err) }
  },

  getMaintenanceCalendar: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await dashboardService.getMaintenanceCalendar())
    } catch (err) { next(err) }
  },

  getOEEReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { machineId } = req.query as { machineId?: string }
      const { dateFrom, dateTo } = req.query as unknown as DateRange
      success(res, await dashboardService.getOEEReport(machineId, dateFrom, dateTo))
    } catch (err) { next(err) }
  },

  getOrderPipeline: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { customerId, risk } = req.query as { customerId?: string; risk?: 'LOW' | 'MEDIUM' | 'HIGH' }
      success(res, await dashboardService.getOrderPipeline(customerId, risk))
    } catch (err) { next(err) }
  },
}
