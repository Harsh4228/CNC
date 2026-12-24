import { Request, Response, NextFunction } from 'express'
import { and, desc, eq } from 'drizzle-orm'
import { deleteTrackedFile } from '@/platform/uploads'
import { db } from '@/config/database'
import { itemDocuments, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { PHOTO_MAX_BYTES } from '@/modules/master/recordPhotos'

// Item → Drawings → Other documents: files that belong to the part but are not drawings (material test certificate,
// packing standard, customer specification, PO terms…) — a name, an optional reference, the file and notes.

/** Image files (photos of the part) among the documents */
export const isImagePath = (p: string | null | undefined) => /\.(jpe?g|png|webp|gif)$/i.test(p ?? '')

const cols = {
  id: itemDocuments.id, itemId: itemDocuments.itemId, name: itemDocuments.name, refNo: itemDocuments.refNo,
  filePath: itemDocuments.filePath, fileName: itemDocuments.fileName, notes: itemDocuments.notes, isMain: itemDocuments.isMain,
  uploadedBy: itemDocuments.uploadedBy, createdAt: itemDocuments.createdAt,
}

export const itemDocumentController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select(cols).from(itemDocuments)
        // The main photo first, then newest first
        .where(eq(itemDocuments.itemId, req.params.id)).orderBy(desc(itemDocuments.isMain), desc(itemDocuments.createdAt))
      success(res, rows)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) throw new AppError('Attach the document file', 400)
      // A photo of the part follows the same limit as every other photo (other documents may be up to 50 MB)
      if (isImagePath(req.file.path) && req.file.size > PHOTO_MAX_BYTES) throw new AppError('The picture is too big — use one under 10 MB', 413)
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

  /** Makes this photo the item's main one (shown in lists and beside the name); the others stop being main. */
  setMain: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [doc] = await db.select({ id: itemDocuments.id, filePath: itemDocuments.filePath }).from(itemDocuments)
        .where(and(eq(itemDocuments.id, req.params.docId), eq(itemDocuments.itemId, req.params.id))).limit(1)
      if (!doc) throw new AppError('Document not found', 404)
      if (!isImagePath(doc.filePath)) throw new AppError('Only a photo can be the main picture', 400)
      await db.transaction(async tx => {
        await tx.update(itemDocuments).set({ isMain: false }).where(and(eq(itemDocuments.itemId, req.params.id), eq(itemDocuments.isMain, true)))
        await tx.update(itemDocuments).set({ isMain: true }).where(eq(itemDocuments.id, doc.id))
      })
      success(res, null, 'Main photo set')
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
