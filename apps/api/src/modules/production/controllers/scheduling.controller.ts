// Scheduling board (open job cards per machine) and machine capacity (open job cards vs shift hours).
import { Request, Response, NextFunction } from 'express'
import { eq, and, asc, sql, notInArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, machines } from '@/db/schema'
import { success } from '@/utils/response'

export const schedulingController = {
  scheduling: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          machineId: jobCards.machineId,
          machineCode: machines.code,
          machineName: machines.name,
          status: jobCards.status,
          startedAt: jobCards.startedAt,
          completedAt: jobCards.completedAt,
          sequence: jobCards.sequence,
        })
        .from(jobCards)
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .where(notInArray(jobCards.status, ['COMPLETED', 'ON_HOLD']))
        .orderBy(asc(jobCards.sequence))
      success(res, rows)
    } catch (err) { next(err) }
  },

  capacity: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: machines.id,
          code: machines.code,
          name: machines.name,
          status: machines.currentStatus,
          capacityHours: machines.shiftCapacityHours,
          assignedJobs: sql<number>`COUNT(${jobCards.id})::int`,
        })
        .from(machines)
        .leftJoin(jobCards, and(eq(jobCards.machineId, machines.id), notInArray(jobCards.status, ['COMPLETED', 'ON_HOLD'])))
        .where(eq(machines.isActive, true))
        .groupBy(machines.id)
        .orderBy(asc(machines.code))

      success(res, rows.map(m => ({
        machine: { id: m.id, code: m.code, name: m.name, status: m.status },
        assignedJobs: Number(m.assignedJobs),
        capacityHours: m.capacityHours,
      })))
    } catch (err) { next(err) }
  },
}
