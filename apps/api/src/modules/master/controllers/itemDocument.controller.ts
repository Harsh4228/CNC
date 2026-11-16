import { Request, Response, NextFunction } from 'express'
import { and, desc, eq } from 'drizzle-orm'
import { deleteTrackedFile } from '@/platform/uploads'
import { db } from '@/config/database'
import { itemDocuments, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'

// Item → Drawings → Other documents: files that belong to the part but are not drawings (material test certificate,
// packing standard, customer specification, PO terms…) — a name, an optional reference, the file and notes.

const cols = {
  id: itemDocuments.id, itemId: itemDocuments.itemId, name: itemDocuments.name, refNo: itemDocuments.refNo,
  filePath: itemDocuments.filePath, fileName: itemDocuments.fileName, notes: itemDocuments.notes,
  uploadedBy: itemDocuments.uploadedBy, createdAt: itemDocuments.createdAt,
}

export const itemDocumentController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select(cols).from(itemDocuments)
        .where(eq(itemDocuments.itemId, req.params.id)).orderBy(desc(itemDocuments.createdAt))
      success(res, rows)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the document file', 400)
      const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, req.params.id)).limit(1)
      if (!item) throw new AppError('Item not found', 404)
      const { name, refNo, notes } = req.body as { name: string; refNo?: string | null; notes?: string | null }
      const [doc] = await db.insert(itemDocuments).values({
        itemId: item.id, name, refNo: refNo ?? null, notes: notes ?? null,
        filePath: req.file.path, fileName: req.file.originalname.slice(0, 255), uploadedBy: req.user?.userId ?? null,
      }).returning(cols)
      success(res, doc, 'Document added', 201)
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [doc] = await db.delete(itemDocuments)
        .where(and(eq(itemDocuments.id, req.params.docId), eq(itemDocuments.itemId, req.params.id)))
        .returning({ filePath: itemDocuments.filePath })
      if (!doc) throw new AppError('Document not found', 404)
      deleteTrackedFile(doc.filePath).catch(() => { /* already logged inside */ })
      success(res, null, 'Document removed')
    } catch (err) { next(err) }
  },
}
