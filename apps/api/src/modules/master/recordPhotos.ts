// Photos of tools, cutting inserts and vendors (record_photos): several per record, one MAIN. Tools and inserts also
// keep the main photo's path on their row (image_url) — the lists, pickers and the shop floor show that one.
// Routes: /master/photos/:entity/:id  (entity = tool | insert | vendor). Items keep their photos among their
// documents (item.controller / ItemPhotos).
import path from 'path'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { cuttingInserts, gauges, recordPhotos, tools, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { requirePermission } from '@/middleware/rbac'
import { success } from '@/utils/response'
import { removeFile } from '@/modules/admin/operatorAvatar'
import type { Db } from '@/modules/engineering/drawingLinks'

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp']
/** Largest photo accepted (records and item photos): the screens say "up to 10 MB each" */
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024
const MAX_BYTES = PHOTO_MAX_BYTES

type EntityKey = 'tool' | 'insert' | 'vendor' | 'gauge'
const ENTITIES = {
  tool: { type: 'TOOL', table: tools, label: 'Tool', edit: 'tools.edit' },
  insert: { type: 'INSERT', table: cuttingInserts, label: 'Cutting insert', edit: 'tools.edit' },
  gauge: { type: 'GAUGE', table: gauges, label: 'Instrument', edit: 'gauges.edit' },
  vendor: { type: 'VENDOR', table: vendors, label: 'Vendor', edit: 'vendors.edit' },
} as const

export const photoParams = z.object({ entity: z.enum(['tool', 'insert', 'vendor', 'gauge']), id: z.string().uuid() })
export const photoIdParams = photoParams.extend({ photoId: z.string().uuid() })

/** Changing photos needs the record's edit permission */
export const requirePhotoEdit = (req: Request, res: Response, next: NextFunction) =>
  requirePermission(ENTITIES[req.params.entity as EntityKey].edit)(req, res, next)

const cols = { id: recordPhotos.id, filePath: recordPhotos.filePath, fileName: recordPhotos.fileName, isMain: recordPhotos.isMain, createdAt: recordPhotos.createdAt }
const of = (e: EntityKey, id: string) => and(eq(recordPhotos.entityType, ENTITIES[e].type), eq(recordPhotos.entityId, id))

/** Main first, then newest */
export const listPhotos = (e: EntityKey, id: string, tx: Db = db) =>
  tx.select(cols).from(recordPhotos).where(of(e, id)).orderBy(desc(recordPhotos.isMain), desc(recordPhotos.createdAt))

const assertRecord = async (e: EntityKey, id: string) => {
  const t = ENTITIES[e].table
  const [row] = await db.select({ id: t.id }).from(t).where(eq(t.id, id)).limit(1)
  if (!row) throw new AppError(`${ENTITIES[e].label} not found`, 404)
}

/** Exactly one main photo when there are any; tools / inserts carry its path on their row */
const settleMain = async (tx: Db, e: EntityKey, id: string) => {
  const photos = await listPhotos(e, id, tx)
  const main = photos.find(p => p.isMain) ?? photos[0] ?? null
  if (main && !main.isMain) await tx.update(recordPhotos).set({ isMain: true }).where(eq(recordPhotos.id, main.id))
  if (e === 'tool') await tx.update(tools).set({ imageUrl: main?.filePath ?? null }).where(eq(tools.id, id))
  if (e === 'insert') await tx.update(cuttingInserts).set({ imageUrl: main?.filePath ?? null }).where(eq(cuttingInserts.id, id))
  if (e === 'gauge') await tx.update(gauges).set({ imageUrl: main?.filePath ?? null }).where(eq(gauges.id, id))
}

/** Every photo of a record removed with it (permanent delete); returns the files to delete afterwards */
export const deleteRecordPhotos = async (tx: Db, e: EntityKey, id: string) => {
  const rows = await tx.delete(recordPhotos).where(of(e, id)).returning({ filePath: recordPhotos.filePath })
  return rows.map(r => r.filePath)
}

export const recordPhotoController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listPhotos(req.params.entity as EntityKey, req.params.id)) } catch (err) { next(err) }
  },

  /** One picture per request (the screen sends several one after another); the first one becomes the main photo */
  add: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const e = req.params.entity as EntityKey
      const file = req.file
      if (!file) throw new AppError('Choose a picture to upload', 422)
      if (!IMAGE_EXTS.includes(path.extname(file.originalname).toLowerCase())) throw new AppError('Use a JPG, PNG or WebP picture', 415)
      if (file.size > MAX_BYTES) throw new AppError('The picture is too big — use one under 10 MB', 413)
      await assertRecord(e, req.params.id)
      const [row] = await db.transaction(async (tx) => {
        const r = await tx.insert(recordPhotos).values({
          entityType: ENTITIES[e].type, entityId: req.params.id,
          filePath: file.path.replace(/\\/g, '/'), fileName: file.originalname.slice(0, 255),
        }).returning(cols)
        await settleMain(tx, e, req.params.id)
        return r
      })
      success(res, row, 'Photo added', 201)
    } catch (err) {
      // A refused file is not kept: the upload middleware deletes it on an error answer
      next(err)
    }
  },

  setMain: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const e = req.params.entity as EntityKey
      await db.transaction(async (tx) => {
        const [p] = await tx.select({ id: recordPhotos.id }).from(recordPhotos)
          .where(and(of(e, req.params.id), eq(recordPhotos.id, req.params.photoId))).limit(1)
        if (!p) throw new AppError('Photo not found', 404)
        await tx.update(recordPhotos).set({ isMain: false }).where(of(e, req.params.id))
        await tx.update(recordPhotos).set({ isMain: true }).where(eq(recordPhotos.id, p.id))
        await settleMain(tx, e, req.params.id)
      })
      success(res, await listPhotos(e, req.params.id), 'Main photo set')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const e = req.params.entity as EntityKey
      const gone = await db.transaction(async (tx) => {
        const [r] = await tx.delete(recordPhotos)
          .where(and(of(e, req.params.id), eq(recordPhotos.id, req.params.photoId))).returning({ filePath: recordPhotos.filePath })
        if (!r) throw new AppError('Photo not found', 404)
        // The next photo becomes main when the main one goes
        await settleMain(tx, e, req.params.id)
        return r
      })
      await removeFile(gone.filePath)
      success(res, await listPhotos(e, req.params.id), 'Photo removed')
    } catch (err) { next(err) }
  },
}
