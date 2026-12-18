// Reads a model revision's saved edits (company database only, through `db`). Kept apart from the service so the CAM
// code maker can read them without importing the code that reads the model file.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { camModelEdits } from '@/db/schema'
import { assemblyChoiceSchema, saveEditsSchema, type AssemblyChoice } from './camModelEdits.validation'
import { NO_EDITS, type ModelEdits } from './modelEdits'

/** The saved edits of one revision; none, or a document that no longer passes the rules, is no edits at all */
export async function loadEdits(revId: string): Promise<ModelEdits & { updatedAt: Date | null }> {
  const [row] = await db.select().from(camModelEdits).where(eq(camModelEdits.revisionId, revId)).limit(1)
  if (!row) return { ...NO_EDITS, updatedAt: null }
  const parsed = saveEditsSchema.safeParse({ stock: row.stock ?? null, features: row.features, fixtures: row.fixtures, assembly: row.assembly ?? null })
  return parsed.success ? { ...parsed.data, updatedAt: row.updatedAt } : { ...NO_EDITS, updatedAt: row.updatedAt }
}

/** Which body of an assembly file is the part, and which are fixtures, as saved for this revision (null: none chosen) */
export async function loadAssemblyChoice(revId: string): Promise<AssemblyChoice | null> {
  const [row] = await db.select({ assembly: camModelEdits.assembly }).from(camModelEdits).where(eq(camModelEdits.revisionId, revId)).limit(1)
  const parsed = assemblyChoiceSchema.safeParse(row?.assembly)
  return parsed.success ? parsed.data : null
}
