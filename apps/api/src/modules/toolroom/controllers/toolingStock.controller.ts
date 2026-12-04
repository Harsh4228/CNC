import { Request, Response, NextFunction } from 'express'
import { desc, eq, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { cuttingInserts, employees, jobCards, toolIssues, toolingLedger, tools, vendors } from '@/db/schema'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { isLow, moveStock, reorderQty, usedSql, type ToolingKind } from '../toolingStock'
import { issueTool } from '../toolIssue'
import { issueInsert } from '../insertIssues'
import { insertLabelSql } from '@/modules/master/master.types'

const kindOf = (req: Request) => req.params.kind as ToolingKind
// Written out in full: in a single-table select Drizzle drops the table name from column references, so the
// outer id would resolve to the subquery's own table and never match.
const lastCount = (column: typeof toolingLedger.toolId | typeof toolingLedger.insertId, outerId: SQL) =>
  sql<Date | null>`(select max(${toolingLedger.createdAt}) from ${toolingLedger} where ${column} = ${outerId} and ${toolingLedger.txnType} = 'COUNT')`

export const toolingStockController = {
  /** Every active tool and insert with its stock: one list for the crib window. qty is the true balance (below 0 =
   *  used before any stock was entered); used is the positive count gone to use. */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [toolRows, insertRows] = await Promise.all([
        db.select({
          id: tools.id, code: tools.code, name: tools.name, type: tools.toolType, make: tools.make, isConsumable: tools.isConsumable,
          qty: tools.stockQty, minQty: tools.minStockQty, maxQty: tools.maxStockQty, location: tools.storageLocation, price: tools.costPerUnit,
          out: sql<number>`(select coalesce(sum(${toolIssues.issuedQty} - coalesce(${toolIssues.returnedQty}, 0)), 0)::int from ${toolIssues} where ${toolIssues.toolId} = "tools"."id" and ${toolIssues.returnedAt} is null)`,
          lastCountAt: lastCount(toolingLedger.toolId, sql`"tools"."id"`),
          used: usedSql(toolingLedger.toolId, sql`"tools"."id"`),
          // One code = one tool: where it is (rejected ones stay listed, so the tool room sees what was used up)
          size: tools.size, rejectedAt: tools.rejectedAt, rejectedReason: tools.rejectedReason,
          onMachine: sql<string | null>`(select m.code from machines m where m.id = "tools"."on_machine_id")`,
          usedAtMachines: sql<number>`(select count(*)::int from machine_tool_events e where e.type = 'TOOL' and (e.tool_id = "tools"."id" or e.new_tool_id = "tools"."id"))`,
        }).from(tools).where(or(eq(tools.isActive, true), isNotNull(tools.rejectedAt))),
        db.select({
          id: cuttingInserts.id, code: cuttingInserts.code, name: insertLabelSql(), type: cuttingInserts.grade, make: cuttingInserts.make,
          qty: cuttingInserts.currentStock, minQty: cuttingInserts.minStockQty, maxQty: cuttingInserts.maxStockQty,
          location: cuttingInserts.storageLocation, price: cuttingInserts.pricePerInsert,
          lastCountAt: lastCount(toolingLedger.insertId, sql`"cutting_inserts"."id"`),
          used: usedSql(toolingLedger.insertId, sql`"cutting_inserts"."id"`),
        }).from(cuttingInserts).where(eq(cuttingInserts.isActive, true)),
      ])
      const showPrice = canSeeCosts(req.user?.role)
      const row = <T extends { qty: number; minQty: number; maxQty: number | null; price: string | null }>(r: T) => {
        const { price, ...rest } = r
        return { ...rest, low: isLow(r.qty, r.minQty), reorderQty: reorderQty(r.qty, r.minQty, r.maxQty), ...(showPrice ? { price: price === null ? null : Number(price) } : {}) }
      }
      success(res, [
        ...toolRows.map(t => ({ kind: 'tool' as const, ...row(t) })),
        ...insertRows.map(i => ({ kind: 'insert' as const, isConsumable: true, out: 0, ...row(i) })),
      ].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })))
    } catch (err) { next(err) }
  },

  /** Every movement of one tool or insert, newest first. */
  ledger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const kind = kindOf(req)
      const rows = await db.select({
        id: toolingLedger.id, txnType: toolingLedger.txnType, qty: toolingLedger.qty, balanceAfter: toolingLedger.balanceAfter,
        reason: toolingLedger.reason, challanNo: toolingLedger.challanNo, unitPrice: toolingLedger.unitPrice, createdAt: toolingLedger.createdAt,
        jcNo: jobCards.jcNo, employeeName: employees.name, vendorName: vendors.name,
      }).from(toolingLedger)
        .leftJoin(jobCards, eq(toolingLedger.jobCardId, jobCards.id))
        .leftJoin(employees, eq(toolingLedger.employeeId, employees.id))
        .leftJoin(vendors, eq(toolingLedger.vendorId, vendors.id))
        .where(eq(kind === 'tool' ? toolingLedger.toolId : toolingLedger.insertId, req.params.id))
        .orderBy(desc(toolingLedger.createdAt)).limit(200)
      const showPrice = canSeeCosts(req.user?.role)
      success(res, rows.map(({ unitPrice, ...r }) => ({ ...r, ...(showPrice ? { unitPrice } : {}) })))
    } catch (err) { next(err) }
  },

  receive: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, vendorId, challanNo, unitPrice, notes, receivedBy, date } = req.body
      const moved = await db.transaction(tx => moveStock(tx, {
        kind: kindOf(req), id: req.params.id, delta: qty, txnType: 'RECEIPT', vendorId, challanNo, unitPrice, reason: notes, userId: req.user?.userId,
        employeeId: receivedBy ?? null, at: date ?? null,
      }))
      success(res, moved, `Received ${qty} of ${moved.code}`)
    } catch (err) { next(err) }
  },

  /** To an operator (and job). A reusable tool stays out until it is returned; anything else is used up. */
  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, issuedTo, jobCardId, notes, date } = req.body
      if (kindOf(req) === 'tool') {
        const issue = await issueTool(req.params.id, jobCardId, issuedTo, qty, req.user?.userId, notes)
        return success(res, issue, 'Tool issued')
      }
      // Inserts: off the shelf, and a line in the issue register until the person hands them back (good or for scrap)
      const moved = await db.transaction(tx => issueInsert(tx, {
        insertId: req.params.id, qty, issuedTo, jobCardId: jobCardId ?? null, notes: notes ?? null, at: date ?? null, userId: req.user?.userId ?? null,
      }))
      success(res, moved, `Issued ${qty} of ${moved.code}`)
    } catch (err) { next(err) }
  },

  /** Spares found bad on the shelf (damaged on arrival, dropped…): written off the stock as SCRAP. */
  scrap: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qty, reason } = req.body
      const moved = await db.transaction(tx => moveStock(tx, {
        kind: kindOf(req), id: req.params.id, delta: -qty, txnType: 'SCRAP', reason, userId: req.user?.userId,
      }))
      success(res, moved, `${qty} of ${moved.code} written off`)
    } catch (err) { next(err) }
  },

  /** What is really on the shelf: the difference is booked, and a matching count is recorded too. */
  count: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { countedQty, reason } = req.body
      const kind = kindOf(req)
      const id = req.params.id
      const moved = await db.transaction(async (tx) => {
        const [now] = kind === 'tool'
          ? await tx.select({ qty: tools.stockQty }).from(tools).where(eq(tools.id, id)).for('update').limit(1)
          : await tx.select({ qty: cuttingInserts.currentStock }).from(cuttingInserts).where(eq(cuttingInserts.id, id)).for('update').limit(1)
        return moveStock(tx, { kind, id, delta: countedQty - (now?.qty ?? 0), txnType: 'COUNT', reason, userId: req.user?.userId })
      })
      success(res, moved, `Counted ${countedQty} of ${moved.code}`)
    } catch (err) { next(err) }
  },

  settings: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { minQty, maxQty, location } = req.body
      const values = { minStockQty: minQty, maxStockQty: maxQty, storageLocation: location }
      if (kindOf(req) === 'tool') await db.update(tools).set(values).where(eq(tools.id, req.params.id))
      else await db.update(cuttingInserts).set(values).where(eq(cuttingInserts.id, req.params.id))
      success(res, null, 'Stock settings saved')
    } catch (err) { next(err) }
  },
}
