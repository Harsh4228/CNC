import { eq, and, count, desc, isNull, isNotNull, ilike, or, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  tools, gauges, toolIssues, gaugeIssues, gaugeCalibrations, fixtureAssets, fixtureMaintenanceLog,
  operationTools, employees, jobCards,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { CalibrateGaugeInput, FixtureMaintenanceInput } from './toolroom.validators'

type FixtureStatus = typeof fixtureAssets.$inferSelect['status']
type FixtureType = typeof fixtureAssets.$inferSelect['assetType']
type IssueState = 'open' | 'returned'
interface Page { page?: number; pageSize?: number }

// ── Helpers ──────────────────────────────────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000
/** Gauges due within this many days are flagged DUE_SOON. */
const DUE_SOON_DAYS = 15
/** Tools below this % of total life (or below this absolute value when total life is unknown) raise a low-life alert. */
const LOW_LIFE_THRESHOLD = 10

const paging = (p: Page) => {
  const page = p.page ?? 1
  const pageSize = p.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const whereAll = (conds: (SQL | undefined)[]) => and(...conds)
const like = (s: string) => `%${s}%`

const withLife = <T extends { totalLife: string | null; currentLifeRemaining: string | null }>(t: T) => {
  const total = t.totalLife !== null ? Number(t.totalLife) : null
  const remaining = t.currentLifeRemaining !== null ? Number(t.currentLifeRemaining) : null
  const lifeRemainingPct = total && total > 0 && remaining !== null ? Math.round((remaining / total) * 1000) / 10 : null
  const lifeLowAlert = lifeRemainingPct !== null
    ? lifeRemainingPct < LOW_LIFE_THRESHOLD
    : remaining !== null && remaining < LOW_LIFE_THRESHOLD
  return { ...t, lifeRemainingPct, lifeLowAlert }
}

const withCalibrationState = <T extends { nextCalibrationDue: Date | null; calibrationStatus: string }>(g: T, now = new Date()) => {
  const daysUntilDue = g.nextCalibrationDue ? Math.ceil((g.nextCalibrationDue.getTime() - now.getTime()) / DAY_MS) : null
  const isOverdue = g.calibrationStatus === 'OVERDUE' || (daysUntilDue !== null && daysUntilDue < 0)
  const dueState = isOverdue
    ? 'OVERDUE'
    : g.calibrationStatus === 'IN_CALIBRATION'
      ? 'IN_CALIBRATION'
      : daysUntilDue !== null && daysUntilDue <= DUE_SOON_DAYS ? 'DUE_SOON' : 'VALID'
  return { ...g, isOverdue, daysUntilDue, dueState }
}

const toolColumns = {
  id: tools.id,
  code: tools.code,
  name: tools.name,
  toolType: tools.toolType,
  specification: tools.specification,
  lifeUnit: tools.lifeUnit,
  totalLife: tools.totalLife,
  currentLifeRemaining: tools.currentLifeRemaining,
  costPerUnit: tools.costPerUnit,
  isActive: tools.isActive,
}

const toolIssueColumns = {
  id: toolIssues.id,
  toolId: toolIssues.toolId,
  toolCode: tools.code,
  toolName: tools.name,
  jobCardId: toolIssues.jobCardId,
  jcNo: jobCards.jcNo,
  issuedTo: toolIssues.issuedTo,
  issuedToName: employees.name,
  issuedQty: toolIssues.issuedQty,
  returnedQty: toolIssues.returnedQty,
  issuedAt: toolIssues.issuedAt,
  returnedAt: toolIssues.returnedAt,
  conditionOnReturn: toolIssues.conditionOnReturn,
}

const withIssueState = <T extends { issuedQty: number; returnedQty: number; returnedAt: Date | null }>(i: T) => ({
  ...i,
  isOpen: i.returnedAt === null,
  outstandingQty: i.returnedAt === null ? i.issuedQty : Math.max(0, i.issuedQty - i.returnedQty),
})

const gaugeColumns = {
  id: gauges.id,
  code: gauges.code,
  name: gauges.name,
  gaugeType: gauges.gaugeType,
  rangeMin: gauges.rangeMin,
  rangeMax: gauges.rangeMax,
  leastCount: gauges.leastCount,
  storageLocation: gauges.storageLocation,
  calibrationFrequencyDays: gauges.calibrationFrequencyDays,
  lastCalibratedAt: gauges.lastCalibratedAt,
  nextCalibrationDue: gauges.nextCalibrationDue,
  certificateNo: gauges.certificateNo,
  calibrationStatus: gauges.calibrationStatus,
}

const gaugeIssueColumns = {
  id: gaugeIssues.id,
  gaugeId: gaugeIssues.gaugeId,
  gaugeCode: gauges.code,
  gaugeName: gauges.name,
  jobCardId: gaugeIssues.jobCardId,
  inspectionId: gaugeIssues.inspectionId,
  issuedTo: gaugeIssues.issuedTo,
  issuedToName: employees.name,
  issuedAt: gaugeIssues.issuedAt,
  returnedAt: gaugeIssues.returnedAt,
  purpose: gaugeIssues.purpose,
}

const calibrationColumns = {
  id: gaugeCalibrations.id,
  gaugeId: gaugeCalibrations.gaugeId,
  gaugeCode: gauges.code,
  gaugeName: gauges.name,
  calibrationDate: gaugeCalibrations.calibrationDate,
  doneBy: gaugeCalibrations.doneBy,
  certificateNo: gaugeCalibrations.certificateNo,
  validUntil: gaugeCalibrations.validUntil,
  result: gaugeCalibrations.result,
  notes: gaugeCalibrations.notes,
}

const fixtureColumns = {
  id: fixtureAssets.id,
  code: fixtureAssets.code,
  name: fixtureAssets.name,
  assetType: fixtureAssets.assetType,
  ownership: fixtureAssets.ownership,
  customerId: fixtureAssets.customerId,
  currentLocation: fixtureAssets.currentLocation,
  status: fixtureAssets.status,
  lastUsedAt: fixtureAssets.lastUsedAt,
  nextMaintenanceDue: fixtureAssets.nextMaintenanceDue,
  notes: fixtureAssets.notes,
}

const withMaintenanceState = <T extends { nextMaintenanceDue: Date | null }>(f: T, now = new Date()) =>
  ({ ...f, maintenanceOverdue: f.nextMaintenanceDue !== null && f.nextMaintenanceDue < now })

const maintenanceColumns = {
  id: fixtureMaintenanceLog.id,
  fixtureId: fixtureMaintenanceLog.fixtureId,
  maintenanceType: fixtureMaintenanceLog.maintenanceType,
  doneBy: fixtureMaintenanceLog.doneBy,
  doneAt: fixtureMaintenanceLog.doneAt,
  nextDue: fixtureMaintenanceLog.nextDue,
  notes: fixtureMaintenanceLog.notes,
  cost: fixtureMaintenanceLog.cost,
}

const issueStateFilter = (col: typeof toolIssues.returnedAt | typeof gaugeIssues.returnedAt, status?: IssueState) =>
  status === 'open' ? isNull(col) : status === 'returned' ? isNotNull(col) : undefined

// ── Service ──────────────────────────────────────────────────────────────────
export const toolroomService = {
  // TOOLS
  listToolsWithAlerts: async (params: { search?: string; lowLife?: boolean } = {}) => {
    const rows = await db
      .select(toolColumns)
      .from(tools)
      .where(whereAll([
        eq(tools.isActive, true),
        params.search ? or(ilike(tools.code, like(params.search)), ilike(tools.name, like(params.search))) : undefined,
      ]))
      .orderBy(tools.code)
    const list = rows.map(withLife)
    return params.lowLife ? list.filter(t => t.lifeLowAlert) : list
  },

  getToolIssue: async (issueId: string) => {
    const [issue] = await db
      .select(toolIssueColumns)
      .from(toolIssues)
      .leftJoin(tools, eq(toolIssues.toolId, tools.id))
      .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
      .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
      .where(eq(toolIssues.id, issueId))
      .limit(1)
    if (!issue) throw new AppError('Tool issue record not found', 404)
    return withIssueState(issue)
  },

  issueTool: async (toolId: string, jobCardId: string | null | undefined, issuedTo: string, issuedQty: number) => {
    const [tool] = await db.select({ id: tools.id, isActive: tools.isActive }).from(tools).where(eq(tools.id, toolId)).limit(1)
    if (!tool) throw new AppError('Tool not found', 404)
    if (!tool.isActive) throw new AppError('Tool is inactive and cannot be issued', 400)

    const [issue] = await db
      .insert(toolIssues)
      .values({ toolId, jobCardId: jobCardId ?? null, issuedTo, issuedQty, returnedQty: 0 })
      .returning({ id: toolIssues.id })
    return toolroomService.getToolIssue(issue.id)
  },

  createToolIssue: (toolId: string, jobCardId: string | null | undefined, issuedTo: string, issuedQty: number) =>
    toolroomService.issueTool(toolId, jobCardId, issuedTo, issuedQty),

  /** Returns an open issue. returnedQty defaults to the issued qty and may not exceed it. */
  returnToolIssue: async (issueId: string, returnedQty?: number, conditionOnReturn?: string | null, toolId?: string) => {
    const current = await toolroomService.getToolIssue(issueId)
    if (toolId && current.toolId !== toolId) throw new AppError('Tool issue record not found for this tool', 404)
    if (!current.isOpen) throw new AppError('This tool issue has already been returned', 409)
    const qty = returnedQty ?? current.issuedQty
    if (qty > current.issuedQty) throw new AppError(`Returned qty cannot exceed issued qty (${current.issuedQty})`, 400)

    await db
      .update(toolIssues)
      .set({ returnedQty: qty, returnedAt: new Date(), conditionOnReturn: conditionOnReturn ?? null })
      .where(eq(toolIssues.id, issueId))
    return toolroomService.getToolIssue(issueId)
  },

  returnTool: (toolId: string, issueId: string, returnedQty?: number, conditionOnReturn?: string | null) =>
    toolroomService.returnToolIssue(issueId, returnedQty, conditionOnReturn, toolId),

  listToolIssues: async (params: Page & { status?: IssueState; toolId?: string; search?: string } = {}) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      issueStateFilter(toolIssues.returnedAt, params.status),
      params.toolId ? eq(toolIssues.toolId, params.toolId) : undefined,
      params.search
        ? or(ilike(tools.code, like(params.search)), ilike(tools.name, like(params.search)), ilike(employees.name, like(params.search)))
        : undefined,
    ])
    const rows = await db
      .select(toolIssueColumns)
      .from(toolIssues)
      .leftJoin(tools, eq(toolIssues.toolId, tools.id))
      .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
      .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
      .where(where)
      .orderBy(desc(toolIssues.issuedAt))
      .limit(pageSize)
      .offset(offset)
    const [{ total }] = await db
      .select({ total: count() })
      .from(toolIssues)
      .leftJoin(tools, eq(toolIssues.toolId, tools.id))
      .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
      .where(where)
    return { items: rows.map(withIssueState), total: Number(total), page, pageSize }
  },

  getToolUsageHistory: async (toolId: string) =>
    (await db
      .select(toolIssueColumns)
      .from(toolIssues)
      .leftJoin(tools, eq(toolIssues.toolId, tools.id))
      .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
      .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
      .where(eq(toolIssues.toolId, toolId))
      .orderBy(desc(toolIssues.issuedAt))).map(withIssueState),

  getOperationTools: async (routingOperationId: string) =>
    (await db
      .select({
        id: operationTools.id,
        quantity: operationTools.quantity,
        expectedLifePieces: operationTools.expectedLifePieces,
        toolId: tools.id,
        toolCode: tools.code,
        toolName: tools.name,
        toolType: tools.toolType,
        lifeUnit: tools.lifeUnit,
        totalLife: tools.totalLife,
        currentLifeRemaining: tools.currentLifeRemaining,
      })
      .from(operationTools)
      .leftJoin(tools, eq(operationTools.toolId, tools.id))
      .where(eq(operationTools.routingOperationId, routingOperationId))).map(withLife),

  // GAUGES
  listGaugesWithStatus: async (params: { search?: string } = {}) => {
    const rows = await db
      .select(gaugeColumns)
      .from(gauges)
      .where(whereAll([
        eq(gauges.isActive, true),
        params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
      ]))
      .orderBy(gauges.code)
    const now = new Date()
    return rows.map(g => withCalibrationState(g, now))
  },

  getOverdueGauges: async () =>
    (await toolroomService.listGaugesWithStatus()).filter(g => g.dueState === 'OVERDUE'),

  /** Overdue plus due within DUE_SOON_DAYS, soonest first. */
  getDueCalibrations: async () =>
    (await toolroomService.listGaugesWithStatus())
      .filter(g => g.dueState === 'OVERDUE' || g.dueState === 'DUE_SOON')
      .sort((a, b) => (a.daysUntilDue ?? -Infinity) - (b.daysUntilDue ?? -Infinity)),

  getGaugeIssue: async (issueId: string) => {
    const [issue] = await db
      .select(gaugeIssueColumns)
      .from(gaugeIssues)
      .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
      .leftJoin(employees, eq(gaugeIssues.issuedTo, employees.id))
      .where(eq(gaugeIssues.id, issueId))
      .limit(1)
    if (!issue) throw new AppError('Gauge issue record not found', 404)
    return issue
  },

  issueGauge: async (
    gaugeId: string, jobCardId: string | null | undefined, inspectionId: string | null | undefined,
    issuedTo: string, purpose: string | null | undefined,
  ) => {
    const [gauge] = await db
      .select({ id: gauges.id, isActive: gauges.isActive, calibrationStatus: gauges.calibrationStatus, nextCalibrationDue: gauges.nextCalibrationDue })
      .from(gauges)
      .where(eq(gauges.id, gaugeId))
      .limit(1)
    if (!gauge) throw new AppError('Gauge not found', 404)
    if (!gauge.isActive) throw new AppError('Gauge is inactive and cannot be issued', 400)
    const state = withCalibrationState(gauge)
    if (state.isOverdue) throw new AppError('Gauge is overdue for calibration and cannot be issued', 400)
    if (state.dueState === 'IN_CALIBRATION') throw new AppError('Gauge is out for calibration and cannot be issued', 400)

    const [issue] = await db
      .insert(gaugeIssues)
      .values({ gaugeId, jobCardId: jobCardId ?? null, inspectionId: inspectionId ?? null, issuedTo, purpose: purpose ?? null })
      .returning({ id: gaugeIssues.id })
    return toolroomService.getGaugeIssue(issue.id)
  },

  returnGauge: async (gaugeId: string, issueId: string) => {
    const current = await toolroomService.getGaugeIssue(issueId)
    if (current.gaugeId !== gaugeId) throw new AppError('Gauge issue record not found for this gauge', 404)
    if (current.returnedAt) throw new AppError('This gauge has already been returned', 409)
    await db.update(gaugeIssues).set({ returnedAt: new Date() }).where(eq(gaugeIssues.id, issueId))
    return toolroomService.getGaugeIssue(issueId)
  },

  /** Records a calibration and updates the gauge. validUntil defaults to date + calibration frequency on PASS. */
  calibrateGauge: async (gaugeId: string, data: CalibrateGaugeInput) => {
    const [gauge] = await db
      .select({ id: gauges.id, calibrationFrequencyDays: gauges.calibrationFrequencyDays })
      .from(gauges)
      .where(eq(gauges.id, gaugeId))
      .limit(1)
    if (!gauge) throw new AppError('Gauge not found', 404)

    const validUntil = data.validUntil
      ?? (data.result === 'PASS' && gauge.calibrationFrequencyDays
        ? new Date(data.calibrationDate.getTime() + gauge.calibrationFrequencyDays * DAY_MS)
        : null)

    const id = await db.transaction(async tx => {
      const [calibration] = await tx
        .insert(gaugeCalibrations)
        .values({
          gaugeId,
          calibrationDate: data.calibrationDate,
          doneBy: data.doneBy ?? null,
          certificateNo: data.certificateNo ?? null,
          validUntil,
          result: data.result,
          notes: data.notes ?? null,
        })
        .returning({ id: gaugeCalibrations.id })

      await tx
        .update(gauges)
        .set({
          calibrationStatus: data.result === 'PASS' ? 'VALID' : 'OVERDUE',
          lastCalibratedAt: data.calibrationDate,
          nextCalibrationDue: validUntil,
          certificateNo: data.certificateNo ?? null,
        })
        .where(eq(gauges.id, gaugeId))
      return calibration.id
    })

    const [row] = await db
      .select(calibrationColumns)
      .from(gaugeCalibrations)
      .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
      .where(eq(gaugeCalibrations.id, id))
      .limit(1)
    return row
  },

  listGaugeIssues: async (params: Page & { status?: IssueState; gaugeId?: string; search?: string } = {}) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      issueStateFilter(gaugeIssues.returnedAt, params.status),
      params.gaugeId ? eq(gaugeIssues.gaugeId, params.gaugeId) : undefined,
      params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
    ])
    const rows = await db
      .select(gaugeIssueColumns)
      .from(gaugeIssues)
      .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
      .leftJoin(employees, eq(gaugeIssues.issuedTo, employees.id))
      .where(where)
      .orderBy(desc(gaugeIssues.issuedAt))
      .limit(pageSize)
      .offset(offset)
    const [{ total }] = await db
      .select({ total: count() })
      .from(gaugeIssues)
      .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
      .where(where)
    return { items: rows, total: Number(total), page, pageSize }
  },

  listCalibrationLogs: async (params: Page & { gaugeId?: string; search?: string } = {}) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.gaugeId ? eq(gaugeCalibrations.gaugeId, params.gaugeId) : undefined,
      params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
    ])
    const rows = await db
      .select(calibrationColumns)
      .from(gaugeCalibrations)
      .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
      .where(where)
      .orderBy(desc(gaugeCalibrations.calibrationDate))
      .limit(pageSize)
      .offset(offset)
    const [{ total }] = await db
      .select({ total: count() })
      .from(gaugeCalibrations)
      .leftJoin(gauges, eq(gaugeCalibrations.gaugeId, gauges.id))
      .where(where)
    return { items: rows, total: Number(total), page, pageSize }
  },

  // FIXTURE ASSETS
  getFixtureAsset: async (id: string) => {
    const [asset] = await db.select(fixtureColumns).from(fixtureAssets).where(eq(fixtureAssets.id, id)).limit(1)
    if (!asset) throw new AppError('Fixture asset not found', 404)
    return withMaintenanceState(asset)
  },

  deleteFixtureAsset: async (id: string) => {
    const [{ logs }] = await db
      .select({ logs: count() })
      .from(fixtureMaintenanceLog)
      .where(eq(fixtureMaintenanceLog.fixtureId, id))
    if (Number(logs) > 0) throw new AppError('Fixture has maintenance history — set its status to RETIRED instead', 409)
    const [asset] = await db.delete(fixtureAssets).where(eq(fixtureAssets.id, id)).returning({ id: fixtureAssets.id })
    if (!asset) throw new AppError('Fixture asset not found', 404)
  },

  /** Paginated list plus a status breakdown over all fixtures (for the KPI cards). */
  listFixtureAssets: async (params: Page & { search?: string; status?: FixtureStatus; assetType?: FixtureType }) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.status ? eq(fixtureAssets.status, params.status) : undefined,
      params.assetType ? eq(fixtureAssets.assetType, params.assetType) : undefined,
      params.search
        ? or(
          ilike(fixtureAssets.code, like(params.search)),
          ilike(fixtureAssets.name, like(params.search)),
          ilike(fixtureAssets.currentLocation, like(params.search)),
        )
        : undefined,
    ])
    const rows = await db
      .select(fixtureColumns)
      .from(fixtureAssets)
      .where(where)
      .orderBy(fixtureAssets.code)
      .limit(pageSize)
      .offset(offset)
    const [{ total }] = await db.select({ total: count() }).from(fixtureAssets).where(where)
    const byStatus = await db
      .select({ status: fixtureAssets.status, n: count() })
      .from(fixtureAssets)
      .groupBy(fixtureAssets.status)
    const countOf = (s: FixtureStatus) => Number(byStatus.find(r => r.status === s)?.n ?? 0)
    const now = new Date()
    return {
      items: rows.map(r => withMaintenanceState(r, now)),
      total: Number(total),
      page,
      pageSize,
      summary: {
        total: byStatus.reduce((s, r) => s + Number(r.n), 0),
        available: countOf('AVAILABLE'),
        inUse: countOf('IN_USE'),
        maintenance: countOf('MAINTENANCE'),
        retired: countOf('RETIRED'),
      },
    }
  },

  createFixtureAsset: async (data: typeof fixtureAssets.$inferInsert) => {
    const [asset] = await db.insert(fixtureAssets).values(data).returning({ id: fixtureAssets.id })
    return toolroomService.getFixtureAsset(asset.id)
  },

  updateFixtureAsset: async (id: string, data: Partial<typeof fixtureAssets.$inferInsert>) => {
    if (!Object.keys(data).length) return toolroomService.getFixtureAsset(id)
    const [asset] = await db.update(fixtureAssets).set(data).where(eq(fixtureAssets.id, id)).returning({ id: fixtureAssets.id })
    if (!asset) throw new AppError('Fixture asset not found', 404)
    return toolroomService.getFixtureAsset(id)
  },

  addFixtureMaintenance: async (fixtureId: string, data: FixtureMaintenanceInput) => {
    await toolroomService.getFixtureAsset(fixtureId)
    return db.transaction(async tx => {
      const [log] = await tx
        .insert(fixtureMaintenanceLog)
        .values({
          fixtureId,
          maintenanceType: data.maintenanceType ?? null,
          doneBy: data.doneBy ?? null,
          doneAt: data.doneAt,
          nextDue: data.nextDue ?? null,
          notes: data.notes ?? null,
          cost: data.cost ?? null,
        })
        .returning(maintenanceColumns)
      if (data.nextDue) {
        await tx.update(fixtureAssets).set({ nextMaintenanceDue: data.nextDue }).where(eq(fixtureAssets.id, fixtureId))
      }
      return log
    })
  },
}
