import { Request, Response, NextFunction } from 'express'
import { eq, asc, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, maintenanceTickets, machinePmSchedules } from '@/db/schema'
import { success } from '@/utils/response'

export const maintenanceController = {
  calendar: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [openTickets, pmSchedules] = await Promise.all([
        db
          .select({
            id: maintenanceTickets.id,
            ticketNo: maintenanceTickets.ticketNo,
            machineId: maintenanceTickets.machineId,
            machineCode: machines.code,
            machineName: machines.name,
            ticketType: maintenanceTickets.ticketType,
            priority: maintenanceTickets.priority,
            status: maintenanceTickets.status,
            description: maintenanceTickets.description,
            reportedAt: maintenanceTickets.reportedAt,
            createdAt: maintenanceTickets.createdAt,
          })
          .from(maintenanceTickets)
          .leftJoin(machines, eq(maintenanceTickets.machineId, machines.id))
          .where(sql`${maintenanceTickets.status} IN ('OPEN', 'IN_PROGRESS')`)
          .orderBy(asc(maintenanceTickets.createdAt)),
        db
          .select({
            id: machinePmSchedules.id,
            machineId: machinePmSchedules.machineId,
            machineCode: machines.code,
            machineName: machines.name,
            pmType: machinePmSchedules.pmType,
            frequencyDays: machinePmSchedules.frequencyDays,
            lastDoneAt: machinePmSchedules.lastDoneAt,
            nextDueAt: machinePmSchedules.nextDueAt,
          })
          .from(machinePmSchedules)
          .leftJoin(machines, eq(machinePmSchedules.machineId, machines.id))
          .where(eq(machinePmSchedules.isActive, true))
          .orderBy(asc(machinePmSchedules.nextDueAt)),
      ])

      success(res, { openTickets, pmSchedules })
    } catch (err) { next(err) }
  },
}
