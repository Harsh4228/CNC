import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { capa, ncr, employees } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { capaColumns, type CapaListParams, type CapaInsert } from '../quality.types'
import { q, paging, whereAll } from '../quality.helpers'

const findCapa = async (id: string) => {
  const [c] = await db
    .select({ ...capaColumns, ncrNo: ncr.ncrNo, responsiblePersonName: employees.name })
    .from(capa)
    .leftJoin(ncr, eq(capa.ncrId, ncr.id))
    .leftJoin(employees, eq(capa.responsiblePersonId, employees.id))
    .where(eq(capa.id, id))
    .limit(1)
  if (!c) throw new AppError('CAPA not found', 404)
  return c
}

export const capaController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(capa, ['id', 'capaNo', 'ncrId', 'rootCause', 'correctiveAction', 'preventiveAction', 'responsiblePersonId', 'dueDate', 'status', 'closedAt', 'createdAt']),
        ncrNo: ncr.ncrNo,
      }, capa.id)
      const params = q<CapaListParams>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.status ? eq(capa.status, params.status) : undefined,
        params.ncrId ? eq(capa.ncrId, params.ncrId) : undefined,
        params.search
          ? or(
            ilike(capa.capaNo, `%${params.search}%`),
            ilike(capa.rootCause, `%${params.search}%`),
            ilike(ncr.ncrNo, `%${params.search}%`),
          )
          : undefined,
      ]))
      const list = await db
        .select({ ...capaColumns, ncrNo: ncr.ncrNo })
        .from(capa)
        .leftJoin(ncr, eq(capa.ncrId, ncr.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(capa.createdAt)))
      const [{ total }] = await db
        .select({ total: count() })
        .from(capa)
        .leftJoin(ncr, eq(capa.ncrId, ncr.id))
        .where(where)
      paginated(res, list, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findCapa(req.params.id))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Omit<CapaInsert, 'capaNo'>
      const capaNo = await generateNumber('CAPA')
      const [c] = await db.insert(capa).values({ ...data, capaNo }).returning({ id: capa.id })
      success(res, await findCapa(c.id), 'CAPA created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as Partial<CapaInsert>
      const [c] = await db.update(capa).set(data).where(eq(capa.id, id)).returning({ id: capa.id })
      if (!c) throw new AppError('CAPA not found', 404)
      success(res, await findCapa(id), 'CAPA updated')
    } catch (err) { next(err) }
  },

  close: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const verifiedBy = req.user!.userId
      const [c] = await db
        .update(capa)
        .set({ status: 'CLOSED', closedAt: new Date(), verifiedBy })
        .where(eq(capa.id, id))
        .returning({ id: capa.id })
      if (!c) throw new AppError('CAPA not found', 404)
      success(res, await findCapa(id), 'CAPA closed')
    } catch (err) { next(err) }
  },
}
