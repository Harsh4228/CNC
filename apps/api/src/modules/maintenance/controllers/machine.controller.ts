import { Request, Response, NextFunction } from 'express'
import { eq, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { maintenanceTickets, machinePmSchedules } from '@/db/schema'
import { success } from '@/utils/response'
import { pmColumns } from '../maintenance.types'
import { pmDue } from '../maintenance.helpers'

export const machineController = {
  /** Maintenance history of one machine: its tickets (latest 50) and PM schedules. */
  getHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const machineId = req.params.id
      const [tickets, pmSchedules] = await Promise.all([
        db
          .select({
            id: maintenanceTickets.id,
            ticketNo: maintenanceTickets.ticketNo,
            ticketType: maintenanceTickets.ticketType,
            priority: maintenanceTickets.priority,
            status: maintenanceTickets.status,
            description: maintenanceTickets.description,
            resolution: maintenanceTickets.resolution,
            reportedAt: maintenanceTickets.reportedAt,
            createdAt: maintenanceTickets.createdAt,
          })
          .from(maintenanceTickets)
          .where(eq(maintenanceTickets.machineId, machineId))
          .orderBy(desc(maintenanceTickets.createdAt))
          .limit(50),
        db
          .select(pmColumns)
          .from(machinePmSchedules)
          .where(eq(machinePmSchedules.machineId, machineId)),
      ])
      success(res, { tickets, pmSchedules: pmSchedules.map(s => ({ ...s, ...pmDue(s.nextDueAt) })) })
    } catch (err) { next(err) }
  },
}
