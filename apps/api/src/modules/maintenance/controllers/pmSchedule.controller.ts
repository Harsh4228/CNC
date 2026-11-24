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
import { withRunningHours } from '../pmHours'

type PmBase = { machineId: string; basis: string; frequencyHours: number | null; lastDoneAt: Date | null; createdFrom: Date | null; nextDueAt: Date | null }

/**
 * Due state of a schedule. DAYS: by the next due date. RUNNING_HOURS: due when the machine has run its hours —
 * or by the date, whichever comes first (the date is the "at least every N days" limit).
 */
const dueOf = (nextDueAt: Date | null, hours: { isOverdue: boolean; isDueSoon: boolean } | null) => {
  const byDate = pmDue(nextDueAt)
  if (!hours) return byDate
  return {
    ...byDate,
    isOverdue: byDate.isOverdue || hours.isOverdue,
    isDueThisWeek: !hours.isOverdue && (byDate.isDueThisWeek || hours.isDueSoon),
  }
}
const present = async <T extends PmBase>(rows: T[]) =>
  (await withRunningHours(rows)).map(s => ({ ...s, ...dueOf(s.nextDueAt, s.hours) }))

export const pmScheduleController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(machinePmSchedules, ['id', 'machineId', 'pmType', 'basis', 'frequencyDays', 'frequencyHours', 'lastDoneAt', 'nextDueAt', 'isActive']), machinePmSchedules.id)
      const params = req.query as unknown as ListPmQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 50
      const offset = (page - 1) * pageSize

      const conditions = [eq(machinePmSchedules.isActive, true)]
      if (params.machineId) conditions.push(eq(machinePmSchedules.machineId, params.machineId))

      const now = new Date()
      const weekAhead = new Date(now.getTime() + 7 * DAY_MS)

      const [schedules, [agg], hourly] = await Promise.all([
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
        // Running-hours schedules are due by hours too: counted here, not in SQL (hours come from logs)
        db.select(pmColumns).from(machinePmSchedules)
          .where(tq.whereWith(and(...conditions, eq(machinePmSchedules.basis, 'RUNNING_HOURS')))),
      ])
      const hourlyDue = (await present(hourly)).filter(s => s.hours)
      // A schedule already overdue / due by its date is counted once
      const extraOverdue = hourlyDue.filter(s => s.hours?.isOverdue && !pmDue(s.nextDueAt).isOverdue).length
      const extraSoon = hourlyDue.filter(s => s.isDueThisWeek && !pmDue(s.nextDueAt).isDueThisWeek && !pmDue(s.nextDueAt).isOverdue).length

      sendPage(res, {
        items: await present(schedules),
        total: Number(agg.total),
        page,
        pageSize,
        summary: { total: Number(agg.total), overdue: Number(agg.overdue) + extraOverdue, dueThisWeek: Number(agg.dueThisWeek) + extraSoon },
      })
    } catch (err) { next(err) }
  },

  overdue: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({ ...pmColumns, machineName: machines.name, machineCode: machines.code })
        .from(machinePmSchedules)
        .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
        .where(eq(machinePmSchedules.isActive, true))
        .orderBy(machinePmSchedules.nextDueAt)
      success(res, (await present(rows)).filter(s => s.isOverdue))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreatePmBody
      const [schedule] = await db
        .insert(machinePmSchedules)
        .values({
          ...data,
          frequencyHours: data.basis === 'RUNNING_HOURS' ? data.frequencyHours ?? null : null,
          nextDueAt: data.nextDueAt ?? null, isActive: true,
        })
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
      success(res, (await present([schedule]))[0])
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdatePmBody
      const [schedule] = await db
        .update(machinePmSchedules)
        .set({ ...data, ...(data.basis === 'DAYS' ? { frequencyHours: null } : {}) })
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

  /** Done: the hours count again from now, and the day limit moves on by frequencyDays */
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
      success(res, (await present([updated]))[0], 'PM completed, next due date updated')
    } catch (err) { next(err) }
  },
}
