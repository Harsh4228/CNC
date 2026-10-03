import { Request, Response, NextFunction } from 'express'
import { toolroomService } from './toolroom.service'
import { success, paginated } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'

// Query / params / body are already parsed and typed by validate() in toolroom.routes.ts.
const q = <T>(req: Request) => req.query as unknown as T

/** Tool purchase cost and fixture maintenance cost reach roles with costing.view only. */
const TOOL_RULES: RedactRules = { cost: ['costPerUnit'] }
const MAINTENANCE_RULES: RedactRules = { cost: ['cost'] }

export const toolroomController = {
  listTools: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = await toolroomService.listToolsWithAlerts(q<Parameters<typeof toolroomService.listToolsWithAlerts>[0]>(req))
      success(res, redact(req.user?.role, list, TOOL_RULES))
    } catch (err) { next(err) }
  },

  issueTool: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { jobCardId, issuedTo, issuedQty } = req.body
      success(res, await toolroomService.issueTool(req.params.id, jobCardId, issuedTo, issuedQty), 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  returnTool: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { issueId, returnedQty, conditionOnReturn } = req.body
      success(res, await toolroomService.returnTool(req.params.id, issueId, returnedQty, conditionOnReturn), 'Tool returned')
    } catch (err) { next(err) }
  },

  listToolIssues: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await toolroomService.listToolIssues(q<Parameters<typeof toolroomService.listToolIssues>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  createToolIssue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { toolId, jobCardId, issuedTo, issuedQty } = req.body
      success(res, await toolroomService.createToolIssue(toolId, jobCardId, issuedTo, issuedQty), 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  returnToolIssue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { returnedQty, conditionOnReturn } = req.body
      success(res, await toolroomService.returnToolIssue(req.params.id, returnedQty, conditionOnReturn), 'Tool returned')
    } catch (err) { next(err) }
  },

  listGaugeIssues: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await toolroomService.listGaugeIssues(q<Parameters<typeof toolroomService.listGaugeIssues>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  listCalibrationLogs: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await toolroomService.listCalibrationLogs(q<Parameters<typeof toolroomService.listCalibrationLogs>[0]>(req))
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  getToolUsageHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.getToolUsageHistory(req.params.id))
    } catch (err) { next(err) }
  },

  listGauges: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.listGaugesWithStatus(q<{ search?: string }>(req)))
    } catch (err) { next(err) }
  },

  issueGauge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { jobCardId, inspectionId, issuedTo, purpose } = req.body
      success(res, await toolroomService.issueGauge(req.params.id, jobCardId, inspectionId, issuedTo, purpose), 'Gauge issued', 201)
    } catch (err) { next(err) }
  },

  returnGauge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.returnGauge(req.params.id, req.body.issueId), 'Gauge returned')
    } catch (err) { next(err) }
  },

  calibrateGauge: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.calibrateGauge(req.params.id, req.body), 'Calibration recorded', 201)
    } catch (err) { next(err) }
  },

  getOverdueGauges: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.getOverdueGauges())
    } catch (err) { next(err) }
  },

  getDueCalibrations: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.getDueCalibrations())
    } catch (err) { next(err) }
  },

  listFixtureAssets: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await toolroomService.listFixtureAssets(q<Parameters<typeof toolroomService.listFixtureAssets>[0]>(req))
      // Same envelope as paginated(), plus the status summary for the KPI cards.
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  createFixtureAsset: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.createFixtureAsset(req.body), 'Fixture asset created', 201)
    } catch (err) { next(err) }
  },

  updateFixtureAsset: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.updateFixtureAsset(req.params.id, req.body), 'Fixture asset updated')
    } catch (err) { next(err) }
  },

  addFixtureMaintenance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const log = await toolroomService.addFixtureMaintenance(req.params.id, req.body)
      success(res, redact(req.user?.role, log, MAINTENANCE_RULES), 'Maintenance logged', 201)
    } catch (err) { next(err) }
  },

  getFixtureAsset: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.getFixtureAsset(req.params.id))
    } catch (err) { next(err) }
  },

  deleteFixtureAsset: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await toolroomService.deleteFixtureAsset(req.params.id)
      success(res, null, 'Fixture asset deleted')
    } catch (err) { next(err) }
  },

  getOperationTools: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await toolroomService.getOperationTools(req.params.id))
    } catch (err) { next(err) }
  },
}
