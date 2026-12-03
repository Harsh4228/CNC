// Insert issue register: inserts handed to a person (off the shelf), and later what that person hands back — good
// inserts (back on the shelf, RETURN) and used ones for scrap (counted, no stock: they were used up when issued).
// A line stays open while issued > good back + scrap back, so the crib sees who still holds inserts.
import type { Request, Response, NextFunction } from 'express'
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import { cuttingInserts, employees, insertIssues, jobCards } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { insertLabelSql } from '@/modules/master/master.types'
import { moveStock, type Tx } from './toolingStock'

export const issueInsert = async (tx: Tx, i: {
  insertId: string; qty: number; issuedTo: string; jobCardId: string | null; notes: string | null; at: Date | null; userId: string | null
}) => {
  const [row] = await tx.insert(insertIssues).values({
    insertId: i.insertId, issuedTo: i.issuedTo, qty: i.qty, jobCardId: i.jobCardId, notes: i.notes, createdBy: i.userId,
    ...(i.at ? { issuedAt: i.at } : {}),
  }).returning({ id: insertIssues.id })
  const moved = await moveStock(tx, {
    // Usage always counts — with nothing entered as received the stock goes below 0
    kind: 'insert', id: i.insertId, delta: -i.qty, txnType: 'ISSUE', jobCardId: i.jobCardId, employeeId: i.issuedTo, allowNegative: true,
    toolIssueId: row.id, reason: i.notes, userId: i.userId, at: i.at,
  })
  return { ...moved, issueId: row.id }
}

const endOfDay = (d: Date) => { const e = new Date(d); e.setHours(23, 59, 59, 999); return e }
const open = sql`${insertIssues.qty} > ${insertIssues.goodReturned} + ${insertIssues.scrapReturned}`

export const insertIssueController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = req.query as { status?: 'open' | 'closed'; from?: Date; to?: Date }
      const conds: SQL[] = []
      if (q.status === 'open') conds.push(open)
      if (q.status === 'closed') conds.push(sql`not (${open})`)
      if (q.from) conds.push(gte(insertIssues.issuedAt, q.from))
      if (q.to) conds.push(lte(insertIssues.issuedAt, endOfDay(q.to)))
      const to = alias(employees, 'issued_to_emp')
      const rcv = alias(employees, 'received_by_emp')
      const rows = await db.select({
        id: insertIssues.id, insertId: insertIssues.insertId, insertCode: cuttingInserts.code, insertName: insertLabelSql(),
        size: cuttingInserts.size, material: cuttingInserts.material, make: cuttingInserts.make,
        qty: insertIssues.qty, issuedAt: insertIssues.issuedAt, notes: insertIssues.notes, jcNo: jobCards.jcNo,
        issuedToName: to.name, issuedToCode: to.code,
        goodReturned: insertIssues.goodReturned, scrapReturned: insertIssues.scrapReturned, returnedAt: insertIssues.returnedAt,
        receivedByName: rcv.name, returnNotes: insertIssues.returnNotes,
      }).from(insertIssues)
        .innerJoin(cuttingInserts, eq(insertIssues.insertId, cuttingInserts.id))
        .innerJoin(to, eq(insertIssues.issuedTo, to.id))
        .leftJoin(rcv, eq(insertIssues.receivedBy, rcv.id))
        .leftJoin(jobCards, eq(insertIssues.jobCardId, jobCards.id))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(insertIssues.issuedAt)).limit(1000)
      success(res, rows.map(r => ({ ...r, pending: r.qty - r.goodReturned - r.scrapReturned })))
    } catch (err) { next(err) }
  },

  /** What came back: good → shelf (RETURN), used → scrap count; never more than is still out */
  return: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { goodQty, scrapQty, receivedBy, date, notes } = req.body as { goodQty: number; scrapQty: number; receivedBy?: string | null; date?: Date | null; notes?: string | null }
      const out = await db.transaction(async tx => {
        const [line] = await tx.select().from(insertIssues).where(eq(insertIssues.id, req.params.id)).for('update').limit(1)
        if (!line) throw new AppError('Issue not found', 404)
        const pending = line.qty - line.goodReturned - line.scrapReturned
        if (goodQty + scrapQty > pending) throw new AppError(`Only ${pending} still out on this issue`, 422)
        const at = date ?? new Date()
        await tx.update(insertIssues).set({
          goodReturned: line.goodReturned + goodQty, scrapReturned: line.scrapReturned + scrapQty, returnedAt: at,
          receivedBy: receivedBy ?? line.receivedBy, returnNotes: [line.returnNotes, notes].filter(Boolean).join(' · ') || null,
        }).where(eq(insertIssues.id, line.id))
        if (goodQty > 0) {
          await moveStock(tx, {
            kind: 'insert', id: line.insertId, delta: goodQty, txnType: 'RETURN', employeeId: receivedBy ?? null, toolIssueId: line.id,
            reason: `Good back from the issue${notes ? ` · ${notes}` : ''}`, userId: req.user?.userId ?? null, at,
          })
        }
        if (scrapQty > 0) {
          // Used inserts handed in: no stock (they left it when issued), kept in the history
          await moveStock(tx, {
            kind: 'insert', id: line.insertId, delta: 0, txnType: 'SCRAP', employeeId: receivedBy ?? null, toolIssueId: line.id,
            reason: `${scrapQty} used handed in for scrap${notes ? ` · ${notes}` : ''}`, userId: req.user?.userId ?? null, at,
          })
        }
        return { pending: pending - goodQty - scrapQty }
      })
      success(res, out, out.pending ? `Saved — ${out.pending} still out` : 'Saved — all back')
    } catch (err) { next(err) }
  },
}
