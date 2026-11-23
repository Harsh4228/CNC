// Customer delivery schedules (Sales → order → Delivery schedule, and Sales → Delivery schedule report).
// Each order line can carry dated quantities; dispatched pieces cover the earliest dates first (../deliverySchedule.ts).
import { Request, Response, NextFunction } from 'express'
import { and, asc, eq, inArray, lte, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { soDeliverySchedules, soItems, salesOrders, customers, items, finishedGoods } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { dateInZone } from '@/modules/reports/shiftTime'
import { coverSchedule, scheduleProblem, type ScheduleState } from '../deliverySchedule'
import type { SaveSchedule, ScheduleReportQuery } from '../sales.validation'

const num = (v: unknown) => Number(v ?? 0) || 0
const today = () => dateInZone(Date.now(), plantTimeZone())

/** Schedule lines of the given order lines, grouped per line */
const linesOf = async (soItemIds: string[]) => {
  if (!soItemIds.length) return new Map<string, { id: string; dueDate: string; qty: number; notes: string | null }[]>()
  const rows = await db.select({ id: soDeliverySchedules.id, soItemId: soDeliverySchedules.soItemId, dueDate: soDeliverySchedules.dueDate, qty: soDeliverySchedules.qty, notes: soDeliverySchedules.notes })
    .from(soDeliverySchedules).where(inArray(soDeliverySchedules.soItemId, soItemIds)).orderBy(asc(soDeliverySchedules.dueDate))
  const out = new Map<string, { id: string; dueDate: string; qty: number; notes: string | null }[]>()
  for (const r of rows) out.set(r.soItemId, [...(out.get(r.soItemId) ?? []), { id: r.id, dueDate: r.dueDate, qty: num(r.qty), notes: r.notes }])
  return out
}

export const deliveryScheduleController = {
  /** GET /orders/:id/schedules — every line of the order with its schedule and coverage */
  ofOrder: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [so] = await db.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, req.params.id)).limit(1)
      if (!so) throw new AppError('Sales order not found', 404)
      const lines = await db.select({ id: soItems.id, qty: soItems.qty, qtyDispatched: soItems.qtyDispatched, itemCode: items.code, itemName: items.name, unit: items.unit })
        .from(soItems).innerJoin(items, eq(soItems.itemId, items.id)).where(eq(soItems.soId, so.id))
      const sched = await linesOf(lines.map(l => l.id))
      const t = today()
      success(res, lines.map(l => {
        const s = sched.get(l.id) ?? []
        const scheduled = s.reduce((a, x) => a + x.qty, 0)
        return {
          ...l, qty: num(l.qty), qtyDispatched: num(l.qtyDispatched), scheduledQty: Math.round(scheduled * 1000) / 1000,
          schedule: coverSchedule(s, num(l.qtyDispatched), t).map(c => ({ ...c, notes: s.find(x => x.id === c.id)?.notes ?? null })),
        }
      }))
    } catch (err) { next(err) }
  },

  /** PUT /orders/:id/items/:itemId/schedule — replaces the schedule of one order line */
  save: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { lines } = req.body as SaveSchedule
      const result = await db.transaction(async (tx) => {
        const [line] = await tx.select({ id: soItems.id, soId: soItems.soId, qty: soItems.qty, status: salesOrders.status, soNo: salesOrders.soNo })
          .from(soItems).innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
          .where(and(eq(soItems.id, req.params.itemId), eq(soItems.soId, req.params.id))).for('update').limit(1)
        if (!line) throw new AppError('Order line not found', 404)
        if (['CANCELLED', 'CLOSED'].includes(line.status)) throw new AppError(`Order ${line.soNo} is ${line.status.toLowerCase()}: its schedule cannot change`, 409)
        const problem = scheduleProblem(lines, num(line.qty))
        if (problem) throw new AppError(problem, 400)
        const before = await tx.select({ dueDate: soDeliverySchedules.dueDate, qty: soDeliverySchedules.qty }).from(soDeliverySchedules).where(eq(soDeliverySchedules.soItemId, line.id))
        await tx.delete(soDeliverySchedules).where(eq(soDeliverySchedules.soItemId, line.id))
        if (lines.length) {
          await tx.insert(soDeliverySchedules).values(lines.map(l => ({ soItemId: line.id, dueDate: l.dueDate, qty: String(l.qty), notes: l.notes ?? null })))
        }
        // The line's own delivery date follows the first scheduled date, so older screens show it too
        await tx.update(soItems).set({ deliveryDate: lines.length ? new Date(`${[...lines].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0].dueDate}T00:00:00Z`) : null })
          .where(eq(soItems.id, line.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'DELIVERY_SCHEDULE_SAVED', entityType: 'so_item', entityId: line.id,
          oldValues: { lines: before }, newValues: { soNo: line.soNo, lines }, ipAddress: req.ip ?? null,
        })
        return { soNo: line.soNo, count: lines.length }
      })
      success(res, result, 'Delivery schedule saved')
    } catch (err) { next(err) }
  },

  /** GET /delivery-schedule?to&state — every open order's schedule lines up to a date, with coverage and stock */
  report: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as ScheduleReportQuery
      const t = today()
      const until = q.to ?? t
      // Order lines that have a schedule date up to `until` on open orders; all their lines are needed for coverage
      const candidates = await db.selectDistinct({ id: soDeliverySchedules.soItemId }).from(soDeliverySchedules)
        .innerJoin(soItems, eq(soDeliverySchedules.soItemId, soItems.id))
        .innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
        .where(and(lte(soDeliverySchedules.dueDate, until), notInArray(salesOrders.status, ['CANCELLED', 'CLOSED'])))
        .limit(5000)
      const ids = candidates.map(c => c.id)
      if (!ids.length) { success(res, { until, rows: [] }); return }
      const lines = await db.select({
        id: soItems.id, itemId: soItems.itemId, qtyDispatched: soItems.qtyDispatched, soId: salesOrders.id, soNo: salesOrders.soNo,
        customerName: customers.name, itemCode: items.code, itemName: items.name, unit: items.unit,
      }).from(soItems).innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
        .innerJoin(customers, eq(salesOrders.customerId, customers.id))
        .innerJoin(items, eq(soItems.itemId, items.id))
        .where(inArray(soItems.id, ids))
      const sched = await linesOf(ids)
      // Finished goods ready to send, per item
      const itemIds = [...new Set(lines.map(l => l.itemId))]
      const stock = await db.select({ itemId: finishedGoods.itemId, qty: sql<string>`sum(${finishedGoods.qty})` }).from(finishedGoods)
        .where(and(inArray(finishedGoods.itemId, itemIds), eq(finishedGoods.status, 'AVAILABLE'))).groupBy(finishedGoods.itemId)
      const stockOf = new Map(stock.map(s => [s.itemId, num(s.qty)]))
      const rows = lines.flatMap(l => coverSchedule(sched.get(l.id) ?? [], num(l.qtyDispatched), t)
        .filter(c => c.dueDate <= until && c.state !== 'DONE')
        .map(c => ({
          id: c.id, dueDate: c.dueDate, qty: c.qty, covered: c.covered, short: c.short, state: c.state as ScheduleState,
          soId: l.soId, soNo: l.soNo, customerName: l.customerName, itemCode: l.itemCode, itemName: l.itemName, unit: l.unit,
          inStock: stockOf.get(l.itemId) ?? 0,
        })))
        .filter(r => !q.state || r.state === q.state)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      success(res, { until, rows })
    } catch (err) { next(err) }
  },
}
