import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, desc, and, count } from 'drizzle-orm'
import { db } from '@/config/database'
import { ppapDocuments, items, customers } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { ppapColumns, type ListPpapParams, type CreatePpapData, type UpdatePpapData } from '../engineering.types'
import { q } from '../engineering.helpers'

export const ppapController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(ppapDocuments, ['id', 'itemId', 'customerId', 'docType', 'filePath', 'status', 'submittedAt', 'approvedAt', 'notes']), ppapDocuments.id)
      const params = q<ListPpapParams>(req)
      const page = params.page ?? 1
      const pageSize = params.pageSize ?? 20
      const offset = (page - 1) * pageSize

      const conditions = []
      if (params.itemId) conditions.push(eq(ppapDocuments.itemId, params.itemId))
      if (params.customerId) conditions.push(eq(ppapDocuments.customerId, params.customerId))
      if (params.status) conditions.push(eq(ppapDocuments.status, params.status))

      const rows = await db
        .select({
          id: ppapDocuments.id,
          itemId: ppapDocuments.itemId,
          customerId: ppapDocuments.customerId,
          docType: ppapDocuments.docType,
          filePath: ppapDocuments.filePath,
          status: ppapDocuments.status,
          submittedAt: ppapDocuments.submittedAt,
          approvedAt: ppapDocuments.approvedAt,
          notes: ppapDocuments.notes,
          itemName: items.name,
          itemCode: items.code,
          customerName: customers.name,
          customerCode: customers.code,
        })
        .from(ppapDocuments)
        .leftJoin(items, eq(ppapDocuments.itemId, items.id))
        .leftJoin(customers, eq(ppapDocuments.customerId, customers.id))
        .where(tq.whereWith(conditions.length ? and(...conditions) : undefined))
        .orderBy(...tq.orderBy(desc(ppapDocuments.id)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db
        .select({ total: count() })
        .from(ppapDocuments)
        .where(tq.whereWith(conditions.length ? and(...conditions) : undefined))

      const result = rows.map(r => ({
        id: r.id,
        itemId: r.itemId,
        customerId: r.customerId,
        docType: r.docType,
        filePath: r.filePath,
        status: r.status,
        submittedAt: r.submittedAt,
        approvedAt: r.approvedAt,
        notes: r.notes,
        item: { name: r.itemName, code: r.itemCode },
        customer: { name: r.customerName, code: r.customerCode },
      }))

      success(res, { items: result, total: Number(total), page, pageSize })
    } catch (err) { next(err) }
  },

  /** multipart, file optional */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as CreatePpapData
      const filePath = req.file?.path
      const status = data.status ?? 'PENDING'
      const [doc] = await db.insert(ppapDocuments).values({
        itemId: data.itemId,
        customerId: data.customerId,
        docType: data.docType,
        notes: data.notes ?? null,
        filePath: filePath ?? null,
        status,
        submittedAt: (status === 'SUBMITTED' || status === 'APPROVED' || status === 'REJECTED') ? new Date() : null,
      }).returning(ppapColumns)
      success(res, doc, 'PPAP document created', 201)
    } catch (err) { next(err) }
  },

  /** multipart (file re-upload) or JSON (status change) */
  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as UpdatePpapData
      const filePath = req.file?.path
      const updates: Partial<typeof ppapDocuments.$inferInsert> = { ...data }
      if (filePath) updates.filePath = filePath
      if (data.status === 'SUBMITTED') updates.submittedAt = new Date()
      if (data.status === 'APPROVED') updates.approvedAt = new Date()
      if (Object.keys(updates).length === 0) throw new AppError('Nothing to update', 400)

      const [doc] = await db.update(ppapDocuments).set(updates).where(eq(ppapDocuments.id, id)).returning(ppapColumns)
      if (!doc) throw new AppError('PPAP document not found', 404)
      success(res, doc, 'PPAP document updated')
    } catch (err) { next(err) }
  },
}
