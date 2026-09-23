import { Request, Response, NextFunction } from 'express'
import { hrService } from './hr.service'
import { success, paginated } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import type { ProductivityQuery, IncentiveListQuery, TrainingListQuery } from './hr.validators'

// Incentive amounts of other employees are personal pay data → PII_ROLES (ADMIN, HR) only.
// MANAGER still sees the record, period and status (and can approve / pay) but not the amounts.
const INCENTIVE_AMOUNTS = ['baseAmount', 'efficiencyBonus', 'qualityBonus', 'totalAmount'] as const
const incentiveRules: RedactRules = { pii: INCENTIVE_AMOUNTS }

/** Paginated envelope with extra top-level keys (summary, chart series…). */
const withPaging = <T extends { total: number; pageSize: number }>(r: T) =>
  ({ ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })

export const hrController = {
  getProductivity: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await hrService.getProductivity(req.query as unknown as ProductivityQuery)
      success(res, withPaging(result))
    } catch (err) { next(err) }
  },

  getEmployeeProductivityTrend: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.getEmployeeProductivityTrend(req.params.employeeId))
    } catch (err) { next(err) }
  },

  listIncentives: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const role = req.user?.role
      const result = await hrService.listIncentives(req.query as unknown as IncentiveListQuery)
      success(res, withPaging({
        ...redact(role, result, incentiveRules),
        summary: redact(role, result.summary, { pii: ['totalAmount'] }),
      }))
    } catch (err) { next(err) }
  },

  calculateIncentives: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from, to } = req.body as { from: Date; to: Date }
      const result = await hrService.calculateIncentives(from, to)
      success(res, { ...result, items: redact(req.user?.role, result.items, incentiveRules) }, 'Incentives calculated', 201)
    } catch (err) { next(err) }
  },

  approveIncentive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.approveIncentive(req.params.id, req.user!.userId), 'Incentive approved')
    } catch (err) { next(err) }
  },

  payIncentive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.payIncentive(req.params.id), 'Incentive marked as paid')
    } catch (err) { next(err) }
  },

  listTrainingRecords: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await hrService.listTrainingRecords(req.query as unknown as TrainingListQuery)
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  createTrainingRecord: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.createTrainingRecord(req.body), 'Training record created', 201)
    } catch (err) { next(err) }
  },

  getTrainingRecord: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.getTrainingRecord(req.params.id))
    } catch (err) { next(err) }
  },

  updateTrainingRecord: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.updateTrainingRecord(req.params.id, req.body), 'Training record updated')
    } catch (err) { next(err) }
  },

  deleteTrainingRecord: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await hrService.deleteTrainingRecord(req.params.id)
      success(res, null, 'Training record deleted')
    } catch (err) { next(err) }
  },

  getExpiringTraining: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.getExpiringTraining())
    } catch (err) { next(err) }
  },

  getExpiringCertifications: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await hrService.getExpiringCertifications())
    } catch (err) { next(err) }
  },
}
