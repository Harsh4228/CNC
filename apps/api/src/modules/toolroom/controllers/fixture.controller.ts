import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { fixtureAssets, fixtureMaintenanceLog } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import {
  fixtureColumns, maintenanceColumns, type FixtureStatus, type FixtureType, type FixtureInsert, type Page,
} from '../toolroom.types'
import { q, paging, whereAll, like, withMaintenanceState } from '../toolroom.helpers'
import type { FixtureMaintenanceInput } from '../toolroom.validation'

/** Fixture maintenance cost reaches roles with costing.view only. */
const MAINTENANCE_RULES: RedactRules = { cost: ['cost'] }

const getFixtureAsset = async (id: string) => {
  const [asset] = await db.select(fixtureColumns).from(fixtureAssets).where(eq(fixtureAssets.id, id)).limit(1)
  if (!asset) throw new AppError('Fixture asset not found', 404)
  return withMaintenanceState(asset)
}

export const fixtureController = {
  /** Paginated list plus a status breakdown over all fixtures (for the KPI cards). */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(fixtureAssets, ['id', 'code', 'name', 'assetType', 'ownership', 'customerId', 'currentLocation', 'status', 'lastUsedAt', 'nextMaintenanceDue', 'notes']), fixtureAssets.id)
      const params = q<Page & { search?: string; status?: FixtureStatus; assetType?: FixtureType }>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.status ? eq(fixtureAssets.status, params.status) : undefined,
        params.assetType ? eq(fixtureAssets.assetType, params.assetType) : undefined,
        params.search
          ? or(
            ilike(fixtureAssets.code, like(params.search)),
            ilike(fixtureAssets.name, like(params.search)),
            ilike(fixtureAssets.currentLocation, like(params.search)),
          )
          : undefined,
      ]))
      const rows = await db
        .select(fixtureColumns)
        .from(fixtureAssets)
        .where(where)
        .orderBy(...tq.orderBy(fixtureAssets.code))
        .limit(pageSize)
        .offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(fixtureAssets).where(where)
      const byStatus = await db
        .select({ status: fixtureAssets.status, n: count() })
        .from(fixtureAssets)
        .groupBy(fixtureAssets.status)
      const countOf = (s: FixtureStatus) => Number(byStatus.find(r => r.status === s)?.n ?? 0)
      const now = new Date()
      const result = {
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
      // Same envelope as paginated(), plus the status summary for the KPI cards.
      success(res, { ...result, limit: result.pageSize, totalPages: Math.ceil(result.total / result.pageSize) })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await getFixtureAsset(req.params.id))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as FixtureInsert
      const [asset] = await db.insert(fixtureAssets).values(data).returning({ id: fixtureAssets.id })
      success(res, await getFixtureAsset(asset.id), 'Fixture asset created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as Partial<FixtureInsert>
      if (Object.keys(data).length) {
        const [asset] = await db.update(fixtureAssets).set(data).where(eq(fixtureAssets.id, id)).returning({ id: fixtureAssets.id })
        if (!asset) throw new AppError('Fixture asset not found', 404)
      }
      success(res, await getFixtureAsset(id), 'Fixture asset updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [{ logs }] = await db
        .select({ logs: count() })
        .from(fixtureMaintenanceLog)
        .where(eq(fixtureMaintenanceLog.fixtureId, id))
      if (Number(logs) > 0) throw new AppError('Fixture has maintenance history — set its status to RETIRED instead', 409)
      const [asset] = await db.delete(fixtureAssets).where(eq(fixtureAssets.id, id)).returning({ id: fixtureAssets.id })
      if (!asset) throw new AppError('Fixture asset not found', 404)
      success(res, null, 'Fixture asset deleted')
    } catch (err) { next(err) }
  },

  addMaintenance: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const fixtureId = req.params.id
      const data = req.body as FixtureMaintenanceInput
      await getFixtureAsset(fixtureId)
      const log = await db.transaction(async tx => {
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
      success(res, redact(req.user?.role, log, MAINTENANCE_RULES), 'Maintenance logged', 201)
    } catch (err) { next(err) }
  },
}
