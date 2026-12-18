// Saved By-hand operation lists: per 3D model revision, copied to similar parts and shared as templates.
import { and, asc, desc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { camOperationLists, drawingRevisions, drawings } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { readModel } from './cam.service'
import { findFeatures } from './features'
import { latheHandSchema, manualSchema } from './cam.validation'
import { DEFAULT_TOLERANCE, describeFeatures, mapLatheList, mapVmcList, type FeatureDesc } from './listMapping'

type Kind = 'VMC' | 'LATHE'
const columns = {
  id: camOperationLists.id, revisionId: camOperationLists.revisionId, name: camOperationLists.name, kind: camOperationLists.kind,
  isTemplate: camOperationLists.isTemplate, family: camOperationLists.family, itemCategory: camOperationLists.itemCategory,
  notes: camOperationLists.notes, updatedAt: camOperationLists.updatedAt,
}

async function one(id: string) {
  const [row] = await db.select().from(camOperationLists).where(eq(camOperationLists.id, id))
  if (!row) throw new AppError('That saved list was not found. It may have been deleted: reload the lists.', 404)
  return row
}

async function assertRevision(revId: string) {
  const [r] = await db.select({ id: drawingRevisions.id }).from(drawingRevisions).where(eq(drawingRevisions.id, revId))
  if (!r) throw new AppError('That model was not found.', 404)
}

/** What the holes and pockets of a model look like now, to be saved with a VMC list */
async function snapshot(revId: string, kind: Kind): Promise<FeatureDesc[]> {
  if (kind === 'LATHE') return []
  const { solid, explain } = await readModel(revId)
  return describeFeatures(explain(() => findFeatures(solid)))
}

const dupName = (e: unknown): never => {
  if ((e as { code?: string; cause?: { code?: string } }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505')
    throw new AppError('This model already has a list with that name. Use another name.', 409)
  throw e
}

export const listsOfModel = (revId: string) =>
  db.select(columns).from(camOperationLists).where(eq(camOperationLists.revisionId, revId)).orderBy(desc(camOperationLists.updatedAt)).limit(200)

export async function listTemplates(q: { family?: string; itemCategory?: string; kind?: Kind }) {
  return db.select({ ...columns, model: drawings.drawingNo, revision: drawingRevisions.revision }).from(camOperationLists)
    .innerJoin(drawingRevisions, eq(drawingRevisions.id, camOperationLists.revisionId))
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(and(eq(camOperationLists.isTemplate, true), q.kind ? eq(camOperationLists.kind, q.kind) : undefined,
      q.family ? eq(camOperationLists.family, q.family) : undefined, q.itemCategory ? eq(camOperationLists.itemCategory, q.itemCategory) : undefined))
    .orderBy(asc(camOperationLists.family), asc(camOperationLists.name)).limit(200)
}

export async function getList(id: string) { return one(id) }

export async function createList(body: { revId: string; kind: Kind; name: string; payload: unknown; notes?: string | null; isTemplate?: boolean; family?: string | null; itemCategory?: string | null }, userId: string) {
  await assertRevision(body.revId)
  const features = await snapshot(body.revId, body.kind)
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(camOperationLists).values({
        revisionId: body.revId, name: body.name, kind: body.kind, payload: body.payload, features, notes: body.notes ?? null,
        isTemplate: !!body.isTemplate, family: body.family ?? null, itemCategory: body.itemCategory ?? null, createdBy: userId, updatedBy: userId,
      }).returning(columns)
      await writeAudit(tx, { userId, action: 'CREATE', entityType: 'cam_operation_list', entityId: row.id, newValues: { name: body.name, kind: body.kind, revisionId: body.revId, isTemplate: !!body.isTemplate } })
      return row
    })
  } catch (e) { return dupName(e) }
}

export async function updateList(id: string, body: { name?: string; notes?: string | null; isTemplate?: boolean; family?: string | null; itemCategory?: string | null; payload?: unknown }, userId: string) {
  const before = await one(id)
  const set: Partial<typeof camOperationLists.$inferInsert> = { updatedAt: new Date(), updatedBy: userId }
  if (body.name !== undefined) set.name = body.name
  if (body.notes !== undefined) set.notes = body.notes
  if (body.family !== undefined) set.family = body.family
  if (body.itemCategory !== undefined) set.itemCategory = body.itemCategory
  if (body.isTemplate !== undefined) set.isTemplate = body.isTemplate
  if (body.payload !== undefined) {
    const parsed = (before.kind === 'VMC' ? manualSchema : latheHandSchema).safeParse(body.payload)
    if (!parsed.success) throw new AppError(`The operations are not valid: ${parsed.error.issues[0]?.message ?? 'check the list'}`, 422)
    set.payload = parsed.data
    set.features = await snapshot(before.revisionId, before.kind)
  }
  const template = set.isTemplate ?? before.isTemplate, family = set.family === undefined ? before.family : set.family
  if (template && !family) throw new AppError('Give the part family a template belongs to.', 422)
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.update(camOperationLists).set(set).where(eq(camOperationLists.id, id)).returning(columns)
      await writeAudit(tx, { userId, action: 'UPDATE', entityType: 'cam_operation_list', entityId: id,
        oldValues: { name: before.name, isTemplate: before.isTemplate, family: before.family }, newValues: { name: row.name, isTemplate: row.isTemplate, family: row.family, payloadChanged: body.payload !== undefined } })
      return row
    })
  } catch (e) { return dupName(e) }
}

/** A saved list is the user's own work, not master data: it is deleted for real, with an audit entry */
export async function deleteList(id: string, userId: string) {
  const before = await one(id)
  await db.transaction(async (tx) => {
    await tx.delete(camOperationLists).where(eq(camOperationLists.id, id))
    await writeAudit(tx, { userId, action: 'DELETE', entityType: 'cam_operation_list', entityId: id, oldValues: { name: before.name, kind: before.kind, revisionId: before.revisionId } })
  })
  return { id }
}

/**
 * A saved list on another model (or a template). Always returns the mapped list and what could not be mapped;
 * it is saved on the target only when a name is given.
 */
export async function copyList(id: string, body: { targetRevId: string; name?: string; position?: number; size?: number }, userId: string) {
  const src = await one(id)
  await assertRevision(body.targetRevId)
  const tol = { ...DEFAULT_TOLERANCE, ...(body.position !== undefined ? { position: body.position } : {}), ...(body.size !== undefined ? { size: body.size, depth: body.size } : {}) }
  const mapped = src.kind === 'VMC'
    ? mapVmcList(src.payload as never, src.features as FeatureDesc[], await snapshot(body.targetRevId, 'VMC'), tol)
    : mapLatheList(src.payload)
  // The mapped list must still be one the code maker accepts
  const parsed = (src.kind === 'VMC' ? manualSchema : latheHandSchema).safeParse(mapped.payload)
  const operations = (mapped.payload as { operations?: unknown[] }).operations
  if (src.kind === 'VMC' && !operations?.length) return { kind: src.kind, payload: null, report: mapped.report, saved: null, message: 'No operation could be mapped to this model, so there is nothing to copy.' }
  if (!parsed.success) throw new AppError(`The mapped list is not valid: ${parsed.error.issues[0]?.message ?? 'check it'}`, 422)
  let saved = null
  if (body.name) {
    saved = await createList({ revId: body.targetRevId, kind: src.kind, name: body.name, payload: parsed.data, notes: `Copied from "${src.name}"` }, userId)
    await db.transaction(async tx => writeAudit(tx, { userId, action: 'COPY', entityType: 'cam_operation_list', entityId: saved!.id, newValues: { from: id, unmapped: mapped.report.unmapped.length } }))
  }
  return { kind: src.kind, payload: parsed.data, report: mapped.report, saved, message: null }
}
