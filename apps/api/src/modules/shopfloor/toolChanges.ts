// Corner change, insert change and tool change from the operator's job screen, tied to the tool crib stock.
//   Corner change: the insert seat moves to its next corner. When every corner of the insert is used up, the insert
//                  is finished (WORN): a new one comes from stock (−1) and starts on its first corner.
//   Insert change: the insert is damaged / broken — it comes off at once (DAMAGED; the corners it used stay in its
//                  history), a new one comes from stock (−1) and starts on its first corner.
//   Tool change:   one code = one tool: the code on the machine is rejected, the new code fitted comes off the shelf
//                  (−1; not again when the crib already issued it).
// Seats are per machine + tool + pocket + seat (a tool holds tools.insert_pockets inserts). A seat never seen before
// is taken as holding the step's insert on its first corner (it is already in the machine — no stock moves for it).
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import {
  cuttingInserts, jobCards, lotTasks, machineInsertSeats, machineToolEvents, machines, operations, operationTools, productionLots, toolIssues, toolingLedger, tools,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { lockLine, moveStock, usedSql } from '@/modules/toolroom/toolingStock'
import { resolveEmployeeId } from './shopfloorOps'
import { insertLabelSql } from '@/modules/master/master.types'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export const TOOL_CHANGE_REASONS = ['Worn', 'Broken', 'Chipped', 'Bad finish', 'Size out', 'Other'] as const

export const toolEventBody = z.object({
  type: z.enum(['CORNER', 'INSERT', 'TOOL']),
  toolId: z.string().uuid(),
  pocket: z.string().trim().max(20).optional().nullable(),
  seatNo: z.coerce.number().int().min(1).max(99).optional(),
  /** INSERT: the insert fitted now (default: the one on the seat / the step's) */
  insertId: z.string().uuid().optional().nullable(),
  /** TOOL: the tool code fitted now (one code = one tool); blank = none to hand yet */
  newToolId: z.string().uuid().optional().nullable(),
  reason: z.string().trim().max(100).optional().nullable(),
}).strict()
export type ToolEventInput = z.infer<typeof toolEventBody>

interface Ctx { taskId: string; jobCardId: string; machineId: string | null; machineCode: string | null; lotNo: string; sequence: number; operationName: string; routingOperationId: string | null }

const taskCtx = async (taskId: string): Promise<Ctx> => {
  const [t] = await db.select({
    taskId: lotTasks.id, jobCardId: lotTasks.jobCardId, machineId: lotTasks.machineId, machineCode: machines.code, lotNo: productionLots.lotNo, sequence: lotTasks.sequence,
    operationName: operations.name, routingOperationId: jobCards.routingOperationId,
  }).from(lotTasks)
    .innerJoin(productionLots, eq(lotTasks.lotId, productionLots.id))
    .innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id))
    .innerJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(machines, eq(machines.id, lotTasks.machineId))
    .where(eq(lotTasks.id, taskId)).limit(1)
  if (!t) throw new AppError('Task not found', 404)
  return t
}

/** The step's tools with their inserts, and what is fitted on each seat of this machine now */
export const taskToolSeats = async (taskId: string) => {
  const ctx = await taskCtx(taskId)
  if (!ctx.routingOperationId) return { machine: ctx.machineCode, lines: [] }
  const lines = await db.select({
    toolId: tools.id, toolCode: tools.code, toolName: tools.name, toolStock: tools.stockQty, toolWears: tools.isConsumable,
    insertPockets: tools.insertPockets, pocket: operationTools.toolPosition,
    insertId: cuttingInserts.id, insertCode: insertLabelSql(), insertName: insertLabelSql(),
    insertCorners: cuttingInserts.cuttingEdges, insertStock: cuttingInserts.currentStock,
  }).from(operationTools)
    .innerJoin(tools, eq(tools.id, operationTools.toolId))
    .leftJoin(cuttingInserts, eq(cuttingInserts.id, operationTools.insertId))
    .where(eq(operationTools.routingOperationId, ctx.routingOperationId))
    .orderBy(asc(operationTools.toolPosition), asc(tools.code))
  const seats = ctx.machineId && lines.length
    ? await db.select({
      id: machineInsertSeats.id, toolId: machineInsertSeats.toolId, pocket: machineInsertSeats.pocket, seatNo: machineInsertSeats.seatNo,
      insertId: machineInsertSeats.insertId, insertCode: insertLabelSql(), cornersTotal: machineInsertSeats.cornersTotal,
      cornersUsed: machineInsertSeats.cornersUsed, fittedAt: machineInsertSeats.fittedAt,
    }).from(machineInsertSeats).innerJoin(cuttingInserts, eq(cuttingInserts.id, machineInsertSeats.insertId))
      .where(and(eq(machineInsertSeats.machineId, ctx.machineId), isNull(machineInsertSeats.removedAt), inArray(machineInsertSeats.toolId, lines.map(l => l.toolId))))
    : []
  // One code = one tool: which code is on each pocket now, and the tools in the store to change to
  const fittedIds = ctx.machineId
    ? await Promise.all(lines.map(l => fittedTool(db, ctx.machineId!, l.toolId, l.pocket ?? '')))
    : lines.map(l => l.toolId)
  const fittedRows = fittedIds.length
    ? await db.select({ id: tools.id, code: tools.code, name: tools.name, size: tools.size }).from(tools).where(inArray(tools.id, [...new Set(fittedIds)]))
    : []
  const storeTools = await db.select({ id: tools.id, code: tools.code, name: tools.name, size: tools.size, toolType: tools.toolType })
    .from(tools).where(and(eq(tools.isActive, true), isNull(tools.rejectedAt), isNull(tools.onMachineId))).orderBy(asc(tools.code)).limit(500)
  return {
    machine: ctx.machineCode,
    storeTools,
    lines: lines.map((l, li) => {
      const pocket = l.pocket ?? ''
      const fitted = fittedRows.find(f => f.id === fittedIds[li]) ?? null
      const count = l.insertId ? Math.max(1, l.insertPockets ?? 1) : 0
      return {
        toolId: l.toolId, toolCode: l.toolCode, toolName: l.toolName, toolStock: l.toolStock, toolWears: l.toolWears !== false, pocket, fitted,
        insert: l.insertId ? { id: l.insertId, code: l.insertCode, name: l.insertName, corners: l.insertCorners, stock: l.insertStock } : null,
        seats: Array.from({ length: count }, (_, i) => {
          const s = seats.find(x => x.toolId === l.toolId && x.pocket === pocket && x.seatNo === i + 1)
          return s
            ? { seatNo: i + 1, insertId: s.insertId, insertCode: s.insertCode, cornersTotal: s.cornersTotal, cornersUsed: s.cornersUsed, fittedAt: s.fittedAt, known: true }
            // Not recorded yet: taken as the step's insert on its first corner
            : { seatNo: i + 1, insertId: l.insertId, insertCode: l.insertCode, cornersTotal: l.insertCorners ?? 1, cornersUsed: 1, fittedAt: null, known: false }
        }),
      }
    }),
  }
}

/** One out of stock — always counted: the shop may not enter what it receives, so the stock can go below 0
 *  (used, not entered yet); the operator is never stopped */
const takeFromStock = async (tx: Tx, kind: 'tool' | 'insert', id: string, reason: string, userId: string, employeeId: string | null, jobCardId: string | null = null, machineId: string | null = null) => {
  const line = await lockLine(tx, kind, id)
  const r = await moveStock(tx, {
    kind, id, delta: -1, txnType: 'ISSUE', employeeId, userId, jobCardId, machineId, allowNegative: true,
    reason: line.qty > 0 ? reason : `${reason} · not in the entered stock`,
  })
  return { code: r.code, balance: r.balance, fromCrib: 1 }
}

/** The tool code on a machine's pocket now: the last tool change's new tool, else the step's own tool */
export const fittedTool = async (tx: Tx | typeof db, machineId: string, stepToolId: string, pocket: string) => {
  const [last] = await tx.select({ id: machineToolEvents.newToolId }).from(machineToolEvents)
    .where(and(eq(machineToolEvents.machineId, machineId), eq(machineToolEvents.toolId, stepToolId), eq(machineToolEvents.pocket, pocket),
      eq(machineToolEvents.type, 'TOOL'), isNotNull(machineToolEvents.newToolId)))
    .orderBy(desc(machineToolEvents.createdAt)).limit(1)
  return last?.id ?? stepToolId
}

export const recordToolEvent = async (taskId: string, input: ToolEventInput, userId: string) => {
  const ctx = await taskCtx(taskId)
  if (!ctx.machineId) throw new AppError('This job is not on a machine yet', 409)
  const employeeId = await resolveEmployeeId(userId)
  const pocket = input.pocket ?? ''
  const where = `${ctx.machineCode} · ${pocket ? `${pocket} · ` : ''}Lot ${ctx.lotNo} · Op ${ctx.sequence} ${ctx.operationName}`
  const why = input.reason?.trim() || null

  return db.transaction(async tx => {
    const [tool] = await tx.select({ id: tools.id, code: tools.code }).from(tools).where(eq(tools.id, input.toolId)).limit(1)
    if (!tool) throw new AppError('Tool not found', 404)

    if (input.type === 'TOOL') {
      // One code = one tool: the one on the machine now is rejected (gone for good), the new code goes on
      const oldId = await fittedTool(tx, ctx.machineId!, tool.id, pocket)
      const [old] = await tx.select({ id: tools.id, code: tools.code }).from(tools).where(eq(tools.id, oldId)).limit(1)
      const now = new Date()
      await tx.update(tools).set({ rejectedAt: now, rejectedReason: why ?? 'Tool change', rejectedBy: employeeId, onMachineId: null, isActive: false })
        .where(and(eq(tools.id, oldId), isNull(tools.rejectedAt)))
      // Out on a crib issue: it will not come back — the issue closes as rejected (no stock: it left when issued)
      await tx.update(toolIssues).set({ returnedAt: now, returnedQty: 0, conditionOnReturn: 'REJECTED' })
        .where(and(eq(toolIssues.toolId, oldId), isNull(toolIssues.returnedAt)))
      await moveStock(tx, { kind: 'tool', id: oldId, delta: 0, txnType: 'SCRAP', employeeId, userId, jobCardId: ctx.jobCardId, machineId: ctx.machineId, reason: `Rejected at tool change · ${where}${why ? ` · ${why}` : ''}` })
      let fitted: { id: string; code: string } | null = null
      if (input.newToolId && input.newToolId !== oldId) {
        const [nt] = await tx.select({ id: tools.id, code: tools.code, rejectedAt: tools.rejectedAt }).from(tools).where(eq(tools.id, input.newToolId)).for('update').limit(1)
        if (!nt) throw new AppError('New tool not found', 404)
        if (nt.rejectedAt) throw new AppError(`${nt.code} is rejected — pick another tool`, 409)
        await tx.update(tools).set({ onMachineId: ctx.machineId }).where(eq(tools.id, nt.id))
        // Off the shelf now — unless the crib already issued it and it never came back (counted once)
        const [taken] = await tx.select({ used: usedSql(toolingLedger.toolId, sql`${nt.id}::uuid`) }).from(tools).where(eq(tools.id, nt.id)).limit(1)
        if ((taken?.used ?? 0) > 0) await moveStock(tx, { kind: 'tool', id: nt.id, delta: 0, txnType: 'ISSUE', employeeId, userId, jobCardId: ctx.jobCardId, machineId: ctx.machineId, reason: `Fitted at tool change (issued from the crib) · ${where}` })
        else await takeFromStock(tx, 'tool', nt.id, `Fitted at tool change · ${where}`, userId, employeeId, ctx.jobCardId, ctx.machineId)
        fitted = { id: nt.id, code: nt.code }
      }
      await tx.insert(machineToolEvents).values({
        type: 'TOOL', machineId: ctx.machineId!, taskId, toolId: tool.id, newToolId: fitted?.id ?? null, pocket, newFromStock: fitted ? 1 : 0, reason: why, employeeId, createdBy: userId,
      })
      return {
        type: 'TOOL',
        message: fitted ? `${old?.code ?? tool.code} rejected — ${fitted.code} fitted` : `${old?.code ?? tool.code} rejected — no new tool picked`,
        rejected: old?.code ?? null, fitted: fitted?.code ?? null,
      }
    }

    // Inserts: the seat as it is now (locked), else the step's insert on its first corner
    const seatNo = input.seatNo ?? 1
    const [current] = await tx.select().from(machineInsertSeats)
      .where(and(eq(machineInsertSeats.machineId, ctx.machineId!), eq(machineInsertSeats.toolId, tool.id), eq(machineInsertSeats.pocket, pocket),
        eq(machineInsertSeats.seatNo, seatNo), isNull(machineInsertSeats.removedAt)))
      .for('update').limit(1)
    let seat = current
    if (!seat) {
      const insertId = input.insertId ?? (ctx.routingOperationId
        ? (await tx.select({ id: operationTools.insertId }).from(operationTools)
          .where(and(eq(operationTools.routingOperationId, ctx.routingOperationId), eq(operationTools.toolId, tool.id))).limit(1))[0]?.id
        : null)
      if (!insertId) throw new AppError(`No insert on ${tool.code} in this step — pick the insert`, 422)
      const [ins] = await tx.select({ corners: cuttingInserts.cuttingEdges }).from(cuttingInserts).where(eq(cuttingInserts.id, insertId)).limit(1)
      if (!ins) throw new AppError('Insert not found', 404)
      ;[seat] = await tx.insert(machineInsertSeats).values({
        machineId: ctx.machineId!, toolId: tool.id, pocket, seatNo, insertId, cornersTotal: Math.max(1, ins.corners), cornersUsed: 1, fittedBy: employeeId,
      }).returning()
    }

    // A new insert on the seat: the old one comes off (WORN / DAMAGED), one from stock goes on, first corner
    const fitNew = async (removedReason: 'WORN' | 'DAMAGED', insertId: string, note: string) => {
      const now = new Date()
      await tx.update(machineInsertSeats).set({ removedAt: now, removedReason }).where(eq(machineInsertSeats.id, seat!.id))
      const [ins] = await tx.select({ corners: cuttingInserts.cuttingEdges, code: cuttingInserts.code }).from(cuttingInserts).where(eq(cuttingInserts.id, insertId)).limit(1)
      if (!ins) throw new AppError('Insert not found', 404)
      const s = await takeFromStock(tx, 'insert', insertId, `${note} · ${where}`, userId, employeeId, ctx.jobCardId, ctx.machineId)
      const [fresh] = await tx.insert(machineInsertSeats).values({
        machineId: ctx.machineId!, toolId: tool.id, pocket, seatNo, insertId, cornersTotal: Math.max(1, ins.corners), cornersUsed: 1, fittedBy: employeeId, fittedAt: now,
      }).returning()
      return { fresh, stock: { code: s.code, left: s.balance, fromCrib: s.fromCrib } }
    }

    if (input.type === 'CORNER') {
      if (seat.cornersUsed < seat.cornersTotal) {
        const used = seat.cornersUsed + 1
        await tx.update(machineInsertSeats).set({ cornersUsed: used }).where(eq(machineInsertSeats.id, seat.id))
        await tx.insert(machineToolEvents).values({
          type: 'CORNER', machineId: ctx.machineId!, taskId, toolId: tool.id, pocket, seatNo, insertId: seat.insertId, seatId: seat.id,
          cornersUsedAfter: used, reason: why, employeeId, createdBy: userId,
        })
        return { type: 'CORNER', message: `Corner ${used} of ${seat.cornersTotal}`, cornersUsed: used, cornersTotal: seat.cornersTotal, newInsert: false }
      }
      // Every corner used: the insert is finished — a new one from stock
      const { fresh, stock } = await fitNew('WORN', seat.insertId, `All ${seat.cornersTotal} corners used — new insert`)
      await tx.insert(machineToolEvents).values({
        type: 'CORNER', machineId: ctx.machineId!, taskId, toolId: tool.id, pocket, seatNo, insertId: fresh.insertId, seatId: fresh.id,
        cornersUsedAfter: 1, newFromStock: stock.fromCrib, reason: why ?? 'All corners used', employeeId, createdBy: userId,
      })
      return { type: 'CORNER', message: `All ${seat.cornersTotal} corners used — new insert fitted (corner 1)`, cornersUsed: 1, cornersTotal: fresh.cornersTotal, newInsert: true, stock }
    }

    // INSERT: changed now (damaged / broken), whatever corners it had left
    const { fresh, stock } = await fitNew('DAMAGED', input.insertId ?? seat.insertId,
      `Insert changed${why ? ` (${why})` : ''} after ${seat.cornersUsed} of ${seat.cornersTotal} corners`)
    await tx.insert(machineToolEvents).values({
      type: 'INSERT', machineId: ctx.machineId!, taskId, toolId: tool.id, pocket, seatNo, insertId: fresh.insertId, seatId: fresh.id,
      cornersUsedAfter: 1, newFromStock: stock.fromCrib, reason: why, employeeId, createdBy: userId,
    })
    return { type: 'INSERT', message: `Insert changed — the old one had used ${seat.cornersUsed} of ${seat.cornersTotal} corners`, cornersUsed: 1, cornersTotal: fresh.cornersTotal, newInsert: true, stock }
  })
}
