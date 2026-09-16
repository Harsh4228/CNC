import { Request, Response, NextFunction } from 'express'
import { toolroomService } from '../services/toolroom.service'
import { success, paginated } from '../utils/response'

export const toolroomController = {
  async listTools(req: Request, res: Response, next: NextFunction) {
    try {
      const toolList = await toolroomService.listToolsWithAlerts()
      success(res, toolList)
    } catch (err) { next(err) }
  },

  async issueTool(req: Request, res: Response, next: NextFunction) {
    try {
      const { jobCardId, issuedTo, issuedQty } = req.body
      const issue = await toolroomService.issueTool(req.params.id, jobCardId, issuedTo, issuedQty)
      success(res, issue, 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  async returnTool(req: Request, res: Response, next: NextFunction) {
    try {
      const { issueId, returnedQty, conditionOnReturn } = req.body
      const issue = await toolroomService.returnTool(req.params.id, issueId, returnedQty, conditionOnReturn)
      success(res, issue, 'Tool returned')
    } catch (err) { next(err) }
  },

  // Tool issues resource (frontend: POST /toolroom/issues)
  async listToolIssues(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await toolroomService.listToolIssues({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createToolIssue(req: Request, res: Response, next: NextFunction) {
    try {
      const { toolId, jobCardId, issuedTo, issuedQty } = req.body
      const issue = await toolroomService.createToolIssue(toolId, jobCardId, issuedTo, issuedQty)
      success(res, issue, 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  async returnToolIssue(req: Request, res: Response, next: NextFunction) {
    try {
      const { returnedQty, conditionOnReturn } = req.body
      const issue = await toolroomService.returnToolIssue(req.params.id, returnedQty, conditionOnReturn)
      success(res, issue, 'Tool returned')
    } catch (err) { next(err) }
  },

  async listGaugeIssues(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await toolroomService.listGaugeIssues({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async listCalibrationLogs(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await toolroomService.listCalibrationLogs({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getToolUsageHistory(req: Request, res: Response, next: NextFunction) {
    try {
      const history = await toolroomService.getToolUsageHistory(req.params.id)
      success(res, history)
    } catch (err) { next(err) }
  },

  async listGauges(req: Request, res: Response, next: NextFunction) {
    try {
      const gauges = await toolroomService.listGaugesWithStatus()
      success(res, gauges)
    } catch (err) { next(err) }
  },

  async issueGauge(req: Request, res: Response, next: NextFunction) {
    try {
      const { jobCardId, inspectionId, issuedTo, purpose } = req.body
      const issue = await toolroomService.issueGauge(req.params.id, jobCardId, inspectionId, issuedTo, purpose)
      success(res, issue, 'Gauge issued', 201)
    } catch (err) { next(err) }
  },

  async returnGauge(req: Request, res: Response, next: NextFunction) {
    try {
      const { issueId } = req.body
      const issue = await toolroomService.returnGauge(issueId)
      success(res, issue, 'Gauge returned')
    } catch (err) { next(err) }
  },

  async calibrateGauge(req: Request, res: Response, next: NextFunction) {
    try {
      const calibration = await toolroomService.calibrateGauge(req.params.id, req.body)
      success(res, calibration, 'Calibration recorded', 201)
    } catch (err) { next(err) }
  },

  async getOverdueGauges(req: Request, res: Response, next: NextFunction) {
    try {
      const gauges = await toolroomService.getOverdueGauges()
      success(res, gauges)
    } catch (err) { next(err) }
  },

  async listFixtureAssets(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await toolroomService.listFixtureAssets({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createFixtureAsset(req: Request, res: Response, next: NextFunction) {
    try {
      const asset = await toolroomService.createFixtureAsset(req.body)
      success(res, asset, 'Fixture asset created', 201)
    } catch (err) { next(err) }
  },

  async updateFixtureAsset(req: Request, res: Response, next: NextFunction) {
    try {
      const asset = await toolroomService.updateFixtureAsset(req.params.id, req.body)
      success(res, asset, 'Fixture asset updated')
    } catch (err) { next(err) }
  },

  async addFixtureMaintenance(req: Request, res: Response, next: NextFunction) {
    try {
      const log = await toolroomService.addFixtureMaintenance(req.params.id, req.body)
      success(res, log, 'Maintenance logged', 201)
    } catch (err) { next(err) }
  },

  async getFixtureAsset(req: Request, res: Response, next: NextFunction) {
    try {
      const asset = await toolroomService.getFixtureAsset(req.params.id)
      success(res, asset)
    } catch (err) { next(err) }
  },

  async deleteFixtureAsset(req: Request, res: Response, next: NextFunction) {
    try {
      await toolroomService.deleteFixtureAsset(req.params.id)
      success(res, null, 'Fixture asset deleted')
    } catch (err) { next(err) }
  },

  async getOperationTools(req: Request, res: Response, next: NextFunction) {
    try {
      const tools = await toolroomService.getOperationTools(req.params.id)
      success(res, tools)
    } catch (err) { next(err) }
  },
}
