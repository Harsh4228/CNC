// Corner change, insert change and tool change from the operator's job screen, tied to the tool crib stock.
//   Corner change: the insert seat moves to its next corner. When every corner of the insert is used up, the insert
//                  is finished (WORN): a new one comes from stock (−1) and starts on its first corner.
//   Insert change: the insert is damaged / broken — it comes off at once (DAMAGED; the corners it used stay in its
//                  history), a new one comes from stock (−1) and starts on its first corner.
//   Tool change:   a tool (drill, end mill…) is replaced — one comes from stock (−1).
// Seats are per machine + tool + pocket + seat (a tool holds tools.insert_pockets inserts). A seat never seen before
// is taken as holding the step's insert on its first corner (it is already in the machine — no stock moves for it).
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import {
  cuttingInserts, jobCards, lotTasks, machineInsertSeats, machineToolEvents, machines, operations, operationTools, productionLots, tools,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { lockLine, moveStock } from '@/modules/toolroom/toolingStock'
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
  return {
    machine: ctx.machineCode,
    lines: lines.map(l => {
      const pocket = l.pocket ?? ''
      const count = l.insertId ? Math.max(1, l.insertPockets ?? 1) : 0
      return {
        toolId: l.toolId, toolCode: l.toolCode, toolName: l.toolName, toolStock: l.toolStock, toolWears: l.toolWears !== false, pocket,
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

/** One from stock; with none in the crib it is still fitted (noted) — the operator must not be stopped */
const takeFromStock = async (tx: Tx, kind: 'tool' | 'insert', id: string, reason: string, userId: string, employeeId: string | null, jobCardId: string | null = null) => {
  const line = await lockLine(tx, kind, id)
  const fromCrib = line.qty > 0 ? 1 : 0
  const r = await moveStock(tx, { kind, id, delta: -fromCrib, txnType: 'ISSUE', employeeId, userId, jobCardId, reason: fromCrib ? reason : `${reason} · none in the crib` })
  return { code: r.code, balance: r.balance, fromCrib }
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
      const s = await takeFromStock(tx, 'tool', tool.id, `Tool change · ${where}${why ? ` · ${why}` : ''}`, userId, employeeId, ctx.jobCardId)
      await tx.insert(machineToolEvents).values({
        type: 'TOOL', machineId: ctx.machineId!, taskId, toolId: tool.id, pocket, newFromStock: s.fromCrib, reason: why, employeeId, createdBy: userId,
      })
      return { type: 'TOOL', message: `${tool.code} changed`, stock: { code: s.code, left: s.balance, fromCrib: s.fromCrib } }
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
      const s = await takeFromStock(tx, 'insert', insertId, `${note} · ${where}`, userId, employeeId, ctx.jobCardId)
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
