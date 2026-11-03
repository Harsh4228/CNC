import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, lt, lte, gte, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { machinePmSchedules, machines } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { addDays } from 'date-fns'
import type { CreatePmBody, UpdatePmBody, ListPmQuery } from '../maintenance.validation'
import { pmColumns } from '../maintenance.types'
import { DAY_MS, pmDue, sendPage } from '../maintenance.helpers'

export const pmScheduleController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(machinePmSchedules, ['id', 'machineId', 'pmType', 'frequencyDays', 'lastDoneAt', 'nextDueAt', 'isActive']), machinePmSchedules.id)
      const params = req.query as unknown as ListPmQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 50
      const offset = (page - 1) * pageSize

      const conditions = [eq(machinePmSchedules.isActive, true)]
      if (params.machineId) conditions.push(eq(machinePmSchedules.machineId, params.machineId))

      const now = new Date()
      const weekAhead = new Date(now.getTime() + 7 * DAY_MS)

      const [schedules, [agg]] = await Promise.all([
        db
          .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
          .from(machinePmSchedules)
          .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
          .where(tq.whereWith(and(...conditions)))
          .limit(pageSize)
          .offset(offset)
          .orderBy(...tq.orderBy(machinePmSchedules.nextDueAt)),
        db
          .select({
            total: count(),
            overdue: sql<number>`COUNT(*) FILTER (WHERE ${lt(machinePmSchedules.nextDueAt, now)})::int`,
            dueThisWeek: sql<number>`COUNT(*) FILTER (WHERE ${gte(machinePmSchedules.nextDueAt, now)} AND ${lte(machinePmSchedules.nextDueAt, weekAhead)})::int`,
          })
          .from(machinePmSchedules)
          .where(tq.whereWith(and(...conditions))),
      ])

      sendPage(res, {
        items: schedules.map(s => ({ ...s, ...pmDue(s.nextDueAt) })),
        total: Number(agg.total),
        page,
        pageSize,
        summary: { total: Number(agg.total), overdue: Number(agg.overdue), dueThisWeek: Number(agg.dueThisWeek) },
      })
    } catch (err) { next(err) }
  },

  overdue: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
        .from(machinePmSchedules)
        .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
        .where(and(eq(machinePmSchedules.isActive, true), lte(machinePmSchedules.nextDueAt, new Date())))
        .orderBy(machinePmSchedules.nextDueAt)
      success(res, rows.map(s => ({ ...s, ...pmDue(s.nextDueAt) })))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreatePmBody
      const [schedule] = await db
        .insert(machinePmSchedules)
        .values({ ...data, nextDueAt: data.nextDueAt ?? null, isActive: true })
        .returning(pmColumns)
      success(res, schedule, 'PM schedule created', 201)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [schedule] = await db
        .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
        .from(machinePmSchedules)
        .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
        .where(eq(machinePmSchedules.id, req.params.id))
        .limit(1)
      if (!schedule) throw new AppError('PM schedule not found', 404)
      success(res, { ...schedule, ...pmDue(schedule.nextDueAt) })
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdatePmBody
      const [schedule] = await db
        .update(machinePmSchedules)
        .set(data)
        .where(eq(machinePmSchedules.id, req.params.id))
        .returning(pmColumns)
      if (!schedule) throw new AppError('PM schedule not found', 404)
      success(res, schedule, 'PM schedule updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [schedule] = await db
        .update(machinePmSchedules)
        .set({ isActive: false })
        .where(eq(machinePmSchedules.id, req.params.id))
        .returning({ id: machinePmSchedules.id })
      if (!schedule) throw new AppError('PM schedule not found', 404)
      success(res, null, 'PM schedule deleted')
    } catch (err) { next(err) }
  },

  complete: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const scheduleId = req.params.id
      const [schedule] = await db
        .select({ frequencyDays: machinePmSchedules.frequencyDays, isActive: machinePmSchedules.isActive })
        .from(machinePmSchedules)
        .where(eq(machinePmSchedules.id, scheduleId))
        .limit(1)
      if (!schedule || !schedule.isActive) throw new AppError('PM schedule not found', 404)

      const now = new Date()
      const [updated] = await db
        .update(machinePmSchedules)
        .set({ lastDoneAt: now, nextDueAt: addDays(now, schedule.frequencyDays) })
        .where(eq(machinePmSchedules.id, scheduleId))
        .returning(pmColumns)
      success(res, { ...updated, ...pmDue(updated.nextDueAt) }, 'PM completed, next due date updated')
    } catch (err) { next(err) }
  },
}
