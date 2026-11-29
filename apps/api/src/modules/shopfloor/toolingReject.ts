// Broken / worn-out tools and cutting inserts recorded from the operator's job screen. Each line comes off the tool
// crib stock through moveStock (SCRAP), so the tooling ledger shows who rejected what, on which lot and step, and why.
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { cuttingInserts, jobCards, lotTasks, operations, operationTools, productionLots, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { lockLine, moveStock, type ToolingKind } from '@/modules/toolroom/toolingStock'
import { resolveEmployeeId } from './shopfloorOps'

export const TOOLING_REJECT_REASONS = ['Broken', 'Worn out', 'Chipped', 'Wrong grade', 'Other'] as const

export interface ToolingOption { kind: ToolingKind; id: string; code: string; name: string; stock: number; onStep: boolean }

interface TaskContext { lotNo: string; sequence: number; operationName: string; routingOperationId: string | null }

const taskContext = async (taskId: string): Promise<TaskContext> => {
  const [t] = await db.select({
    lotNo: productionLots.lotNo, sequence: lotTasks.sequence, operationName: operations.name,
    routingOperationId: jobCards.routingOperationId,
  }).from(lotTasks)
    .innerJoin(productionLots, eq(lotTasks.lotId, productionLots.id))
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .innerJoin(operations, eq(jobCards.operationId, operations.id))
    .where(eq(lotTasks.id, taskId)).limit(1)
  if (!t) throw new AppError('Task not found', 404)
  return t
}

/** "Rejected on Lot L-0012 · Op 20 Turning · Broken · note" — the ledger's reason (column is text). */
export const rejectReasonText = (ctx: Pick<TaskContext, 'lotNo' | 'sequence' | 'operationName'>, reason: string, note?: string | null) =>
  [`Rejected on Lot ${ctx.lotNo}`, `Op ${ctx.sequence} ${ctx.operationName}`, reason, note?.trim() || null].filter(Boolean).join(' · ')

/** Same tool / insert twice in one save is one movement; sorted so concurrent saves lock rows in the same order. */
export const mergeLines = (lines: { kind: ToolingKind; id: string; qty: number }[]) => {
  const byKey = new Map<string, { kind: ToolingKind; id: string; qty: number }>()
  for (const l of lines) {
    const key = `${l.kind}:${l.id}`
    const prev = byKey.get(key)
    byKey.set(key, { ...l, qty: (prev?.qty ?? 0) + l.qty })
  }
  return [...byKey.values()].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`))
}

/**
 * The tools and inserts to offer: those on this task's routing step first, then (with a search) any other active
 * tool or insert by code or name.
 */
export const taskTooling = async (taskId: string, search?: string): Promise<{ step: ToolingOption[]; results: ToolingOption[] }> => {
  const ctx = await taskContext(taskId)
  const step: ToolingOption[] = []
  if (ctx.routingOperationId) {
    const rows = await db.select({
      toolId: tools.id, toolCode: tools.code, toolName: tools.name, toolStock: tools.stockQty, toolActive: tools.isActive,
      insertId: cuttingInserts.id, insertCode: cuttingInserts.code, insertName: cuttingInserts.name,
      insertStock: cuttingInserts.currentStock, insertActive: cuttingInserts.isActive,
    }).from(operationTools)
      .innerJoin(tools, eq(operationTools.toolId, tools.id))
      .leftJoin(cuttingInserts, eq(operationTools.insertId, cuttingInserts.id))
      .where(eq(operationTools.routingOperationId, ctx.routingOperationId))
      .orderBy(asc(operationTools.toolPosition), asc(tools.code))
    const seen = new Set<string>()
    const add = (o: ToolingOption) => { const k = `${o.kind}:${o.id}`; if (!seen.has(k)) { seen.add(k); step.push(o) } }
    for (const r of rows) {
      // The insert first: it is what wears out most
      if (r.insertId && r.insertCode && r.insertActive) {
        add({ kind: 'insert', id: r.insertId, code: r.insertCode, name: r.insertName ?? '', stock: r.insertStock ?? 0, onStep: true })
      }
      if (r.toolActive) add({ kind: 'tool', id: r.toolId, code: r.toolCode, name: r.toolName, stock: r.toolStock, onStep: true })
    }
  }
  const q = search?.trim()
  if (!q) {
    // No insert linked to the step: offer the shop's inserts anyway (in stock first) — inserts wear out most
    if (!step.some(o => o.kind === 'insert')) {
      const ins = await db.select({ id: cuttingInserts.id, code: cuttingInserts.code, name: cuttingInserts.name, stock: cuttingInserts.currentStock })
        .from(cuttingInserts).where(eq(cuttingInserts.isActive, true))
        .orderBy(desc(sql`${cuttingInserts.currentStock} > 0`), asc(cuttingInserts.code)).limit(12)
      return { step, results: ins.map(r => ({ kind: 'insert' as const, ...r, onStep: false })) }
    }
    return { step, results: [] }
  }
  const like = `%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`
  const [toolRows, insertRows] = await Promise.all([
    db.select({ id: tools.id, code: tools.code, name: tools.name, stock: tools.stockQty }).from(tools)
      .where(and(eq(tools.isActive, true), or(ilike(tools.code, like), ilike(tools.name, like)))).orderBy(asc(tools.code)).limit(20),
    db.select({ id: cuttingInserts.id, code: cuttingInserts.code, name: cuttingInserts.name, stock: cuttingInserts.currentStock }).from(cuttingInserts)
      .where(and(eq(cuttingInserts.isActive, true), or(ilike(cuttingInserts.code, like), ilike(cuttingInserts.name, like)))).orderBy(asc(cuttingInserts.code)).limit(20),
  ])
  const results: ToolingOption[] = [
    ...insertRows.map(r => ({ kind: 'insert' as const, ...r, onStep: false })),
    ...toolRows.map(r => ({ kind: 'tool' as const, ...r, onStep: false })),
  ].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).slice(0, 25)
  return { step, results }
}

export interface ToolingRejectInput {
  lines: { kind: ToolingKind; id: string; qty: number }[]
  reason: string
  note?: string | null
}

/** Takes the rejected quantities off stock in one transaction: all lines or none. */
export const rejectTooling = async (taskId: string, input: ToolingRejectInput, userId: string) => {
  const ctx = await taskContext(taskId)
  const employeeId = await resolveEmployeeId(userId)
  const reason = rejectReasonText(ctx, input.reason, input.note)
  return db.transaction(async tx => {
    const out: { kind: ToolingKind; id: string; code: string; qty: number; balance: number }[] = []
    for (const l of mergeLines(input.lines)) {
      // A tool in the machine was already issued: the crib gives only what it still has; the rest is noted
      const line = await lockLine(tx, l.kind, l.id)
      const fromCrib = Math.min(l.qty, Math.max(0, line.qty))
      const why = fromCrib < l.qty ? `${reason} · ${l.qty} rejected, ${l.qty - fromCrib} already issued (not in crib)` : reason
      const r = await moveStock(tx, { kind: l.kind, id: l.id, delta: -fromCrib, txnType: 'SCRAP', employeeId, reason: why, userId })
      out.push({ kind: l.kind, id: l.id, code: r.code, qty: l.qty, balance: r.balance })
    }
    return out
  })
}
