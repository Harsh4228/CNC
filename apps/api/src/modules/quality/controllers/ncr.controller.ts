import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { ncr, jobCards } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { ncrColumns, type NcrListParams, type NcrInsert, type Disposition } from '../quality.types'
import { q, paging, whereAll } from '../quality.helpers'

const withNcrStatus = <T extends { disposition: string | null }>(n: T) =>
  ({ ...n, status: (n.disposition ? 'CLOSED' : 'OPEN') as 'OPEN' | 'CLOSED' })

const findNcr = async (id: string) => {
  const [n] = await db
    .select({ ...ncrColumns, jcNo: jobCards.jcNo })
    .from(ncr)
    .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
    .where(eq(ncr.id, id))
    .limit(1)
  if (!n) throw new AppError('NCR not found', 404)
  return withNcrStatus(n)
}

/** Sets the disposition (used by dispose and by close with a disposition). */
const disposeNcr = async (id: string, disposition: Disposition, disposedBy: string) => {
  const [n] = await db
    .update(ncr)
    .set({ disposition, dispositionBy: disposedBy, dispositionAt: new Date() })
    .where(eq(ncr.id, id))
    .returning({ id: ncr.id })
  if (!n) throw new AppError('NCR not found', 404)
  return findNcr(id)
}

export const ncrController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(ncr, ['id', 'ncrNo', 'jobCardId', 'inspectionId', 'qty', 'description', 'disposition', 'dispositionAt', 'capaId', 'createdAt']),
        jcNo: jobCards.jcNo, status: { kind: 'text', expression: sql`case when ${ncr.disposition} is not null then 'CLOSED' else 'OPEN' end` },
      }, ncr.id)
      const params = q<NcrListParams>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.jobCardId ? eq(ncr.jobCardId, params.jobCardId) : undefined,
        params.disposition ? eq(ncr.disposition, params.disposition) : undefined,
        params.search
          ? or(
            ilike(ncr.ncrNo, `%${params.search}%`),
            ilike(ncr.description, `%${params.search}%`),
            ilike(jobCards.jcNo, `%${params.search}%`),
          )
          : undefined,
      ]))
      const list = await db
        .select({ ...ncrColumns, jcNo: jobCards.jcNo })
        .from(ncr)
        .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(ncr.createdAt)))
      const [{ total }] = await db
        .select({ total: count() })
        .from(ncr)
        .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
        .where(where)
      paginated(res, list.map(withNcrStatus), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findNcr(req.params.id))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = { ...req.body, createdBy: req.user?.userId } as Omit<NcrInsert, 'ncrNo'>
      const ncrNo = await generateNumber('NCR')
      const [n] = await db.insert(ncr).values({ ...data, ncrNo }).returning({ id: ncr.id })
      success(res, await findNcr(n.id), 'NCR created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as Partial<NcrInsert>
      const [n] = await db.update(ncr).set(data).where(eq(ncr.id, id)).returning({ id: ncr.id })
      if (!n) throw new AppError('NCR not found', 404)
      success(res, await findNcr(id), 'NCR updated')
    } catch (err) { next(err) }
  },

  dispose: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await disposeNcr(req.params.id, req.body.disposition, req.user!.userId), 'NCR disposition set')
    } catch (err) { next(err) }
  },

  /** An NCR is closed once it has a disposition; closing without one requires it in the request. */
  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const disposition = req.body.disposition as Disposition | undefined
      const current = await findNcr(id)
      if (disposition) { success(res, await disposeNcr(id, disposition, userId), 'NCR closed'); return }
      if (!current.disposition) throw new AppError('Record a disposition before closing the NCR', 400)
      success(res, current, 'NCR closed')
    } catch (err) { next(err) }
  },
}
