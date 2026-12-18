// Assembly files (STEP with several bodies): which body is the part and which are fixtures, saved per drawing revision in the
// model editor's overlay row (cam_model_edits.assembly). The model file is only read. Every program, list and view reads the
// part through readModel(), which uses this choice.
import { db } from '@/config/database'
import { camModelEdits } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { writeAudit } from '@/services/auditLog'
import { readModel } from './cam.service'
import { loadAssemblyChoice } from './camModelEdits.store'
import type { AssemblyChoice } from './camModelEdits.validation'

/** The bodies of the file with their names, sizes and boxes, the saved choice, and what the file is made of */
export async function getAssembly(revId: string, look?: Partial<AssemblyChoice>) {
  const saved = await loadAssemblyChoice(revId)
  const { solid, format } = await readModel(revId, look)
  return {
    format,
    // A file with one body has no assembly: nothing to choose
    assembly: solid.assembly ?? null,
    saved,
    part: { faces: solid.faces.length, note: solid.unitNote },
  }
}

export async function saveAssembly(revId: string, body: AssemblyChoice, userId: string) {
  // The choice must name bodies that are in the file (a plain 422 when not); a file without bodies to choose takes no choice
  const { solid } = await readModel(revId, body)
  if (!solid.assembly && (body.occurrence || body.fixtures.length)) throw new AppError('This model is one body: there is no part to choose.', 422)
  const before = await loadAssemblyChoice(revId)
  const value = body.occurrence || body.fixtures.length ? body : null
  await db.transaction(async (tx) => {
    await tx.insert(camModelEdits).values({ revisionId: revId, assembly: value, updatedBy: userId })
      .onConflictDoUpdate({ target: camModelEdits.revisionId, set: { assembly: value, updatedBy: userId, updatedAt: new Date() } })
    await writeAudit(tx, {
      userId, action: before ? 'UPDATE' : 'CREATE', entityType: 'cam_assembly_choice', entityId: revId,
      oldValues: before ?? null, newValues: value ?? null,
    })
  })
  return getAssembly(revId)
}
