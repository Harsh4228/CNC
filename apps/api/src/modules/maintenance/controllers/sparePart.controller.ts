import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, ilike, or, sql, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { maintenanceTickets, spareParts, sparePartTransactions } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, RedactRules } from '@/utils/visibility'
import type { CreateSparePartBody, UpdateSparePartBody, ListSparePartsQuery } from '../maintenance.validation'
import { sparePartColumns } from '../maintenance.types'
import { round, sendPage } from '../maintenance.helpers'

// ── Visibility rules (cost fields → costing.view only) ─────────────────────────
const SPARE_PART_RULES: RedactRules = { cost: ['unitCost', 'stockValue'] }
const SPARE_SUMMARY_RULES: RedactRules = { cost: ['totalValue'] }
const TXN_RULES: RedactRules = { cost: ['unitCost'] }

type SparePartRow = { quantity: string; minQuantity: string | null; unitCost: string | null }

/** Numeric strings → numbers plus the computed stock flags / value the page displays. */
const withStock = <T extends SparePartRow>(p: T) => {
  const quantity = Number(p.quantity ?? 0)
  const minQuantity = p.minQuantity === null ? null : Number(p.minQuantity)
  return {
    ...p,
    quantity,
    minQuantity,
    unitCost: p.unitCost === null ? null : Number(p.unitCost),
    isLowStock: minQuantity !== null && quantity <= minQuantity,
    stockValue: round(quantity * Number(p.unitCost ?? 0)),
  }
}

const lowStockSql = sql`${spareParts.minQuantity} IS NOT NULL AND ${spareParts.quantity} <= ${spareParts.minQuantity}`

const findSparePart = async (id: string) => {
  const [part] = await db
    .select({ id: spareParts.id, quantity: spareParts.quantity, unitCost: spareParts.unitCost, isActive: spareParts.isActive })
    .from(spareParts)
    .where(eq(spareParts.id, id))
    .limit(1)
  if (!part || !part.isActive) throw new AppError('Spare part not found', 404)
  return part
}

/** Atomically moves stock; a decrement never takes quantity below zero. */
const moveStock = async (id: string, delta: number) => {
  const [updated] = await db
    .update(spareParts)
    .set({ quantity: sql`${spareParts.quantity} + ${delta}` })
    .where(delta < 0
      ? and(eq(spareParts.id, id), sql`${spareParts.quantity} >= ${-delta}`)
      : eq(spareParts.id, id))
    .returning(sparePartColumns)
  if (!updated) throw new AppError('Insufficient spare part quantity', 400)
  return updated
}

export const sparePartController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(spareParts, ['id', 'code', 'partNo', 'name', 'machineId', 'unit', 'quantity', 'minQuantity', 'storageLocation', 'supplier']), spareParts.id)
      const role = req.user?.role
      const params = req.query as unknown as ListSparePartsQuery
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const offset = (page - 1) * pageSize

      const scope: SQL[] = [eq(spareParts.isActive, true)]
      if (params.machineId) scope.push(eq(spareParts.machineId, params.machineId))
      if (params.search) {
        const s = `%${params.search}%`
        scope.push(or(ilike(spareParts.name, s), ilike(spareParts.code, s), ilike(spareParts.partNo, s))!)
      }
      const conditions = params.lowStock ? [...scope, lowStockSql] : scope

      const [parts, [agg]] = await Promise.all([
        db
          .select(sparePartColumns)
          .from(spareParts)
          .where(tq.whereWith(and(...conditions)))
          .orderBy(...tq.orderBy(spareParts.name))
          .limit(pageSize)
          .offset(offset),
        db
          .select({
            total: count(),
            lowStock: sql<number>`COUNT(*) FILTER (WHERE ${lowStockSql})::int`,
            totalValue: sql<string>`COALESCE(SUM(${spareParts.quantity} * COALESCE(${spareParts.unitCost}, 0)), 0)`,
          })
          .from(spareParts)
          .where(tq.whereWith(and(...conditions))),
      ])

      const r = {
        items: parts.map(withStock),
        total: Number(agg.total),
        page,
        pageSize,
        summary: {
          totalParts: Number(agg.total),
          lowStock: Number(agg.lowStock),
          totalValue: round(Number(agg.totalValue)),
        },
      }
      sendPage(res, {
        ...redact(role, r, SPARE_PART_RULES),
        summary: redact(role, r.summary, SPARE_SUMMARY_RULES),
      })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [part] = await db.select(sparePartColumns).from(spareParts).where(eq(spareParts.id, req.params.id)).limit(1)
      if (!part) throw new AppError('Spare part not found', 404)
      success(res, redact(req.user?.role, withStock(part), SPARE_PART_RULES))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateSparePartBody
      const [part] = await db.insert(spareParts).values(data).returning(sparePartColumns)
      success(res, redact(req.user?.role, withStock(part), SPARE_PART_RULES), 'Spare part created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as UpdateSparePartBody
      const { code, ...rest } = data
      const [part] = await db
        .update(spareParts)
        .set(code ? { ...rest, code } : rest)
        .where(eq(spareParts.id, req.params.id))
        .returning(sparePartColumns)
      if (!part) throw new AppError('Spare part not found', 404)
      success(res, redact(req.user?.role, withStock(part), SPARE_PART_RULES), 'Spare part updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [part] = await db
        .update(spareParts)
        .set({ isActive: false })
        .where(eq(spareParts.id, req.params.id))
        .returning({ id: spareParts.id })
      if (!part) throw new AppError('Spare part not found', 404)
      success(res, null, 'Spare part deleted')
    } catch (err) { next(err) }
  },

  adjust: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      // reason is validated but not stored (same as before)
      const { quantity, type } = req.body as { quantity: number; type: 'ADD' | 'CONSUME'; reason?: string | null }
      const createdBy: string | undefined = req.user!.userId
      const part = await findSparePart(id)
      const updated = await moveStock(id, type === 'ADD' ? quantity : -quantity)

      await db.insert(sparePartTransactions).values({
        sparePartId: id,
        txnType: type === 'ADD' ? 'PURCHASE' : 'ADJUSTMENT',
        qty: String(quantity),
        unitCost: part.unitCost,
        txnDate: new Date(),
        createdBy,
      })

      success(res, redact(req.user?.role, withStock(updated), SPARE_PART_RULES), 'Stock adjusted')
    } catch (err) { next(err) }
  },

  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const { ticketId, qty } = req.body as { ticketId: string; qty: number }
      const createdBy: string = req.user!.userId
      const part = await findSparePart(id)
      const [ticket] = await db
        .select({ id: maintenanceTickets.id })
        .from(maintenanceTickets)
        .where(eq(maintenanceTickets.id, ticketId))
        .limit(1)
      if (!ticket) throw new AppError('Maintenance ticket not found', 404)

      const updated = await moveStock(id, -qty)

      const [txn] = await db
        .insert(sparePartTransactions)
        .values({
          sparePartId: id,
          maintenanceTicketId: ticketId,
          txnType: 'ISSUE',
          qty: String(qty),
          unitCost: part.unitCost,
          txnDate: new Date(),
          createdBy,
        })
        .returning({
          id: sparePartTransactions.id,
          sparePartId: sparePartTransactions.sparePartId,
          maintenanceTicketId: sparePartTransactions.maintenanceTicketId,
          txnType: sparePartTransactions.txnType,
          qty: sparePartTransactions.qty,
          unitCost: sparePartTransactions.unitCost,
          txnDate: sparePartTransactions.txnDate,
        })
      success(res, redact(req.user?.role, { ...txn, remainingQty: Number(updated.quantity) }, TXN_RULES), 'Spare part issued')
    } catch (err) { next(err) }
  },

  lowStock: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parts = await db
        .select(sparePartColumns)
        .from(spareParts)
        .where(and(eq(spareParts.isActive, true), lowStockSql))
        .orderBy(spareParts.name)
      success(res, redact(req.user?.role, parts.map(withStock), SPARE_PART_RULES))
    } catch (err) { next(err) }
  },
}
