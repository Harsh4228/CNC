import { Request, Response, NextFunction } from 'express'
import { qualityService } from './quality.service'
import { settingApprovalPrefill } from './settingApprovalPrefill'
import { success, paginated } from '@/utils/response'

// Query / params / body are already parsed and typed by validate() in quality.routes.ts.
// Quality payloads carry no cost or PII fields, so no redact() rules apply here.
const q = <T>(req: Request) => req.query as unknown as T

export const qualityController = {
  listInspections: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await qualityService.listInspections(q<Parameters<typeof qualityService.listInspections>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getInspection: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getInspection(req.params.id))
    } catch (err) { next(err) }
  },

  createInspection: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.createInspection(req.body, req.user?.userId), 'Inspection created', 201)
    } catch (err) { next(err) }
  },

  updateInspection: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.updateInspection(req.params.id, req.body), 'Inspection updated')
    } catch (err) { next(err) }
  },

  addParameters: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.addParameters(req.params.id, req.body), 'Parameters added', 201)
    } catch (err) { next(err) }
  },

  evaluateParameters: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, qualityService.evaluateParameters(req.body.parameters))
    } catch (err) { next(err) }
  },

  listFirstPieceApprovals: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.listFirstPieceApprovals(q<{ status?: 'PENDING' | 'APPROVED' | 'REJECTED' }>(req).status))
    } catch (err) { next(err) }
  },

  approveFirstPiece: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.approveFirstPiece(req.params.jobCardId, req.user!.userId), 'First piece approved')
    } catch (err) { next(err) }
  },

  rejectFirstPiece: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await qualityService.rejectFirstPiece(req.params.jobCardId, req.user!.userId, req.body.rejectionReason)
      success(res, result, 'First piece rejected')
    } catch (err) { next(err) }
  },

  listNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await qualityService.listNcr(q<Parameters<typeof qualityService.listNcr>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getNcr(req.params.id))
    } catch (err) { next(err) }
  },

  createNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.createNcr({ ...req.body, createdBy: req.user?.userId }), 'NCR created', 201)
    } catch (err) { next(err) }
  },

  updateNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.updateNcr(req.params.id, req.body), 'NCR updated')
    } catch (err) { next(err) }
  },

  disposeNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.disposeNcr(req.params.id, req.body.disposition, req.user!.userId), 'NCR disposition set')
    } catch (err) { next(err) }
  },

  closeNcr: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.closeNcr(req.params.id, req.user!.userId, req.body.disposition), 'NCR closed')
    } catch (err) { next(err) }
  },

  listCapa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await qualityService.listCapa(q<Parameters<typeof qualityService.listCapa>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getCapa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getCapa(req.params.id))
    } catch (err) { next(err) }
  },

  createCapa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.createCapa(req.body), 'CAPA created', 201)
    } catch (err) { next(err) }
  },

  updateCapa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.updateCapa(req.params.id, req.body), 'CAPA updated')
    } catch (err) { next(err) }
  },

  closeCapa: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.closeCapa(req.params.id, req.user!.userId), 'CAPA closed')
    } catch (err) { next(err) }
  },

  getQualityReport: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getQualityReport(q<Parameters<typeof qualityService.getQualityReport>[0]>(req)))
    } catch (err) { next(err) }
  },

  getTraceability: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getTraceability(q<Parameters<typeof qualityService.getTraceability>[0]>(req)))
    } catch (err) { next(err) }
  },

  // ── Setting Approval Report (F-QA-11) ──────────────────────────────────────

  listSettingApprovals: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await qualityService.listSettingApprovals(q<Parameters<typeof qualityService.listSettingApprovals>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  /** A new report filled from the routing step (tooling, linked dimensions) or a job card */
  prefillSettingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await settingApprovalPrefill(req.query as { routingOperationId?: string; jobCardId?: string }))
    } catch (err) { next(err) }
  },

  createSettingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.createSettingApproval(req.body), 'Setting approval created', 201)
    } catch (err) { next(err) }
  },

  getSettingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.getSettingApproval(req.params.id))
    } catch (err) { next(err) }
  },

  updateSettingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.updateSettingApproval(req.params.id, req.body), 'Setting approval updated')
    } catch (err) { next(err) }
  },

  inspectorApprove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.inspectorApprove(req.params.id, req.user!.userId, req.body.inspectorId), 'Inspector approved')
    } catch (err) { next(err) }
  },

  qualityApprove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityService.qualityApprove(req.params.id, req.user!.userId, req.body.qualityId), 'Quality approved')
    } catch (err) { next(err) }
  },

  rejectSettingApproval: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sa = await qualityService.rejectSettingApproval(req.params.id, req.user!.userId, req.body.rejectionReason)
      success(res, sa, 'Setting approval rejected')
    } catch (err) { next(err) }
  },
}
