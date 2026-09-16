import { Request, Response, NextFunction } from 'express'
import { qualityService } from '../services/quality.service'
import { success, paginated } from '../utils/response'

export const qualityController = {
  async listInspections(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.listInspections({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        type: req.query.type as string,
        status: req.query.status as string,
        jobCardId: req.query.jobCardId as string,
        search: req.query.search as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getInspection(req: Request, res: Response, next: NextFunction) {
    try {
      const ins = await qualityService.getInspection(req.params.id)
      success(res, ins)
    } catch (err) { next(err) }
  },

  async createInspection(req: Request, res: Response, next: NextFunction) {
    try {
      const ins = await qualityService.createInspection({ ...req.body, inspectorId: req.body.inspectorId ?? req.user?.userId })
      success(res, ins, 'Inspection created', 201)
    } catch (err) { next(err) }
  },

  async updateInspection(req: Request, res: Response, next: NextFunction) {
    try {
      const ins = await qualityService.updateInspection(req.params.id, req.body)
      success(res, ins, 'Inspection updated')
    } catch (err) { next(err) }
  },

  async addParameters(req: Request, res: Response, next: NextFunction) {
    try {
      const params = await qualityService.addParameters(req.params.id, req.body)
      success(res, params, 'Parameters added', 201)
    } catch (err) { next(err) }
  },

  async listFirstPieceApprovals(req: Request, res: Response, next: NextFunction) {
    try {
      const approvals = await qualityService.listFirstPieceApprovals(req.query.status as string)
      success(res, approvals)
    } catch (err) { next(err) }
  },

  async approveFirstPiece(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.approveFirstPiece(req.params.jobCardId, req.user!.userId)
      success(res, result, 'First piece approved')
    } catch (err) { next(err) }
  },

  async rejectFirstPiece(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.rejectFirstPiece(req.params.jobCardId, req.user!.userId, req.body.rejectionReason)
      success(res, result, 'First piece rejected')
    } catch (err) { next(err) }
  },

  async listNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.listNcr({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const n = await qualityService.getNcr(req.params.id)
      success(res, n)
    } catch (err) { next(err) }
  },

  async createNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const n = await qualityService.createNcr({ ...req.body, createdBy: req.user?.userId })
      success(res, n, 'NCR created', 201)
    } catch (err) { next(err) }
  },

  async updateNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const n = await qualityService.updateNcr(req.params.id, req.body)
      success(res, n, 'NCR updated')
    } catch (err) { next(err) }
  },

  async disposeNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const n = await qualityService.disposeNcr(req.params.id, req.body.disposition, req.user!.userId)
      success(res, n, 'NCR disposition set')
    } catch (err) { next(err) }
  },

  async listCapa(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.listCapa({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getCapa(req: Request, res: Response, next: NextFunction) {
    try {
      const c = await qualityService.getCapa(req.params.id)
      success(res, c)
    } catch (err) { next(err) }
  },

  async closeNcr(req: Request, res: Response, next: NextFunction) {
    try {
      const n = await qualityService.disposeNcr(req.params.id, 'CLOSED', req.user!.userId)
      success(res, n, 'NCR closed')
    } catch (err) { next(err) }
  },

  async createCapa(req: Request, res: Response, next: NextFunction) {
    try {
      const c = await qualityService.createCapa(req.body)
      success(res, c, 'CAPA created', 201)
    } catch (err) { next(err) }
  },

  async updateCapa(req: Request, res: Response, next: NextFunction) {
    try {
      const c = await qualityService.updateCapa(req.params.id, req.body)
      success(res, c, 'CAPA updated')
    } catch (err) { next(err) }
  },

  async closeCapa(req: Request, res: Response, next: NextFunction) {
    try {
      const c = await qualityService.closeCapa(req.params.id, req.user!.userId)
      success(res, c, 'CAPA closed')
    } catch (err) { next(err) }
  },

  async getQualityReport(req: Request, res: Response, next: NextFunction) {
    try {
      const report = await qualityService.getQualityReport({
        dateFrom: req.query.dateFrom as string | undefined,
        dateTo: req.query.dateTo as string | undefined,
        machineId: req.query.machineId as string | undefined,
      })
      success(res, report)
    } catch (err) { next(err) }
  },

  async getTraceability(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.getTraceability({
        search: req.query.search as string | undefined,
        type: req.query.type as string | undefined,
      })
      success(res, result)
    } catch (err) { next(err) }
  },

  // ── Setting Approval Report (F-QA-11) ──────────────────────────────────────

  async listSettingApprovals(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await qualityService.listSettingApprovals({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        status: req.query.status as string,
        machineId: req.query.machineId as string,
        dateFrom: req.query.dateFrom as string,
        dateTo: req.query.dateTo as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createSettingApproval(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.createSettingApproval(req.body)
      success(res, sa, 'Setting approval created', 201)
    } catch (err) { next(err) }
  },

  async getSettingApproval(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.getSettingApproval(req.params.id)
      success(res, sa)
    } catch (err) { next(err) }
  },

  async updateSettingApproval(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.updateSettingApproval(req.params.id, req.body)
      success(res, sa, 'Setting approval updated')
    } catch (err) { next(err) }
  },

  async inspectorApprove(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.inspectorApprove(req.params.id, req.user!.userId, req.body.inspectorId)
      success(res, sa, 'Inspector approved')
    } catch (err) { next(err) }
  },

  async qualityApprove(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.qualityApprove(req.params.id, req.user!.userId, req.body.qualityId)
      success(res, sa, 'Quality approved')
    } catch (err) { next(err) }
  },

  async rejectSettingApproval(req: Request, res: Response, next: NextFunction) {
    try {
      const sa = await qualityService.rejectSettingApproval(req.params.id, req.user!.userId, req.body.rejectionReason)
      success(res, sa, 'Setting approval rejected')
    } catch (err) { next(err) }
  },
}
