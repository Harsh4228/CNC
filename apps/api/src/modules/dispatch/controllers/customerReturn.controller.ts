// Customer returns (Dispatch → Customer returns): goods a customer sends back against a dispatch note.
// 1. Receive: which dispatched lines and how many came back (never more than dispatched, over all returns).
// 2. Decide, after inspection, per line: good → back to finished-goods stock; rework → finished goods ON HOLD
//    (released from Finished goods once reworked); scrap → scrap stock at finish weight. Commercially: replace N
//    (the sales order line re-opens so a new dispatch can go) and credit the rest with a credit note made from
//    this return. Every piece is accounted for exactly once (../returnRules.ts).
import { Request, Response, NextFunction } from 'express'
import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  customerReturns, customerReturnItems, dispatchNotes, dispatchItems, finishedGoods, soItems, customers, items,
  invoices, creditNotes, creditNoteItems, customerComplaints,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { generateNumber } from '@/utils/numberSequence'
import { tableQueryFor } from '@/utils/tableQuery'
import { auditInTx } from '@/modules/auth/audit'
import { syncSalesOrderStatus } from '@/modules/sales/salesOrderStatus'
import { bookReturnedScrap } from '@/modules/scrap/scrapProduction'
import type { Db } from '@/modules/engineering/drawingLinks'
import { decisionProblem, returnQtyProblem, round3, creditablePieces } from '../returnRules'
import { num, pageOf, whereOf } from '../dispatch.helpers'
import type { CreateCustomerReturn, DecideCustomerReturn, CustomerReturnListQuery } from '../dispatch.validation'

/** Pieces of each dispatched line already received back on returns (all returns, or all but one) */
const returnedSoFar = async (tx: Db, dispatchItemIds: string[]) => {
  if (!dispatchItemIds.length) return new Map<string, number>()
  const rows = await tx.select({ id: customerReturnItems.dispatchItemId, qty: sql<string>`sum(${customerReturnItems.qtyReceived})` })
    .from(customerReturnItems).where(inArray(customerReturnItems.dispatchItemId, dispatchItemIds))
    .groupBy(customerReturnItems.dispatchItemId)
  return new Map(rows.map(r => [r.id, num(r.qty)]))
}

/** Pieces of each item already credited on notes that point at this return (drafts count, cancelled do not) */
export const creditedOnReturn = async (tx: Db, returnId: string, exceptNoteId?: string) => {
  const rows = await tx.select({ itemId: creditNoteItems.itemId, qty: sql<string>`sum(${creditNoteItems.qty})` })
    .from(creditNoteItems).innerJoin(creditNotes, eq(creditNoteItems.creditNoteId, creditNotes.id))
    .where(and(eq(creditNotes.customerReturnId, returnId), ne(creditNotes.status, 'CANCELLED'),
      exceptNoteId ? ne(creditNotes.id, exceptNoteId) : undefined))
    .groupBy(creditNoteItems.itemId)
  return new Map(rows.map(r => [r.itemId, num(r.qty)]))
}

/** Per item of a return: pieces that may still be credited (received − replaced − credited). Undecided lines count as not replaced. */
export const creditRoomOfReturn = async (tx: Db, returnId: string, exceptNoteId?: string) => {
  const lines = await tx.select({ itemId: customerReturnItems.itemId, qty: customerReturnItems.qtyReceived, replace: customerReturnItems.replaceQty })
    .from(customerReturnItems).where(eq(customerReturnItems.returnId, returnId))
  const credited = await creditedOnReturn(tx, returnId, exceptNoteId)
  const room = new Map<string, number>()
  for (const l of lines) room.set(l.itemId, round3((room.get(l.itemId) ?? 0) + num(l.qty) - num(l.replace)))
  for (const [itemId, r] of room) room.set(itemId, creditablePieces(r, 0, credited.get(itemId) ?? 0))
  return room
}

const listColumns = {
  id: customerReturns.id, returnNo: customerReturns.returnNo, receivedAt: customerReturns.receivedAt,
  status: customerReturns.status, customerRef: customerReturns.customerRef, customerName: customers.name, dnNo: dispatchNotes.dnNo,
}

export const customerReturnController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, listColumns, customerReturns.id)
      const q = req.query as unknown as CustomerReturnListQuery
      const { page, pageSize, offset } = pageOf(q)
      const where = tq.whereWith(whereOf([
        q.status ? eq(customerReturns.status, q.status) : undefined,
        q.customerId ? eq(customerReturns.customerId, q.customerId) : undefined,
        q.search ? or(ilike(customerReturns.returnNo, `%${q.search}%`), ilike(customers.name, `%${q.search}%`), ilike(dispatchNotes.dnNo, `%${q.search}%`)) : undefined,
      ]))
      const pieces = sql<string>`(select coalesce(sum(${customerReturnItems.qtyReceived}), 0) from ${customerReturnItems} where ${customerReturnItems.returnId} = ${customerReturns.id})`
      const rows = await db.select({ ...listColumns, pieces })
        .from(customerReturns)
        .innerJoin(customers, eq(customerReturns.customerId, customers.id))
        .innerJoin(dispatchNotes, eq(customerReturns.dnId, dispatchNotes.id))
        .where(where).orderBy(...tq.orderBy(desc(customerReturns.createdAt))).limit(pageSize).offset(offset)
      const [{ total }] = await db.select({ total: count() }).from(customerReturns)
        .innerJoin(customers, eq(customerReturns.customerId, customers.id))
        .innerJoin(dispatchNotes, eq(customerReturns.dnId, dispatchNotes.id))
        .where(where)
      const t = Number(total)
      success(res, { items: rows.map(r => ({ ...r, pieces: num(r.pieces) })), total: t, page, pageSize, limit: pageSize, totalPages: Math.ceil(t / pageSize) })
    } catch (err) { next(err) }
  },

  /** GET /customer-returns/dispatch-lines?dnId= — what can still come back on a dispatch note */
  dispatchLines: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dnId = String(req.query.dnId)
      const [dn] = await db.select({ id: dispatchNotes.id, dnNo: dispatchNotes.dnNo, status: dispatchNotes.status, customerId: dispatchNotes.customerId, customerName: customers.name })
        .from(dispatchNotes).innerJoin(customers, eq(dispatchNotes.customerId, customers.id)).where(eq(dispatchNotes.id, dnId)).limit(1)
      if (!dn) throw new AppError('Dispatch note not found', 404)
      const lines = await db.select({ id: dispatchItems.id, itemId: dispatchItems.itemId, qty: dispatchItems.qty, itemCode: items.code, itemName: items.name, unit: items.unit })
        .from(dispatchItems).innerJoin(items, eq(dispatchItems.itemId, items.id)).where(eq(dispatchItems.dnId, dnId))
      const back = await returnedSoFar(db, lines.map(l => l.id))
      const complaints = await db.select({ id: customerComplaints.id, complaintNo: customerComplaints.complaintNo, description: customerComplaints.description })
        .from(customerComplaints).where(and(eq(customerComplaints.customerId, dn.customerId), ne(customerComplaints.status, 'CLOSED')))
        .orderBy(desc(customerComplaints.complaintDate)).limit(50)
      success(res, {
        dispatchNote: dn,
        complaints,
        lines: lines.map(l => ({ ...l, qty: num(l.qty), returnedQty: back.get(l.id) ?? 0 })),
      })
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [ret] = await db.select({
        ...listColumns, customerId: customerReturns.customerId, dnId: customerReturns.dnId, complaintId: customerReturns.complaintId,
        vehicleNo: customerReturns.vehicleNo, notes: customerReturns.notes, closedAt: customerReturns.closedAt,
        complaintNo: customerComplaints.complaintNo,
      }).from(customerReturns)
        .innerJoin(customers, eq(customerReturns.customerId, customers.id))
        .innerJoin(dispatchNotes, eq(customerReturns.dnId, dispatchNotes.id))
        .leftJoin(customerComplaints, eq(customerReturns.complaintId, customerComplaints.id))
        .where(eq(customerReturns.id, req.params.id)).limit(1)
      if (!ret) throw new AppError('Customer return not found', 404)
      const lines = await db.select({
        id: customerReturnItems.id, dispatchItemId: customerReturnItems.dispatchItemId, itemId: customerReturnItems.itemId,
        qtyReceived: customerReturnItems.qtyReceived, reason: customerReturnItems.reason, okQty: customerReturnItems.okQty,
        reworkQty: customerReturnItems.reworkQty, scrapQty: customerReturnItems.scrapQty, replaceQty: customerReturnItems.replaceQty,
        scrapLedgerId: customerReturnItems.scrapLedgerId, decidedAt: customerReturnItems.decidedAt,
        itemCode: items.code, itemName: items.name, unit: items.unit,
      }).from(customerReturnItems).innerJoin(items, eq(customerReturnItems.itemId, items.id))
        .where(eq(customerReturnItems.returnId, ret.id))
      const credited = await creditedOnReturn(db, ret.id)
      // The invoice of the dispatch note (for "Make credit note")
      const [inv] = await db.select({ id: invoices.id, invNo: invoices.invNo, status: invoices.status })
        .from(invoices).where(and(eq(invoices.dnId, ret.dnId), ne(invoices.status, 'CANCELLED'))).limit(1)
      const notes = await db.select({ id: creditNotes.id, noteNo: creditNotes.noteNo, status: creditNotes.status, totalAmount: creditNotes.totalAmount })
        .from(creditNotes).where(eq(creditNotes.customerReturnId, ret.id)).orderBy(desc(creditNotes.createdAt))
      success(res, {
        ...ret,
        invoice: inv ?? null,
        creditNotes: notes,
        lines: lines.map(l => ({
          ...l,
          qtyReceived: num(l.qtyReceived),
          okQty: l.okQty == null ? null : num(l.okQty), reworkQty: l.reworkQty == null ? null : num(l.reworkQty),
          scrapQty: l.scrapQty == null ? null : num(l.scrapQty), replaceQty: l.replaceQty == null ? null : num(l.replaceQty),
          creditedQty: credited.get(l.itemId) ?? 0,
        })),
      })
    } catch (err) { next(err) }
  },

  /** POST /customer-returns — goods received back */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreateCustomerReturn
      const created = await db.transaction(async (tx) => {
        // Lock the dispatch note: two returns booked at once cannot together pass the dispatched quantity
        const [dn] = await tx.select({ id: dispatchNotes.id, status: dispatchNotes.status, customerId: dispatchNotes.customerId })
          .from(dispatchNotes).where(eq(dispatchNotes.id, data.dnId)).for('update').limit(1)
        if (!dn) throw new AppError('Dispatch note not found', 404)
        if (dn.status === 'DRAFT') throw new AppError('This dispatch note was never dispatched: nothing can come back on it', 400)
        if (data.complaintId) {
          const [c] = await tx.select({ customerId: customerComplaints.customerId }).from(customerComplaints).where(eq(customerComplaints.id, data.complaintId)).limit(1)
          if (!c || c.customerId !== dn.customerId) throw new AppError('That complaint is not from this customer', 400)
        }
        const dnLines = await tx.select({ id: dispatchItems.id, itemId: dispatchItems.itemId, qty: dispatchItems.qty, itemCode: items.code })
          .from(dispatchItems).innerJoin(items, eq(dispatchItems.itemId, items.id)).where(eq(dispatchItems.dnId, dn.id))
        const lineOf = new Map(dnLines.map(l => [l.id, l]))
        const back = await returnedSoFar(tx, dnLines.map(l => l.id))
        for (const l of data.lines) {
          const d = lineOf.get(l.dispatchItemId)
          if (!d) throw new AppError('A line is not on this dispatch note', 400)
          const problem = returnQtyProblem(l.qty, num(d.qty), back.get(d.id) ?? 0, d.itemCode)
          if (problem) throw new AppError(problem, 400)
        }
        const returnNo = await generateNumber('CUSTOMER_RETURN', tx)
        const [ret] = await tx.insert(customerReturns).values({
          returnNo, customerId: dn.customerId, dnId: dn.id, complaintId: data.complaintId ?? null,
          receivedAt: data.receivedAt ?? new Date(), customerRef: data.customerRef ?? null, vehicleNo: data.vehicleNo ?? null,
          notes: data.notes ?? null, createdBy: req.user?.userId ?? null,
        }).returning({ id: customerReturns.id, returnNo: customerReturns.returnNo })
        await tx.insert(customerReturnItems).values(data.lines.map(l => ({
          returnId: ret.id, dispatchItemId: l.dispatchItemId, itemId: lineOf.get(l.dispatchItemId)!.itemId,
          qtyReceived: String(l.qty), reason: l.reason ?? null,
        })))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'CUSTOMER_RETURN_RECEIVED', entityType: 'customer_return', entityId: ret.id,
          newValues: { returnNo, dnId: dn.id, lines: data.lines }, ipAddress: req.ip ?? null,
        })
        return ret
      })
      success(res, created, `Return ${created.returnNo} received`, 201)
    } catch (err) { next(err) }
  },

  /** POST /customer-returns/:id/decide — after inspection: what happens to each undecided line */
  decide: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as DecideCustomerReturn
      const userId = req.user?.userId ?? null
      const result = await db.transaction(async (tx) => {
        const [ret] = await tx.select({ id: customerReturns.id, returnNo: customerReturns.returnNo, status: customerReturns.status })
          .from(customerReturns).where(eq(customerReturns.id, req.params.id)).for('update').limit(1)
        if (!ret) throw new AppError('Customer return not found', 404)
        if (ret.status === 'CLOSED') throw new AppError('This return is already closed', 409)
        const lines = await tx.select({
          id: customerReturnItems.id, itemId: customerReturnItems.itemId, qtyReceived: customerReturnItems.qtyReceived,
          decidedAt: customerReturnItems.decidedAt, dispatchItemId: customerReturnItems.dispatchItemId,
          soItemId: dispatchItems.soItemId, fgId: dispatchItems.finishedGoodsId, itemCode: items.code,
        }).from(customerReturnItems)
          .innerJoin(dispatchItems, eq(customerReturnItems.dispatchItemId, dispatchItems.id))
          .innerJoin(items, eq(customerReturnItems.itemId, items.id))
          .where(eq(customerReturnItems.returnId, ret.id))
        const lineOf = new Map(lines.map(l => [l.id, l]))
        const scrapSkipped: string[] = []
        const soIds = new Set<string>()

        for (const d of data.lines) {
          const line = lineOf.get(d.id)
          if (!line) throw new AppError('A line is not on this return', 400)
          if (line.decidedAt) throw new AppError(`${line.itemCode} is already decided`, 409)
          const received = num(line.qtyReceived)
          const problem = decisionProblem(received, d, line.itemCode)
          if (problem) throw new AppError(problem, 400)

          // The dispatched stock row tells which work order the pieces were made on
          const [fg] = await tx.select({ woId: finishedGoods.woId, jobCardId: finishedGoods.jobCardId, inspectionId: finishedGoods.inspectionId })
            .from(finishedGoods).where(eq(finishedGoods.id, line.fgId)).limit(1)
          const stock = (qty: number, status: 'AVAILABLE' | 'ON_HOLD', where: string) => fg && qty > 0
            ? tx.insert(finishedGoods).values({
              woId: fg.woId, jobCardId: fg.jobCardId, itemId: line.itemId, lotNo: ret.returnNo, qty: String(qty),
              storageLocation: where, status,
            }).returning({ id: finishedGoods.id }).then(r => r[0].id)
            : Promise.resolve(null)
          const okStockId = await stock(d.okQty, 'AVAILABLE', `Returned (${ret.returnNo})`)
          const reworkStockId = await stock(d.reworkQty, 'ON_HOLD', `Rework — returned (${ret.returnNo})`)

          const [soLine] = await tx.select({ soId: soItems.soId, qtyDispatched: soItems.qtyDispatched })
            .from(soItems).where(eq(soItems.id, line.soItemId)).for('update').limit(1)
          let scrapLedgerId: string | null = null
          if (d.scrapQty > 0) {
            const booked = await bookReturnedScrap(tx, { itemId: line.itemId, soId: soLine?.soId ?? null, pieces: d.scrapQty, userId, notes: `Scrapped from customer return ${ret.returnNo}` })
            if (booked.booked) scrapLedgerId = booked.ledgerId
            else scrapSkipped.push(`${line.itemCode}: ${booked.reason}`)
          }
          // Replacement: the order line owes these pieces again, so a new dispatch note can send them
          if (d.replaceQty > 0 && soLine) {
            const reopened = round3(num(soLine.qtyDispatched) - d.replaceQty)
            if (reopened < -1e-9) throw new AppError(`${line.itemCode}: the order line has fewer dispatched pieces than you want to replace`, 409)
            await tx.update(soItems).set({ qtyDispatched: String(reopened) }).where(eq(soItems.id, line.soItemId))
            soIds.add(soLine.soId)
          }
          await tx.update(customerReturnItems).set({
            okQty: String(d.okQty), reworkQty: String(d.reworkQty), scrapQty: String(d.scrapQty), replaceQty: String(d.replaceQty),
            okStockId, reworkStockId, scrapLedgerId, decidedBy: userId, decidedAt: new Date(),
          }).where(eq(customerReturnItems.id, line.id))
        }
        for (const soId of soIds) await syncSalesOrderStatus(tx, soId)

        const decidedNow = new Set(data.lines.map(l => l.id))
        const allDecided = lines.every(l => l.decidedAt || decidedNow.has(l.id))
        if (allDecided) await tx.update(customerReturns).set({ status: 'CLOSED', closedAt: new Date() }).where(eq(customerReturns.id, ret.id))
        await auditInTx(tx, {
          userId, action: 'CUSTOMER_RETURN_DECIDED', entityType: 'customer_return', entityId: ret.id,
          newValues: { returnNo: ret.returnNo, lines: data.lines, scrapSkipped }, ipAddress: req.ip ?? null,
        })
        return { returnNo: ret.returnNo, closed: allDecided, scrapSkipped }
      })
      success(res, result, result.scrapSkipped.length
        ? `Decided. Scrap not booked for ${result.scrapSkipped.join('; ')} — book it from Scrap stock`
        : `Return ${result.returnNo} decided`)
    } catch (err) { next(err) }
  },
}
