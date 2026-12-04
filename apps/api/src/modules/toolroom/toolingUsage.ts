// Tool Room → Tooling usage: one place to see where the tools and inserts went — every stock movement (received,
// issued, operator changes, counts, scrap), what is fitted on each machine now, and every corner / insert / tool change
// the operators made at the machines (shopfloor/toolChanges.ts). Read only.
import type { Request, Response, NextFunction } from 'express'
import { and, desc, eq, gte, isNull, lte, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { db } from '@/config/database'
import {
  cuttingInserts, employees, jobCards, lotTasks, machineInsertSeats, machineToolEvents, machines, toolingLedger, tools, vendors, workOrders,
} from '@/db/schema'
import { success } from '@/utils/response'
import { insertLabelSql } from '@/modules/master/master.types'
import { canSeeCosts } from '@/utils/visibility'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const optEnum = <T extends [string, ...string[]]>(values: T) => z.preprocess(v => (isBlank(v) ? undefined : v), z.enum(values).optional())
const optDay = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional())

export const usageQuery = z.object({
  from: optDay,
  to: optDay,
  kind: optEnum(['tool', 'insert']),
})
type UsageQuery = z.infer<typeof usageQuery>
const LIMIT = 1000

/** The whole of the "to" day counts */
const endOfDay = (d: Date) => { const e = new Date(d); e.setHours(23, 59, 59, 999); return e }
const between = (col: typeof toolingLedger.createdAt | typeof machineToolEvents.createdAt, q: UsageQuery): SQL[] => [
  ...(q.from ? [gte(col, q.from)] : []),
  ...(q.to ? [lte(col, endOfDay(q.to))] : []),
]

export const toolingUsageController = {
  /** Every stock movement of every tool and insert, newest first */
  movements: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as UsageQuery
      const conds = between(toolingLedger.createdAt, q)
      if (q.kind === 'tool') conds.push(sql`${toolingLedger.toolId} is not null`)
      if (q.kind === 'insert') conds.push(sql`${toolingLedger.insertId} is not null`)
      const rows = await db.select({
        id: toolingLedger.id, txnType: toolingLedger.txnType, qty: toolingLedger.qty, balanceAfter: toolingLedger.balanceAfter,
        reason: toolingLedger.reason, challanNo: toolingLedger.challanNo, unitPrice: toolingLedger.unitPrice, createdAt: toolingLedger.createdAt,
        toolId: toolingLedger.toolId, toolCode: tools.code, toolName: tools.name,
        insertId: toolingLedger.insertId, insertCode: cuttingInserts.code, insertName: insertLabelSql(),
        jcNo: jobCards.jcNo, employeeName: employees.name, employeeCode: employees.code, vendorName: vendors.name,
      }).from(toolingLedger)
        .leftJoin(tools, eq(toolingLedger.toolId, tools.id))
        .leftJoin(cuttingInserts, eq(toolingLedger.insertId, cuttingInserts.id))
        .leftJoin(jobCards, eq(toolingLedger.jobCardId, jobCards.id))
        .leftJoin(employees, eq(toolingLedger.employeeId, employees.id))
        .leftJoin(vendors, eq(toolingLedger.vendorId, vendors.id))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(toolingLedger.createdAt)).limit(LIMIT)
      const showPrice = canSeeCosts(req.user?.role)
      success(res, rows.map(({ unitPrice, toolId, toolCode, toolName, insertId, insertCode, insertName, ...r }) => ({
        ...r,
        kind: toolId ? 'tool' : 'insert',
        itemId: toolId ?? insertId, code: toolCode ?? insertCode, name: toolName ?? insertName,
        ...(showPrice ? { unitPrice: unitPrice === null ? null : Number(unitPrice) } : {}),
      })))
    } catch (err) { next(err) }
  },

  /** The inserts fitted on the machines right now, with the corners used */
  onMachines: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: machineInsertSeats.id, machineCode: machines.code, machineName: machines.name,
        toolCode: tools.code, toolName: tools.name, pocket: machineInsertSeats.pocket, seatNo: machineInsertSeats.seatNo,
        insertCode: insertLabelSql(), insertName: cuttingInserts.code,
        cornersTotal: machineInsertSeats.cornersTotal, cornersUsed: machineInsertSeats.cornersUsed,
        fittedAt: machineInsertSeats.fittedAt, fittedBy: employees.name,
      }).from(machineInsertSeats)
        .innerJoin(machines, eq(machineInsertSeats.machineId, machines.id))
        .innerJoin(tools, eq(machineInsertSeats.toolId, tools.id))
        .innerJoin(cuttingInserts, eq(machineInsertSeats.insertId, cuttingInserts.id))
        .leftJoin(employees, eq(machineInsertSeats.fittedBy, employees.id))
        .where(isNull(machineInsertSeats.removedAt))
        .orderBy(machines.code, machineInsertSeats.pocket, tools.code, machineInsertSeats.seatNo)
      success(res, rows)
    } catch (err) { next(err) }
  },

  /** Every corner / insert / tool change the operators booked at the machines, newest first */
  changes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as UsageQuery
      const conds = between(machineToolEvents.createdAt, q)
      if (q.kind === 'tool') conds.push(eq(machineToolEvents.type, 'TOOL'))
      if (q.kind === 'insert') conds.push(sql`${machineToolEvents.type} in ('CORNER', 'INSERT')`)
      const ins = alias(cuttingInserts, 'ev_insert')
      const newTool = alias(tools, 'ev_new_tool')
      const rows = await db.select({
        id: machineToolEvents.id, type: machineToolEvents.type, createdAt: machineToolEvents.createdAt,
        machineCode: machines.code, toolCode: tools.code, toolName: tools.name, pocket: machineToolEvents.pocket, seatNo: machineToolEvents.seatNo,
        insertCode: insertLabelSql(ins), cornersUsedAfter: machineToolEvents.cornersUsedAfter, newFromStock: machineToolEvents.newFromStock,
        newToolCode: newTool.code,
        reason: machineToolEvents.reason, employeeName: employees.name, employeeCode: employees.code,
        taskNo: lotTasks.taskNo, woNo: workOrders.woNo,
      }).from(machineToolEvents)
        .innerJoin(machines, eq(machineToolEvents.machineId, machines.id))
        .innerJoin(tools, eq(machineToolEvents.toolId, tools.id))
        .leftJoin(ins, eq(machineToolEvents.insertId, ins.id))
        .leftJoin(newTool, eq(machineToolEvents.newToolId, newTool.id))
        .leftJoin(employees, eq(machineToolEvents.employeeId, employees.id))
        .leftJoin(lotTasks, eq(machineToolEvents.taskId, lotTasks.id))
        .leftJoin(workOrders, eq(lotTasks.woId, workOrders.id))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(machineToolEvents.createdAt)).limit(LIMIT)
      success(res, rows)
    } catch (err) { next(err) }
  },
}
