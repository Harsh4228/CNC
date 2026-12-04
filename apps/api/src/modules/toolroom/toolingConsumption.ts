// Tool Room → Tooling consumption: every tool and insert used up, with when, who, which job / item, which machine and
// what it cost — the screen groups it by tool / insert, item, operator or machine for any period.
//   Inserts are counted when USED: taken from stock at the machine's insert change (net of good ones handed back on
//     old crib issues), and spares written off the shelf.
//   Tools (one code = one tool) are counted when REJECTED: at a tool change, returned worn / broken, or written off
//     the shelf. So each tool counts once, at its master price.
// Cost is the master price (tools: cost per unit, inserts: price per insert), shown to cost viewers only.
import type { Request, Response, NextFunction } from 'express'
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { db } from '@/config/database'
import { cuttingInserts, employees, items, jobCards, machines, toolIssues, toolingLedger, tools, workOrders } from '@/db/schema'
import { success } from '@/utils/response'
import { canSeeCosts } from '@/utils/visibility'
import { insertLabelSql } from '@/modules/master/master.types'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const optDay = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional())
export const consumptionQuery = z.object({
  from: optDay,
  to: optDay,
  kind: z.preprocess(v => (isBlank(v) ? undefined : v), z.enum(['tool', 'insert']).optional()),
}).strict()
type ConsumptionQuery = z.infer<typeof consumptionQuery>

const LIMIT = 10_000
const endOfDay = (d: Date) => { const e = new Date(d); e.setHours(23, 59, 59, 999); return e }

/** Which ledger lines are consumption (see the header) */
const consumed = sql`(
  (${toolingLedger.insertId} is not null and ${toolingLedger.txnType} in ('ISSUE', 'RETURN') and ${toolingLedger.qty} <> 0)
  or (${toolingLedger.insertId} is not null and ${toolingLedger.txnType} = 'SCRAP' and ${toolingLedger.qty} < 0)
  or (${toolingLedger.toolId} is not null and ${toolingLedger.txnType} = 'SCRAP')
)`

/** How many one line used up: − of the stock change; a rejected tool (no stock change) is that tool, or the qty returned bad */
const usedQty = sql<number>`(case
  when ${toolingLedger.qty} <> 0 then -${toolingLedger.qty}
  when ${toolIssues.id} is not null then greatest(${toolIssues.returnedQty}, 1)
  else 1 end)::int`

/** What the line was: used at the machine, rejected, written off the shelf */
const howSql = sql<'USED' | 'GOOD_BACK' | 'REJECTED' | 'WRITTEN_OFF'>`(case
  when ${toolingLedger.txnType} = 'RETURN' then 'GOOD_BACK'
  when ${toolingLedger.txnType} = 'ISSUE' then 'USED'
  when ${toolingLedger.qty} < 0 then 'WRITTEN_OFF'
  else 'REJECTED' end)`

export const toolingConsumptionController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as ConsumptionQuery
      const conds: SQL[] = [consumed]
      if (q.from) conds.push(gte(toolingLedger.createdAt, q.from))
      if (q.to) conds.push(lte(toolingLedger.createdAt, endOfDay(q.to)))
      if (q.kind === 'tool') conds.push(sql`${toolingLedger.toolId} is not null`)
      if (q.kind === 'insert') conds.push(sql`${toolingLedger.insertId} is not null`)
      // The machine saved on the line, else the job card's machine (lines saved before the machine was kept)
      const machine = alias(machines, 'used_machine')
      const rows = await db.select({
        id: toolingLedger.id, at: toolingLedger.createdAt, how: howSql, qty: usedQty, reason: toolingLedger.reason,
        toolId: toolingLedger.toolId, toolCode: tools.code, toolName: tools.name, toolSize: tools.size, toolPrice: tools.costPerUnit,
        insertId: toolingLedger.insertId, insertCode: cuttingInserts.code, insertName: insertLabelSql(), insertPrice: cuttingInserts.pricePerInsert,
        jcNo: jobCards.jcNo, woNo: workOrders.woNo, itemId: items.id, itemCode: items.code, itemName: items.name,
        operatorId: employees.id, operatorCode: employees.code, operatorName: employees.name,
        machineId: machine.id, machineCode: machine.code,
      }).from(toolingLedger)
        .leftJoin(tools, eq(toolingLedger.toolId, tools.id))
        .leftJoin(cuttingInserts, eq(toolingLedger.insertId, cuttingInserts.id))
        .leftJoin(toolIssues, and(eq(toolIssues.id, toolingLedger.toolIssueId), sql`${toolingLedger.toolId} is not null`))
        .leftJoin(jobCards, eq(toolingLedger.jobCardId, jobCards.id))
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(employees, eq(toolingLedger.employeeId, employees.id))
        .leftJoin(machine, eq(machine.id, sql`coalesce(${toolingLedger.machineId}, ${jobCards.machineId})`))
        .where(and(...conds))
        .orderBy(desc(toolingLedger.createdAt)).limit(LIMIT)

      const showCost = canSeeCosts(req.user?.role)
      success(res, rows.map(({ toolId, toolCode, toolName, toolSize, toolPrice, insertId, insertCode, insertName, insertPrice, ...r }) => {
        const price = toolId ? toolPrice : insertPrice
        const unit = price === null || price === undefined ? null : Number(price)
        return {
          ...r,
          kind: toolId ? 'tool' as const : 'insert' as const,
          itemOfStock: toolId ?? insertId,
          code: toolId ? toolCode : insertCode,
          name: toolId ? [toolName, toolSize].filter(Boolean).join(' · ') : insertName,
          ...(showCost ? { unitPrice: unit, amount: unit === null ? null : Math.round(unit * r.qty * 100) / 100 } : {}),
        }
      }))
    } catch (err) { next(err) }
  },
}
