// Queries shared by the operator job lists (available jobs, my jobs, my history).
import { eq, and, sql, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { jobCards, machines, items, operations, workOrders, jobTimeLogs, productionPieces } from '@/db/schema'

/** What runs on each job card right now: activity, piece and since when (operator lists, machine view). */
export const withCurrent = async <T extends { id: string }>(rows: T[]) => {
  if (!rows.length) return rows.map(r => ({ ...r, current: null }))
  const open = await db
    .select({ jobCardId: jobTimeLogs.jobCardId, activity: jobTimeLogs.activity, startedAt: jobTimeLogs.startedAt,
      pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo })
    .from(jobTimeLogs)
    .leftJoin(productionPieces, eq(jobTimeLogs.pieceId, productionPieces.id))
    .where(and(inArray(jobTimeLogs.jobCardId, rows.map(r => r.id)), sql`${jobTimeLogs.endedAt} IS NULL`))
  const byJob = new Map(open.map(o => [o.jobCardId, o]))
  return rows.map(r => ({ ...r, current: byJob.get(r.id) ?? null }))
}

// Columns shared by operator job lists
const jobListColumns = {
  id: jobCards.id,
  jcNo: jobCards.jcNo,
  status: jobCards.status,
  plannedQty: jobCards.plannedQty,
  goodQty: jobCards.goodQty,
  rejectQty: jobCards.rejectQty,
  machineName: machines.name,
  operationName: operations.name,
  itemName: items.name,
  woNo: workOrders.woNo,
}

export const jobListQuery = () =>
  db
    .select({
      ...jobListColumns,
      startedAt: jobCards.startedAt,
      completedAt: jobCards.completedAt,
      materialLotId: jobCards.materialLotId,
    })
    .from(jobCards)
    .leftJoin(machines, eq(jobCards.machineId, machines.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
