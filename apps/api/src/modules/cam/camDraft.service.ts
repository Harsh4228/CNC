// The item's CAM workspace draft — GET / PUT / DELETE /cam/items/:itemId/draft.
// One draft per item, kept on the server so the work survives another browser or PC. Saving is an upsert; the draft
// never changes the item, its routing or its programs. Sending operations to the routing goes through
// POST /cam/models/:revId/route, which calls markDraftSent.
import type { Request, Response, NextFunction } from 'express'
import { and, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { items, itemWorkspaceDrafts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import type { WorkspaceDraftInput } from './camDraft.validation'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const draftColumns = {
  id: itemWorkspaceDrafts.id, mode: itemWorkspaceDrafts.mode, revisionId: itemWorkspaceDrafts.revisionId, step: itemWorkspaceDrafts.step,
  state: itemWorkspaceDrafts.state, notes: itemWorkspaceDrafts.notes, sentToRoutingAt: itemWorkspaceDrafts.sentToRoutingAt,
  sentOperationCount: itemWorkspaceDrafts.sentOperationCount, updatedAt: itemWorkspaceDrafts.updatedAt,
}

export const getDraft = async (itemId: string) => {
  const [draft] = await db.select(draftColumns).from(itemWorkspaceDrafts).where(eq(itemWorkspaceDrafts.itemId, itemId)).limit(1)
  return draft ?? null
}

export const saveDraft = async (itemId: string, userId: string, input: WorkspaceDraftInput) => {
  const [item] = await db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  const values = { mode: input.mode, revisionId: input.revisionId ?? null, step: input.step ?? null, state: input.state, notes: input.notes ?? null, updatedBy: userId, updatedAt: new Date() }
  const [draft] = await db.insert(itemWorkspaceDrafts).values({ itemId, ...values })
    .onConflictDoUpdate({ target: itemWorkspaceDrafts.itemId, set: values })
    .returning(draftColumns)
  return draft
}

/** Throws the draft away (the screen asks first). The audit entry keeps what was lost, in short. */
export const clearDraft = async (itemId: string, userId: string) => {
  await db.transaction(async (tx) => {
    const [before] = await tx.delete(itemWorkspaceDrafts).where(eq(itemWorkspaceDrafts.itemId, itemId))
      .returning({ mode: itemWorkspaceDrafts.mode, step: itemWorkspaceDrafts.step, state: itemWorkspaceDrafts.state })
    if (!before) throw new AppError('There is no draft to discard', 404)
    const operations = (before.state as { operations?: unknown[] }).operations
    await writeAudit(tx, {
      userId, action: 'DELETE', entityType: 'item_workspace_draft', entityId: itemId,
      oldValues: { mode: before.mode, step: before.step, operations: Array.isArray(operations) ? operations.length : 0 },
    })
  })
}

/** The operations of the draft made on this model were added to the item's routing (called inside that transaction). */
export const markDraftSent = async (tx: Tx, itemId: string, revisionId: string, operationCount: number) => {
  await tx.update(itemWorkspaceDrafts).set({ sentToRoutingAt: new Date(), sentOperationCount: operationCount })
    .where(and(eq(itemWorkspaceDrafts.itemId, itemId), eq(itemWorkspaceDrafts.revisionId, revisionId)))
}

export const camDraftController = {
  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await getDraft(req.params.itemId)) } catch (err) { next(err) }
  },
  save: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await saveDraft(req.params.itemId, req.user!.userId, req.body), 'Draft saved') } catch (err) { next(err) }
  },
  clear: async (req: Request, res: Response, next: NextFunction) => {
    try { await clearDraft(req.params.itemId, req.user!.userId); success(res, null, 'Draft discarded') } catch (err) { next(err) }
  },
}
