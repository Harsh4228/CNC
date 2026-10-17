import { Request, Response, NextFunction } from 'express'
import { eq, and, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, machines, employees } from '@/db/schema'
import { success } from '@/utils/response'

export const shopFloorController = {
  status: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          machineId: machines.id,
          machineCode: machines.code,
          machineName: machines.name,
          machineStatus: machines.currentStatus,
          jobId: jobCards.id,
          jcNo: jobCards.jcNo,
          jobStatus: jobCards.status,
          plannedQty: jobCards.plannedQty,
          goodQty: jobCards.goodQty,
          startedAt: jobCards.startedAt,
          operatorId: employees.id,
          operatorName: employees.name,
        })
        .from(machines)
        .leftJoin(jobCards, and(eq(jobCards.machineId, machines.id), eq(jobCards.status, 'IN_PROGRESS')))
        .leftJoin(employees, eq(jobCards.operatorId, employees.id))
        .where(eq(machines.isActive, true))
        .orderBy(asc(machines.code))

      // One entry per machine (first in-progress job wins)
      const seen = new Set<string>()
      success(res, rows
        .filter(r => !seen.has(r.machineId) && !!seen.add(r.machineId))
        .map(r => ({
          machine: { id: r.machineId, code: r.machineCode, name: r.machineName, status: r.machineStatus },
          currentJob: r.jobId
            ? { id: r.jobId, jcNo: r.jcNo, status: r.jobStatus, plannedQty: r.plannedQty, goodQty: r.goodQty, startedAt: r.startedAt }
            : null,
          operator: r.operatorId ? { id: r.operatorId, name: r.operatorName } : null,
          runningSince: r.startedAt ?? null,
          targetQty: r.plannedQty ?? null,
          actualQty: r.goodQty ?? null,
        })))
    } catch (err) { next(err) }
  },
}
