import { eq, and, count, desc, lt } from 'drizzle-orm'
import { db } from '../config/database'
import {
  tools, gauges, toolIssues, gaugeIssues, gaugeCalibrations, fixtureAssets, fixtureMaintenanceLog,
  operationTools,
} from '../db/schema'
import { AppError } from '../middleware/errorHandler'

export const toolroomService = {
  // TOOLS
  async listToolsWithAlerts() {
    const toolList = await db.select().from(tools).where(eq(tools.isActive, true))
    return toolList.map(t => ({
      ...t,
      lifeLowAlert: t.currentLifeRemaining !== null && Number(t.currentLifeRemaining) < 10,
    }))
  },

  async issueTool(toolId: string, jobCardId: string | undefined, issuedTo: string, issuedQty: number) {
    const [tool] = await db.select().from(tools).where(eq(tools.id, toolId)).limit(1)
    if (!tool) throw new AppError('Tool not found', 404)

    const [issue] = await db
      .insert(toolIssues)
      .values({ toolId, jobCardId: jobCardId ?? null, issuedTo, issuedQty, returnedQty: 0 })
      .returning()

    return issue
  },

  async returnTool(toolId: string, issueId: string, returnedQty: number, conditionOnReturn: string) {
    const [issue] = await db
      .update(toolIssues)
      .set({ returnedQty, returnedAt: new Date(), conditionOnReturn })
      .where(eq(toolIssues.id, issueId))
      .returning()
    return issue
  },

  async getToolUsageHistory(toolId: string) {
    return db.select().from(toolIssues).where(eq(toolIssues.toolId, toolId)).orderBy(desc(toolIssues.issuedAt))
  },

  // GAUGES
  async listGaugesWithStatus() {
    const gaugeList = await db.select().from(gauges).where(eq(gauges.isActive, true))
    const now = new Date()
    return gaugeList.map(g => ({
      ...g,
      isOverdue: g.nextCalibrationDue ? g.nextCalibrationDue < now : false,
      daysUntilDue: g.nextCalibrationDue
        ? Math.ceil((g.nextCalibrationDue.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
        : null,
    }))
  },

  async issueGauge(gaugeId: string, jobCardId: string | undefined, inspectionId: string | undefined, issuedTo: string, purpose: string) {
    const [gauge] = await db.select().from(gauges).where(eq(gauges.id, gaugeId)).limit(1)
    if (!gauge) throw new AppError('Gauge not found', 404)
    if (gauge.calibrationStatus === 'OVERDUE') {
      throw new AppError('Gauge is overdue for calibration and cannot be issued', 400)
    }

    const [issue] = await db
      .insert(gaugeIssues)
      .values({ gaugeId, jobCardId: jobCardId ?? null, inspectionId: inspectionId ?? null, issuedTo, purpose })
      .returning()
    return issue
  },

  async returnGauge(issueId: string) {
    const [issue] = await db
      .update(gaugeIssues)
      .set({ returnedAt: new Date() })
      .where(eq(gaugeIssues.id, issueId))
      .returning()
    return issue
  },

  async calibrateGauge(gaugeId: string, data: typeof gaugeCalibrations.$inferInsert) {
    const [calibration] = await db
      .insert(gaugeCalibrations)
      .values({ ...data, gaugeId })
      .returning()

    // Update gauge status
    const newStatus = data.result === 'PASS' ? 'VALID' : 'OVERDUE'
    await db
      .update(gauges)
      .set({
        calibrationStatus: newStatus,
        lastCalibratedAt: data.calibrationDate as Date,
        nextCalibrationDue: data.validUntil as Date | undefined,
        certificateNo: data.certificateNo ?? null,
      })
      .where(eq(gauges.id, gaugeId))

    return calibration
  },

  async getOverdueGauges() {
    const now = new Date()
    return db.select().from(gauges).where(eq(gauges.calibrationStatus, 'OVERDUE'))
  },

  async listToolIssues(params?: { page?: number; pageSize?: number }) {
    const page = params?.page ?? 1
    const pageSize = params?.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const issues = await db.select().from(toolIssues).orderBy(desc(toolIssues.issuedAt)).limit(pageSize).offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(toolIssues)
    return { items: issues, total: Number(total), page, pageSize }
  },

  async createToolIssue(toolId: string, jobCardId: string | undefined, issuedTo: string, issuedQty: number) {
    return this.issueTool(toolId, jobCardId, issuedTo, issuedQty)
  },

  async returnToolIssue(issueId: string, returnedQty: number, conditionOnReturn: string) {
    const [issue] = await db
      .update(toolIssues)
      .set({ returnedQty, returnedAt: new Date(), conditionOnReturn })
      .where(eq(toolIssues.id, issueId))
      .returning()
    if (!issue) throw new AppError('Tool issue record not found', 404)
    return issue
  },

  async listGaugeIssues(params?: { page?: number; pageSize?: number }) {
    const page = params?.page ?? 1
    const pageSize = params?.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const issues = await db.select().from(gaugeIssues).orderBy(desc(gaugeIssues.issuedAt)).limit(pageSize).offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(gaugeIssues)
    return { items: issues, total: Number(total), page, pageSize }
  },

  async listCalibrationLogs(params?: { page?: number; pageSize?: number }) {
    const page = params?.page ?? 1
    const pageSize = params?.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const logs = await db.select().from(gaugeCalibrations).orderBy(desc(gaugeCalibrations.calibrationDate)).limit(pageSize).offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(gaugeCalibrations)
    return { items: logs, total: Number(total), page, pageSize }
  },

  // FIXTURE ASSETS
  async getFixtureAsset(id: string) {
    const [asset] = await db.select().from(fixtureAssets).where(eq(fixtureAssets.id, id)).limit(1)
    if (!asset) throw new AppError('Fixture asset not found', 404)
    return asset
  },

  async deleteFixtureAsset(id: string) {
    const [asset] = await db.delete(fixtureAssets).where(eq(fixtureAssets.id, id)).returning()
    if (!asset) throw new AppError('Fixture asset not found', 404)
  },

  async listFixtureAssets(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const assetList = await db.select().from(fixtureAssets).limit(pageSize).offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(fixtureAssets)
    return { items: assetList, total: Number(total), page, pageSize }
  },

  async createFixtureAsset(data: typeof fixtureAssets.$inferInsert) {
    const [asset] = await db.insert(fixtureAssets).values(data).returning()
    return asset
  },

  async updateFixtureAsset(id: string, data: Partial<typeof fixtureAssets.$inferInsert>) {
    const [asset] = await db.update(fixtureAssets).set(data).where(eq(fixtureAssets.id, id)).returning()
    if (!asset) throw new AppError('Fixture asset not found', 404)
    return asset
  },

  async addFixtureMaintenance(fixtureId: string, data: typeof fixtureMaintenanceLog.$inferInsert) {
    const [log] = await db.insert(fixtureMaintenanceLog).values({ ...data, fixtureId }).returning()

    if (data.nextDue) {
      await db.update(fixtureAssets).set({ nextMaintenanceDue: data.nextDue as Date }).where(eq(fixtureAssets.id, fixtureId))
    }
    return log
  },

  async getOperationTools(routingOperationId: string) {
    const opTools = await db
      .select({
        id: operationTools.id,
        quantity: operationTools.quantity,
        expectedLifePieces: operationTools.expectedLifePieces,
        toolId: tools.id,
        toolCode: tools.code,
        toolName: tools.name,
        toolType: tools.toolType,
        currentLifeRemaining: tools.currentLifeRemaining,
      })
      .from(operationTools)
      .leftJoin(tools, eq(operationTools.toolId, tools.id))
      .where(eq(operationTools.routingOperationId, routingOperationId))
    return opTools
  },
}
