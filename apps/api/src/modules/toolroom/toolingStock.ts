// Tool crib stock of tools and cutting inserts. Every change goes through moveStock: the row is locked, the balance can
// never go below zero, and the movement lands in tooling_ledger with who, why and the balance after it.
// Inserts come off the shelf only at the operator's insert change on the machine (a crib issue just records who holds
// them). Tools come off when issued from the crib or fitted at a tool change. Usage always counts: with nothing entered
// as received the balance goes below 0, and the screens show that as "0 in stock · N used, not entered" — never a minus.
import { eq, sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { cuttingInserts, toolingLedger, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'

export type ToolingKind = 'tool' | 'insert'
export type ToolingTxn = typeof toolingLedger.$inferInsert['txnType']
export type Tx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/** The balance after a movement; a take-out can never take more than is there. Below 0 (used before any stock was
 *  entered) a history line (0) or a receipt still goes through — only taking more out is refused. */
export const nextBalance = (current: number, delta: number, code: string, allowNegative = false) => {
  const next = current + delta
  if (delta < 0 && next < 0 && !allowNegative) throw new AppError(`Only ${Math.max(current, 0)} of ${code} in stock`, 422)
  return next
}

/** At or below the minimum (a minimum of 0 means nobody asked to be warned). */
export const isLow = (qty: number, min: number) => min > 0 && qty <= min

/** How many to order: up to the maximum when one is set, else nothing is suggested. Below 0 (used before any stock
 *  was entered) the shelf is empty, so the order is the full maximum. */
export const reorderQty = (qty: number, min: number, max: number | null) => {
  const shelf = Math.max(qty, 0)
  return isLow(qty, min) && max !== null && max > shelf ? max - shelf : null
}

/** Pieces gone to use, as a positive count: what issues took off the shelf less what came back (ledger qty is − for
 *  an issue, + for a return). Operator changes at the machine are ISSUE lines too. */
export const usedSql = (column: typeof toolingLedger.toolId | typeof toolingLedger.insertId, outerId: SQL) =>
  sql<number>`(select coalesce(-sum(${toolingLedger.qty}), 0)::int from ${toolingLedger} where ${column} = ${outerId} and ${toolingLedger.txnType} in ('ISSUE', 'RETURN'))`

export const lockLine = async (tx: Tx, kind: ToolingKind, id: string) => {
  if (kind === 'tool') {
    const [t] = await tx.select({ id: tools.id, code: tools.code, qty: tools.stockQty, isActive: tools.isActive, isConsumable: tools.isConsumable })
      .from(tools).where(eq(tools.id, id)).for('update').limit(1)
    if (!t) throw new AppError('Tool not found', 404)
    return t
  }
  const [i] = await tx.select({ id: cuttingInserts.id, code: cuttingInserts.code, qty: cuttingInserts.currentStock, isActive: cuttingInserts.isActive })
    .from(cuttingInserts).where(eq(cuttingInserts.id, id)).for('update').limit(1)
  if (!i) throw new AppError('Cutting insert not found', 404)
  return { ...i, isConsumable: true }
}

export interface Movement {
  kind: ToolingKind
  id: string
  delta: number
  txnType: ToolingTxn
  jobCardId?: string | null
  employeeId?: string | null
  /** The machine it was used / rejected on */
  machineId?: string | null
  toolIssueId?: string | null
  vendorId?: string | null
  challanNo?: string | null
  unitPrice?: string | null
  reason?: string | null
  userId?: string | null
  /** When it happened, if not now (a purchase or issue written up later) */
  at?: Date | null
  /** Usage at the machine always counts: with nothing entered as received the stock goes below 0 (used, not entered) */
  allowNegative?: boolean
}

/** Call inside a transaction: the row stays locked until it commits. */
export const moveStock = async (tx: Tx, m: Movement) => {
  const line = await lockLine(tx, m.kind, m.id)
  const balance = nextBalance(line.qty, m.delta, line.code, m.allowNegative)
  if (m.delta !== 0) {
    if (m.kind === 'tool') await tx.update(tools).set({ stockQty: balance }).where(eq(tools.id, m.id))
    else await tx.update(cuttingInserts).set({ currentStock: balance, updatedAt: new Date() }).where(eq(cuttingInserts.id, m.id))
  }
  await tx.insert(toolingLedger).values({
    toolId: m.kind === 'tool' ? m.id : null,
    insertId: m.kind === 'insert' ? m.id : null,
    txnType: m.txnType,
    qty: m.delta,
    balanceAfter: balance,
    jobCardId: m.jobCardId ?? null,
    employeeId: m.employeeId ?? null,
    machineId: m.machineId ?? null,
    toolIssueId: m.toolIssueId ?? null,
    vendorId: m.vendorId ?? null,
    challanNo: m.challanNo ?? null,
    unitPrice: m.unitPrice ?? null,
    reason: m.reason ?? null,
    createdBy: m.userId ?? null,
    ...(m.at ? { createdAt: m.at } : {}),
  })
  return { code: line.code, balance }
}
