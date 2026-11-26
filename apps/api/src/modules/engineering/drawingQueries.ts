// Customer queries on a drawing revision: what was asked (a missing tolerance, a 2D / 3D mismatch), the answer and
// when it came. While a query on the revision is OPEN the routing built for it cannot be approved
// (master/controllers/routing.controller.ts → approve), so clarifications are recorded instead of lost.
import { Request, Response, NextFunction } from 'express'
import { and, asc, count, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { drawingQueries, drawingRevisions, users } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import type { Db } from './drawingLinks'

/** Number of open customer queries on a revision */
export const openQueryCount = async (tx: Db, revisionId: string) => {
  const [row] = await tx.select({ n: count() }).from(drawingQueries)
    .where(and(eq(drawingQueries.revisionId, revisionId), eq(drawingQueries.status, 'OPEN')))
  return Number(row?.n ?? 0)
}

const listFor = (revisionId: string) =>
  db.select({
    id: drawingQueries.id, revisionId: drawingQueries.revisionId, balloonNo: drawingQueries.balloonNo, question: drawingQueries.question,
    raisedAt: drawingQueries.raisedAt, raisedByName: users.username, answer: drawingQueries.answer, answeredAt: drawingQueries.answeredAt,
    status: drawingQueries.status,
  }).from(drawingQueries).leftJoin(users, eq(drawingQueries.raisedBy, users.id))
    .where(eq(drawingQueries.revisionId, revisionId)).orderBy(asc(drawingQueries.raisedAt))

const findQuery = async (id: string) => {
  const [q] = await db.select().from(drawingQueries).where(eq(drawingQueries.id, id)).limit(1)
  if (!q) throw new AppError('Query not found', 404)
  return q
}

export const drawingQueryController = {
  /** GET /drawings/revisions/:revId/queries */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [rev] = await db.select({ id: drawingRevisions.id }).from(drawingRevisions).where(eq(drawingRevisions.id, req.params.revId)).limit(1)
      if (!rev) throw new AppError('Drawing revision not found', 404)
      success(res, await listFor(rev.id))
    } catch (err) { next(err) }
  },

  /** POST /drawings/revisions/:revId/queries — raise a question to the customer */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { question, balloonNo } = req.body as { question: string; balloonNo?: string | null }
      const [rev] = await db.select({ id: drawingRevisions.id }).from(drawingRevisions).where(eq(drawingRevisions.id, req.params.revId)).limit(1)
      if (!rev) throw new AppError('Drawing revision not found', 404)
      await db.transaction(async (tx) => {
        const [q] = await tx.insert(drawingQueries).values({ revisionId: rev.id, question, balloonNo: balloonNo ?? null, raisedBy: req.user!.userId })
          .returning({ id: drawingQueries.id })
        await writeAudit(tx, { userId: req.user!.userId, action: 'DRAWING_QUERY_RAISED', entityType: 'drawing_query', entityId: q.id, newValues: { revisionId: rev.id, question, balloonNo }, ipAddress: req.ip ?? null })
      })
      success(res, await listFor(rev.id), 'Query raised — the routing waits for the answer', 201)
    } catch (err) { next(err) }
  },

  /** POST /drawing-queries/:id/answer — record the customer's answer; the query is closed */
  answer: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { answer } = req.body as { answer: string }
      const q = await findQuery(req.params.id)
      if (q.status !== 'OPEN') throw new AppError('This query is already closed', 409)
      await db.transaction(async (tx) => {
        await tx.update(drawingQueries).set({ answer, answeredBy: req.user!.userId, answeredAt: new Date(), status: 'CLOSED' })
          .where(and(eq(drawingQueries.id, q.id), eq(drawingQueries.status, 'OPEN')))
        await writeAudit(tx, { userId: req.user!.userId, action: 'DRAWING_QUERY_ANSWERED', entityType: 'drawing_query', entityId: q.id, newValues: { answer }, ipAddress: req.ip ?? null })
      })
      success(res, await listFor(q.revisionId), 'Answer saved, query closed')
    } catch (err) { next(err) }
  },

  /** POST /drawing-queries/:id/reopen — the answer was not enough */
  reopen: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = await findQuery(req.params.id)
      if (q.status !== 'CLOSED') throw new AppError('This query is already open', 409)
      await db.transaction(async (tx) => {
        await tx.update(drawingQueries).set({ status: 'OPEN' }).where(eq(drawingQueries.id, q.id))
        await writeAudit(tx, { userId: req.user!.userId, action: 'DRAWING_QUERY_REOPENED', entityType: 'drawing_query', entityId: q.id, ipAddress: req.ip ?? null })
      })
      success(res, await listFor(q.revisionId), 'Query reopened')
    } catch (err) { next(err) }
  },
}
