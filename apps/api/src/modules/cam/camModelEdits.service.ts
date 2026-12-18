// The model editor: the stock, added features and fixtures saved per drawing revision. An overlay: the customer's model
// file is only read, never written. Saving replaces the whole document (one row per revision), so a list can be edited,
// reordered and deleted in the screen and sent once.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { camModelEdits } from '@/db/schema'
import { writeAudit } from '@/services/auditLog'
import { partWithEdits, readModel } from './cam.service'
import { loadEdits } from './camModelEdits.store'
import type { ModelEditsInput } from './camModelEdits.validation'
import { editsView } from './modelEdits'

/** What the screen needs to draw and edit: the saved document, what it resolves to, and the part's size for defaults */
export async function getEdits(revId: string) {
  const { solid, explain } = await readModel(revId)
  const { part, base, edits, added, notes } = await partWithEdits(revId, solid, explain)
  const { updatedAt, ...doc } = edits
  return {
    ...doc, updatedAt,
    resolved: editsView(base, edits, added, notes),
    part: { turned: part.turned, length: part.length, zMin: part.zMin, zMax: part.zMax, maxDia: part.maxDia, extent: part.extent, modelHoles: base.holes.length, modelPockets: base.pockets.length },
  }
}

export async function saveEdits(revId: string, body: ModelEditsInput, userId: string) {
  await readModel(revId) // a plain 404 / 422 when there is no readable model
  const before = await loadEdits(revId)
  // `assembly` is only written when the request carries it: the model editor's save leaves the chosen part alone
  const values = { stock: body.stock, features: body.features, fixtures: body.fixtures, ...(body.assembly !== undefined && { assembly: body.assembly }), updatedBy: userId, updatedAt: new Date() }
  await db.transaction(async (tx) => {
    await tx.insert(camModelEdits).values({ revisionId: revId, ...values }).onConflictDoUpdate({ target: camModelEdits.revisionId, set: values })
    await writeAudit(tx, {
      userId, action: before.updatedAt ? 'UPDATE' : 'CREATE', entityType: 'cam_model_edits', entityId: revId,
      oldValues: { stock: before.stock?.shape ?? null, features: before.features.length, fixtures: before.fixtures.length },
      newValues: { stock: body.stock?.shape ?? null, features: body.features.length, fixtures: body.fixtures.length },
    })
  })
  return getEdits(revId)
}

export async function clearEdits(revId: string, userId: string) {
  const before = await loadEdits(revId)
  await db.transaction(async (tx) => {
    // The chosen part of an assembly stays: it is not a model edit
    if (before.assembly) await tx.update(camModelEdits).set({ stock: null, features: [], fixtures: [], updatedBy: userId, updatedAt: new Date() }).where(eq(camModelEdits.revisionId, revId))
    else await tx.delete(camModelEdits).where(eq(camModelEdits.revisionId, revId))
    await writeAudit(tx, { userId, action: 'DELETE', entityType: 'cam_model_edits', entityId: revId, oldValues: { stock: before.stock?.shape ?? null, features: before.features.length, fixtures: before.fixtures.length } })
  })
  return getEdits(revId)
}
