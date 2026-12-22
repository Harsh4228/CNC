// The CAD modeller's saved parts. Pure storage: the geometry is built in the browser (kernel in a Web Worker), and the
// STEP file it makes goes in through the ordinary model upload, so nothing here touches CAM or the routing.
import { desc, eq } from 'drizzle-orm'
import type { Request, Response, NextFunction } from 'express'
import { db } from '@/config/database'
import { cadModels } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import type { CadModelInput } from './cadModel.validation'

const find = async (id: string) => {
  const [row] = await db.select().from(cadModels).where(eq(cadModels.id, id)).limit(1)
  if (!row) throw new AppError('This model was not found.', 404)
  return row
}

export async function listModels(itemId?: string) {
  const q = db.select({
    id: cadModels.id, name: cadModels.name, itemId: cadModels.itemId, stepRevisionId: cadModels.stepRevisionId,
    stepMadeAt: cadModels.stepMadeAt, updatedAt: cadModels.updatedAt,
  }).from(cadModels)
  return (itemId ? q.where(eq(cadModels.itemId, itemId)) : q).orderBy(desc(cadModels.updatedAt)).limit(200)
}

export async function createModel(input: CadModelInput, userId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(cadModels).values({ name: input.name, itemId: input.itemId ?? null, doc: input.doc, createdBy: userId, updatedBy: userId }).returning()
    await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cad_model', entityId: row.id, newValues: { name: row.name, features: input.doc.features.length } })
    return row
  })
}

export async function saveModel(id: string, input: CadModelInput, userId: string) {
  const before = await find(id)
  return db.transaction(async (tx) => {
    const [row] = await tx.update(cadModels).set({ name: input.name, itemId: input.itemId ?? null, doc: input.doc, updatedBy: userId, updatedAt: new Date() }).where(eq(cadModels.id, id)).returning()
    await writeAudit(tx, {
      userId, action: 'UPDATE', entityType: 'cad_model', entityId: id,
      oldValues: { name: before.name, features: ((before.doc as { features?: unknown[] }).features ?? []).length },
      newValues: { name: row.name, features: input.doc.features.length },
    })
    return row
  })
}

export async function markStepMade(id: string, revisionId: string, userId: string) {
  await find(id)
  const [row] = await db.update(cadModels).set({ stepRevisionId: revisionId, stepMadeAt: new Date(), updatedBy: userId }).where(eq(cadModels.id, id)).returning()
  return row
}

export async function deleteModel(id: string, userId: string) {
  const before = await find(id)
  await db.transaction(async (tx) => {
    await tx.delete(cadModels).where(eq(cadModels.id, id))
    await writeAudit(tx, { userId, action: 'DELETE', entityType: 'cad_model', entityId: id, oldValues: { name: before.name, itemId: before.itemId } })
  })
}

export const cadModelController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listModels((req.query as { itemId?: string }).itemId)) } catch (err) { next(err) }
  },
  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await find(req.params.id as string)) } catch (err) { next(err) }
  },
  create: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await createModel(req.body, req.user!.userId), 'Model saved', 201) } catch (err) { next(err) }
  },
  save: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await saveModel(req.params.id as string, req.body, req.user!.userId), 'Model saved') } catch (err) { next(err) }
  },
  stepMade: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await markStepMade(req.params.id as string, req.body.revisionId, req.user!.userId)) } catch (err) { next(err) }
  },
  remove: async (req: Request, res: Response, next: NextFunction) => {
    try { await deleteModel(req.params.id as string, req.user!.userId); success(res, null, 'Model deleted') } catch (err) { next(err) }
  },
}
