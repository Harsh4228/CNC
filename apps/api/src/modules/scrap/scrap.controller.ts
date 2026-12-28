import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, count, sql, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  scrapTypes, scrapLedger, scrapSales, vendors, users, employees, numberSequences, materials, workOrders, items, salesOrders, soItems, invoices,
} from '@/db/schema'
import { sellScrap } from '@/modules/dispatch/scrapSale'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { success, paginated } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { recordScrap, scrapOnHand } from './scrapLedger'
import { saleAmount, scrapValue } from './scrap.rules'
import { orderScrap, expectedLines } from './scrap.queries'
import type { CreateScrapSale, ScrapLoad, AdjustScrap, ScrapLedgerQuery, ScrapSalesQuery, ScrapOrdersQuery } from './scrap.validation'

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
        id: scrapTypes.id, code: scrapTypes.code, name: scrapTypes.name, ratePerKg: scrapTypes.ratePerKg, hsnCode: scrapTypes.hsnCode, gstRate: scrapTypes.gstRate, isActive: scrapTypes.isActive,
        materialCount: sql<number>`(select count(*)::int from ${materials} m where m.scrap_type_id = scrap_types.id)`,
        onHandKg: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id), 0)::text`,
      }).from(scrapTypes).orderBy(asc(scrapTypes.name))
      success(res, rows.map(r => ({ ...r, onHandKg: r3(Number(r.onHandKg)) })))
    } catch (err) { next(err) }
  },

  createType: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as { name: string; ratePerKg?: string | null; hsnCode?: string | null; gstRate?: number | null; isActive?: boolean }
      const [row] = await db.transaction(async (tx) => {
        const code = await nextTypeCode(tx)
        return tx.insert(scrapTypes).values({
          code, name: data.name, ratePerKg: data.ratePerKg ?? null, hsnCode: data.hsnCode ?? null,
          gstRate: data.gstRate == null ? null : String(data.gstRate), isActive: data.isActive ?? true,
        }).returning()
      })
      success(res, row, `Scrap type ${row.code} created`, 201)
    } catch (err) { next(err) }
  },

  updateType: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { gstRate, ...data } = req.body as Partial<{ name: string; ratePerKg: string | null; hsnCode: string | null; gstRate: number | null; isActive: boolean }>
      const row = await db.transaction(async (tx) => {
        const [before] = await tx.select().from(scrapTypes).where(eq(scrapTypes.id, req.params.id)).for('update').limit(1)
        if (!before) throw new AppError('Scrap type not found', 404)
        const [after] = await tx.update(scrapTypes).set({ ...data, ...(gstRate === undefined ? {} : { gstRate: gstRate === null ? null : String(gstRate) }) })
          .where(eq(scrapTypes.id, req.params.id)).returning()
        // Price and tax rate decide what a buyer is billed: changes are on record
        if (before.ratePerKg !== after.ratePerKg || before.gstRate !== after.gstRate || before.hsnCode !== after.hsnCode) {
          await auditInTx(tx, {
            userId: req.user?.userId, action: 'SCRAP_TYPE_PRICE_OR_TAX_CHANGED', entityType: 'scrap_type', entityId: after.id, ipAddress: req.ip ?? null,
            oldValues: { ratePerKg: before.ratePerKg, gstRate: before.gstRate, hsnCode: before.hsnCode },
            newValues: { ratePerKg: after.ratePerKg, gstRate: after.gstRate, hsnCode: after.hsnCode },
          })
        }
        return after
      })
      success(res, row, 'Scrap type updated')
    } catch (err) { next(err) }
  },

  // ── Stock ──────────────────────────────────────────────────
  /** Per scrap type: what is on hand now, what was produced and sold in all, and the value at the reference price. */
  stock: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: scrapTypes.id, code: scrapTypes.code, name: scrapTypes.name, ratePerKg: scrapTypes.ratePerKg, isActive: scrapTypes.isActive,
        hsnCode: scrapTypes.hsnCode, gstRate: scrapTypes.gstRate,
        onHand: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id), 0)::text`,
        produced: sql<string>`coalesce((select sum(l.qty_kg) from ${scrapLedger} l where l.scrap_type_id = scrap_types.id and l.txn_type = 'PRODUCED'), 0)::text`,
        soldKg: sql<string>`coalesce((select sum(s.qty_kg) from ${scrapSales} s where s.scrap_type_id = scrap_types.id and s.cancelled_at is null), 0)::text`,
        soldAmount: sql<string>`coalesce((select sum(s.amount) from ${scrapSales} s where s.scrap_type_id = scrap_types.id and s.cancelled_at is null), 0)::text`,
      }).from(scrapTypes).orderBy(asc(scrapTypes.name))
      const types = rows.map(r => {
        const onHand = r3(Number(r.onHand)), rate = r.ratePerKg === null ? null : Number(r.ratePerKg)
        const soldKg = r3(Number(r.soldKg))
        return {
          id: r.id, code: r.code, name: r.name, ratePerKg: rate, hsnCode: r.hsnCode, gstRate: r.gstRate === null ? null : Number(r.gstRate), isActive: r.isActive, onHandKg: onHand, producedKg: r3(Number(r.produced)),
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

  /** One order: expected per line, and what was produced by which batch. */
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
      const tq = tableQueryFor(req, res, {
        ...tableColumns(scrapSales, ['id', 'saleNo', 'saleDate', 'buyerName', 'buyerPhone', 'vehicleNo', 'qtyKg', 'ratePerKg', 'amount', 'notes']),
        invoiceNo: invoices.invNo, invoiceStatus: invoices.status,
      }, scrapSales.id)
      const q = req.query as unknown as ScrapSalesQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(and(q.scrapTypeId ? eq(scrapSales.scrapTypeId, q.scrapTypeId) : undefined))
      const rows = await db.select({
        id: scrapSales.id, saleNo: scrapSales.saleNo, saleDate: scrapSales.saleDate, buyerName: scrapSales.buyerName, buyerPhone: scrapSales.buyerPhone,
        vehicleNo: scrapSales.vehicleNo, qtyKg: scrapSales.qtyKg, ratePerKg: scrapSales.ratePerKg, amount: scrapSales.amount, notes: scrapSales.notes,
        scrapTypeName: scrapTypes.name, customerName: vendors.name, doneBy: who,
        // The tax invoice the sale is billed on (none on sales made before scrap was invoiced)
        invoiceId: scrapSales.invoiceId, invoiceNo: invoices.invNo, invoiceStatus: invoices.status, invoiceTotal: invoices.totalAmount,
        cancelledAt: scrapSales.cancelledAt, ewayBillNo: scrapSales.ewayBillNo,
      }).from(scrapSales)
        .innerJoin(scrapTypes, eq(scrapSales.scrapTypeId, scrapTypes.id)).leftJoin(vendors, eq(scrapSales.customerId, vendors.id))
        .leftJoin(invoices, eq(scrapSales.invoiceId, invoices.id))
        .leftJoin(users, eq(scrapSales.createdBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
        .where(where).orderBy(...tq.orderBy(desc(scrapSales.saleDate), desc(scrapSales.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(scrapSales).leftJoin(invoices, eq(scrapSales.invoiceId, invoices.id)).where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** Sells scrap: lowers stock (locked, never below zero) and makes the draft tax invoice, in one transaction. */
  createSale: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as CreateScrapSale
      const { invoice, sales } = await db.transaction(tx => sellScrap(tx, d, { userId: req.user!.userId, ip: req.ip ?? null }))
      success(res, { ...invoice, sales }, `Scrap sold: invoice ${invoice.invNo} is ready to send`, 201)
    } catch (err) { next(err) }
  },

  /** Vehicle, transporter and e-way bill of a sale: every sale on the same invoice is one load, so they change together. */
  updateLoad: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const d = req.body as ScrapLoad
      const set = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined))
      if (!Object.keys(set).length) throw new AppError('Nothing to change', 400)
      const n = await db.transaction(async (tx) => {
        const [sale] = await tx.select({ id: scrapSales.id, saleNo: scrapSales.saleNo, invoiceId: scrapSales.invoiceId, cancelledAt: scrapSales.cancelledAt })
          .from(scrapSales).where(eq(scrapSales.id, req.params.id)).for('update').limit(1)
        if (!sale) throw new AppError('Scrap sale not found', 404)
        if (sale.cancelledAt) throw new AppError('This sale is cancelled', 409)
        const rows = await tx.update(scrapSales).set(set)
          .where(and(sale.invoiceId ? eq(scrapSales.invoiceId, sale.invoiceId) : eq(scrapSales.id, sale.id), sql`${scrapSales.cancelledAt} is null`))
          .returning({ id: scrapSales.id })
        await auditInTx(tx, {
          userId: req.user!.userId, action: 'SCRAP_SALE_LOAD_UPDATED', entityType: 'scrap_sale', entityId: sale.id, ipAddress: req.ip ?? null,
          newValues: { saleNo: sale.saleNo, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) },
        })
        return rows.length
      })
      success(res, { updated: n }, 'Load details saved')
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
