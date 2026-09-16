import { Request, Response, NextFunction } from 'express'
import { hrService } from '../services/hr.service'
import { success, paginated } from '../utils/response'

export const hrController = {
  async getProductivity(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await hrService.getProductivity({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        fromDate: req.query.fromDate as string,
        toDate: req.query.toDate as string,
        employeeId: req.query.employeeId as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getEmployeeProductivityTrend(req: Request, res: Response, next: NextFunction) {
    try {
      const trend = await hrService.getEmployeeProductivityTrend(req.params.employeeId)
      success(res, trend)
    } catch (err) { next(err) }
  },

  async listIncentives(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await hrService.listIncentives({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async calculateIncentives(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = req.body
      const results = await hrService.calculateIncentives(from, to)
      success(res, results, 'Incentives calculated', 201)
    } catch (err) { next(err) }
  },

  async approveIncentive(req: Request, res: Response, next: NextFunction) {
    try {
      const record = await hrService.approveIncentive(req.params.id, req.user!.userId)
      success(res, record, 'Incentive approved')
    } catch (err) { next(err) }
  },

  async payIncentive(req: Request, res: Response, next: NextFunction) {
    try {
      const record = await hrService.payIncentive(req.params.id)
      success(res, record, 'Incentive marked as paid')
    } catch (err) { next(err) }
  },

  async listTrainingRecords(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await hrService.listTrainingRecords({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        employeeId: req.query.employeeId as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createTrainingRecord(req: Request, res: Response, next: NextFunction) {
    try {
      const record = await hrService.createTrainingRecord(req.body)
      success(res, record, 'Training record created', 201)
    } catch (err) { next(err) }
  },

  async getTrainingRecord(req: Request, res: Response, next: NextFunction) {
    try {
      const record = await hrService.getTrainingRecord(req.params.id)
      success(res, record)
    } catch (err) { next(err) }
  },

  async updateTrainingRecord(req: Request, res: Response, next: NextFunction) {
    try {
      const record = await hrService.updateTrainingRecord(req.params.id, req.body)
      success(res, record, 'Training record updated')
    } catch (err) { next(err) }
  },

  async deleteTrainingRecord(req: Request, res: Response, next: NextFunction) {
    try {
      await hrService.deleteTrainingRecord(req.params.id)
      success(res, null, 'Training record deleted')
    } catch (err) { next(err) }
  },

  async getExpiringCertifications(req: Request, res: Response, next: NextFunction) {
    try {
      const certs = await hrService.getExpiringCertifications()
      success(res, certs)
    } catch (err) { next(err) }
  },
}
