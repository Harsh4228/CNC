import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, count, sql, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  scrapTypes, scrapLedger, scrapSales, customers, users, employees, numberSequences, materials, workOrders, items, salesOrders, soItems,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { success, paginated } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { recordScrap, scrapOnHand } from './scrapLedger'
import { saleAmount, scrapValue } from './scrap.rules'
import { orderScrap, expectedLines } from './scrap.queries'
import type { CreateScrapSale, AdjustScrap, ScrapLedgerQuery, ScrapSalesQuery, ScrapOrdersQuery } from './scrap.validation'

const r3 = (v: number) => Math.round(v * 1000) / 1000
const pageOf = (q: { page?: number; pageSize?: number }, size = 20) => {
  const page = q.page ?? 1, pageSize = q.pageSize ?? size
  return { page, pageSize, offset: (page - 1) * pageSize }
}
const who = sql<string | null>`coalesce(${employees.name}, ${users.username})`

/** SC001, SC002 … generated here, in the insert transaction — never typed. */
const nextTypeCode = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
  const [row] = await tx.insert(numberSequences)
    .values({ entityType: 'SCRAP_TYPE', prefix: 'SC', lastNumber: 1, padLength: 3 })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ lastNumber: numberSequences.lastNumber })
  return `SC${String(row.lastNumber).padStart(3, '0')}`
}

export const scrapController = {
  // ── Scrap types ────────────────────────────────────────────
  listTypes: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: scrapTypes.id, code: scrapTypes.code, name: scrapTypes.name, ratePerKg: scrapTypes.ratePerKg, isActive: scrapTypes.isActive,
        materialCount: sql<number>`(select count(*)::int from ${materials} m where m.scrap_type_id = scrap_types.id)`,
        onHandKg: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id), 0)::text`,
      }).from(scrapTypes).orderBy(asc(scrapTypes.name))
      success(res, rows.map(r => ({ ...r, onHandKg: r3(Number(r.onHandKg)) })))
    } catch (err) { next(err) }
  },

  createType: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as { name: string; ratePerKg?: string | null; isActive?: boolean }
      const [row] = await db.transaction(async (tx) => {
        const code = await nextTypeCode(tx)
        return tx.insert(scrapTypes).values({ code, name: data.name, ratePerKg: data.ratePerKg ?? null, isActive: data.isActive ?? true }).returning()
      })
      success(res, row, `Scrap type ${row.code} created`, 201)
    } catch (err) { next(err) }
  },

  updateType: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<{ name: string; ratePerKg: string | null; isActive: boolean }>
      const [row] = await db.update(scrapTypes).set(data).where(eq(scrapTypes.id, req.params.id)).returning()
      if (!row) throw new AppError('Scrap type not found', 404)
      success(res, row, 'Scrap type updated')
    } catch (err) { next(err) }
  },

  // ── Stock ──────────────────────────────────────────────────
  /** Per scrap type: what is on hand now, what was produced and sold in all, and the value at the reference price. */
  stock: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: scrapTypes.id, code: scrapTypes.code, name: scrapTypes.name, ratePerKg: scrapTypes.ratePerKg, isActive: scrapTypes.isActive,
        onHand: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id), 0)::text`,
        produced: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id and l.txn_type = 'PRODUCED'), 0)::text`,
        soldKg: sql<string>`coalesce((select sum(s.qty_kg) from ${scrapSales} s where s.scrap_type_id = scrap_types.id), 0)::text`,
        soldAmount: sql<string>`coalesce((select sum(s.amount) from ${scrapSales} s where s.scrap_type_id = scrap_types.id), 0)::text`,
      }).from(scrapTypes).orderBy(asc(scrapTypes.name))
      const types = rows.map(r => {
        const onHand = r3(Number(r.onHand)), rate = r.ratePerKg === null ? null : Number(r.ratePerKg)
        const soldKg = r3(Number(r.soldKg))
        return {
          id: r.id, code: r.code, name: r.name, ratePerKg: rate, isActive: r.isActive, onHandKg: onHand, producedKg: r3(Number(r.produced)),
          soldKg, soldAmount: Math.round(Number(r.soldAmount) * 100) / 100, avgSoldRate: soldKg > 0 ? Math.round((Number(r.soldAmount) / soldKg) * 100) / 100 : null,
          stockValue: scrapValue(onHand, rate),
        }
      })
      const sum = (f: (t: typeof types[number]) => number) => types.reduce((s, t) => s + f(t), 0)
      success(res, {
        types,
        totals: {
          onHandKg: r3(sum(t => t.onHandKg)), producedKg: r3(sum(t => t.producedKg)), soldKg: r3(sum(t => t.soldKg)),
          soldAmount: Math.round(sum(t => t.soldAmount) * 100) / 100, stockValue: Math.round(sum(t => t.stockValue ?? 0) * 100) / 100,
        },
      })
    } catch (err) { next(err) }
  },

  // ── Per sales order ────────────────────────────────────────
  orders: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as unknown as ScrapOrdersQuery
      const { page, pageSize, offset } = pageOf(q)
      let list = await orderScrap()
      if (q.status) list = list.filter(o => o.status === q.status)
      if (q.search) { const s = q.search.toLowerCase(); list = list.filter(o => o.soNo.toLowerCase().includes(s) || (o.customer ?? '').toLowerCase().includes(s)) }
      paginated(res, list.slice(offset, offset + pageSize), list.length, page, pageSize)
    } catch (err) { next(err) }
  },

  /** One order: expected per line, and what was produced by which work order. */
  orderDetail: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const soId = req.params.id
      const [head] = await orderScrap({ soIds: [soId] })
      if (!head) throw new AppError('No scrap is expected or booked for this order', 404)
      const lines = await expectedLines([soId])
      const produced = await db.select({
        id: scrapLedger.id, createdAt: scrapLedger.createdAt, qtyKg: scrapLedger.qtyKg, source: scrapLedger.source, pieces: scrapLedger.pieces,
        woNo: workOrders.woNo, itemCode: items.code, itemName: items.name, scrapTypeName: scrapTypes.name,
      }).from(scrapLedger)
        .innerJoin(scrapTypes, eq(scrapLedger.scrapTypeId, scrapTypes.id))
        .leftJoin(workOrders, eq(scrapLedger.woId, workOrders.id)).leftJoin(items, eq(scrapLedger.itemId, items.id))
        .where(and(eq(scrapLedger.soId, soId), eq(scrapLedger.txnType, 'PRODUCED'))).orderBy(desc(scrapLedger.createdAt))
      success(res, { ...head, lines, produced })
    } catch (err) { next(err) }
  },

  // ── Ledger ─────────────────────────────────────────────────
  ledger: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(scrapLedger, ['id', 'createdAt', 'txnType', 'source', 'qtyKg', 'balanceAfter', 'pieces', 'notes']), scrapLedger.id)
      const q = req.query as unknown as ScrapLedgerQuery
      const { page, pageSize, offset } = pageOf(q, 50)
      const where = tq.whereWith(and(
        q.scrapTypeId ? eq(scrapLedger.scrapTypeId, q.scrapTypeId) : undefined,
        q.txnType ? eq(scrapLedger.txnType, q.txnType) : undefined,
        q.woId ? eq(scrapLedger.woId, q.woId) : undefined,
        q.soId ? eq(scrapLedger.soId, q.soId) : undefined,
      ))
      const rows = await db.select({
        id: scrapLedger.id, createdAt: scrapLedger.createdAt, txnType: scrapLedger.txnType, source: scrapLedger.source, qtyKg: scrapLedger.qtyKg,
        balanceAfter: scrapLedger.balanceAfter, pieces: scrapLedger.pieces, notes: scrapLedger.notes,
        scrapTypeName: scrapTypes.name, scrapTypeCode: scrapTypes.code, woNo: workOrders.woNo, soNo: salesOrders.soNo, saleNo: scrapSales.saleNo,
        itemCode: items.code, doneBy: who,
      }).from(scrapLedger)
        .innerJoin(scrapTypes, eq(scrapLedger.scrapTypeId, scrapTypes.id))
        .leftJoin(workOrders, eq(scrapLedger.woId, workOrders.id)).leftJoin(salesOrders, eq(scrapLedger.soId, salesOrders.id))
        .leftJoin(scrapSales, eq(scrapLedger.saleId, scrapSales.id)).leftJoin(items, eq(scrapLedger.itemId, items.id))
        .leftJoin(users, eq(scrapLedger.createdBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where).orderBy(...tq.orderBy(desc(scrapLedger.createdAt), desc(scrapLedger.id))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(scrapLedger).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  // ── Sales ──────────────────────────────────────────────────
  listSales: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(scrapSales, ['id', 'saleNo', 'saleDate', 'buyerName', 'buyerPhone', 'vehicleNo', 'qtyKg', 'ratePerKg', 'amount', 'notes']), scrapSales.id)
      const q = req.query as unknown as ScrapSalesQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(and(q.scrapTypeId ? eq(scrapSales.scrapTypeId, q.scrapTypeId) : undefined))
      const rows = await db.select({
        id: scrapSales.id, saleNo: scrapSales.saleNo, saleDate: scrapSales.saleDate, buyerName: scrapSales.buyerName, buyerPhone: scrapSales.buyerPhone,
        vehicleNo: scrapSales.vehicleNo, qtyKg: scrapSales.qtyKg, ratePerKg: scrapSales.ratePerKg, amount: scrapSales.amount, notes: scrapSales.notes,
        scrapTypeName: scrapTypes.name, customerName: customers.name, doneBy: who,
      }).from(scrapSales)
        .innerJoin(scrapTypes, eq(scrapSales.scrapTypeId, scrapTypes.id)).leftJoin(customers, eq(scrapSales.customerId, customers.id))
        .leftJoin(users, eq(scrapSales.createdBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where).orderBy(...tq.orderBy(desc(scrapSales.saleDate), desc(scrapSales.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(scrapSales).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** Sells scrap: lowers stock (locked, never below zero), records the buyer, the weight and the price. No GST. */
  createSale: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as CreateScrapSale
      const userId = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [type] = await tx.select({ id: scrapTypes.id, name: scrapTypes.name, isActive: scrapTypes.isActive }).from(scrapTypes).where(eq(scrapTypes.id, d.scrapTypeId)).limit(1)
        if (!type) throw new AppError('Scrap type not found', 404)
        if (!type.isActive) throw new AppError(`${type.name} is inactive`, 400)

        let buyerName = (d.buyerName ?? '').trim()
        if (d.customerId) {
          const [c] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, d.customerId)).limit(1)
          if (!c) throw new AppError('Customer not found', 404)
          buyerName = buyerName || c.name
        }

        // Lock the type, then check the stock: two sales cannot both spend the same kilograms
        const onHand = await scrapOnHand(tx, type.id, true)
        if (d.qtyKg > onHand + 0.0005) throw new AppError(`Only ${onHand} kg of ${type.name} in stock — you are selling ${d.qtyKg} kg`, 400)

        const saleNo = await generateNumber('SCRAP_SALE', tx)
        const [sale] = await tx.insert(scrapSales).values({
          saleNo, scrapTypeId: type.id, customerId: d.customerId ?? null, buyerName, buyerPhone: d.buyerPhone ?? null, buyerAddress: d.buyerAddress ?? null,
          vehicleNo: d.vehicleNo ?? null, qtyKg: String(d.qtyKg), ratePerKg: String(d.ratePerKg), amount: String(saleAmount(d.qtyKg, d.ratePerKg)),
          saleDate: d.saleDate ?? new Date(), notes: d.notes ?? null, createdBy: userId,
        }).returning({ id: scrapSales.id, saleNo: scrapSales.saleNo, amount: scrapSales.amount })
        const { balanceAfter } = await recordScrap(tx, {
          scrapTypeId: type.id, txnType: 'SOLD', qtyKg: -d.qtyKg, saleId: sale.id, notes: `Sold to ${buyerName}`, userId,
        })
        return { ...sale, buyerName, balanceAfter }
      })
      success(res, result, `Scrap sale ${result.saleNo} recorded`, 201)
    } catch (err) { next(err) }
  },

  /** A count correction: needs a reason, goes through the ledger and the audit trail. */
  adjust: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as AdjustScrap
      const userId = req.user!.userId
      const result = await db.transaction(async (tx) => {
        const [type] = await tx.select({ id: scrapTypes.id }).from(scrapTypes).where(eq(scrapTypes.id, d.scrapTypeId)).limit(1)
        if (!type) throw new AppError('Scrap type not found', 404)
        const onHand = await scrapOnHand(tx, type.id, true)
        if (onHand + d.qtyKg < -0.0005) throw new AppError(`That would take the stock below zero (have ${onHand} kg)`, 400)
        const r = await recordScrap(tx, { scrapTypeId: type.id, txnType: 'ADJUSTMENT', qtyKg: d.qtyKg, notes: d.notes, userId })
        await auditInTx(tx, { userId, action: 'SCRAP_ADJUST_REASON', entityType: 'scrap_stock', entityId: r.id, newValues: { reason: d.notes } })
        return r
      })
      success(res, result, 'Scrap stock adjusted', 201)
    } catch (err) { next(err) }
  },
}
