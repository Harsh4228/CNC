import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, lte, gte, ilike, or, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { safetyDocuments } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import { documentColumns, type ListDocumentsParams, type DocumentInput } from '../safety.types'
import { DAY_MS, withExpiry } from '../safety.helpers'

// req.query / req.body / req.params are already parsed and typed by validate() — see safety.validation.ts
export const documentController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(safetyDocuments, ['id', 'docType', 'docNo', 'title', 'filePath', 'validFrom', 'validUntil', 'issuedBy', 'notes', 'isActive', 'createdAt']), safetyDocuments.id)
      const params = req.query as unknown as ListDocumentsParams
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20

      const conditions: SQL[] = [eq(safetyDocuments.isActive, true)]
      if (params.type) conditions.push(eq(safetyDocuments.docType, params.type))
      if (params.search) {
        const term = `%${params.search}%`
        const cond = or(
          ilike(safetyDocuments.title, term),
          ilike(safetyDocuments.docNo, term),
          ilike(safetyDocuments.issuedBy, term),
        )
        if (cond) conditions.push(cond)
      }
      const where = tq.whereWith(and(...conditions))

      const [docs, [{ total }]] = await Promise.all([
        db
          .select(documentColumns)
          .from(safetyDocuments)
          .where(where)
          .orderBy(...tq.orderBy(desc(safetyDocuments.createdAt)))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        // Count the same (active + filtered) set the page lists
        db.select({ total: count() }).from(safetyDocuments).where(where),
      ])

      const now = new Date()
      paginated(res, docs.map(d => withExpiry(d, now)), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [doc] = await db.select(documentColumns).from(safetyDocuments).where(eq(safetyDocuments.id, req.params.id)).limit(1)
      if (!doc) throw new AppError('Safety document not found', 404)
      success(res, withExpiry(doc))
    } catch (err) { next(err) }
  },

  // Handles both JSON and multipart (optional `file`) bodies
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: DocumentInput = { ...req.body, filePath: req.file?.path ?? null }
      const [doc] = await db.insert(safetyDocuments).values(data).returning(documentColumns)
      success(res, withExpiry(doc), req.file ? 'Safety document uploaded' : 'Safety document created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: Partial<DocumentInput> = {
        ...req.body,
        ...(req.file && { filePath: req.file.path }),
      }
      const [doc] = await db.update(safetyDocuments).set(data).where(eq(safetyDocuments.id, req.params.id)).returning(documentColumns)
      if (!doc) throw new AppError('Safety document not found', 404)
      success(res, withExpiry(doc), 'Safety document updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [doc] = await db
        .update(safetyDocuments)
        .set({ isActive: false })
        .where(eq(safetyDocuments.id, req.params.id))
        .returning({ id: safetyDocuments.id })
      if (!doc) throw new AppError('Safety document not found', 404)
      success(res, null, 'Safety document deleted')
    } catch (err) { next(err) }
  },

  /** Active documents expiring within `days` (default 90, matching the register's warning banner). */
  getExpiring: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { days = 90 } = req.query as { days?: number }
      const now = new Date()
      const docs = await db
        .select(documentColumns)
        .from(safetyDocuments)
        .where(and(
          eq(safetyDocuments.isActive, true),
          lte(safetyDocuments.validUntil, new Date(now.getTime() + days * DAY_MS)),
          gte(safetyDocuments.validUntil, now),
        ))
        .orderBy(safetyDocuments.validUntil)
      success(res, docs.map(d => withExpiry(d, now)))
    } catch (err) { next(err) }
  },
}
