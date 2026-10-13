import { db } from '../config/database'
import { numberSequences } from '../db/schema'
import { eq, sql } from 'drizzle-orm'
import { DEFAULT_SEQUENCES } from './sequenceDefaults'

/** A transaction handle or the db itself */
type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Next number of a sequence. Pass the transaction (`tx`) when the number belongs to rows written in it: the
 * increment then rolls back with the transaction. Without a tx the same single-statement upsert runs on its
 * own, so it is atomic too — concurrent callers never get the same number.
 *
 * Inside a transaction always pass its `tx`: calling without it there takes a second pool connection while the
 * transaction holds the first (enough of those at once and the pool deadlocks).
 */
export const generateNumber = async (entityType: string, tx?: Db): Promise<string> =>
  nextAtomic(tx ?? db, entityType)

/** Atomic increment (insert on first use) — one INSERT … ON CONFLICT DO UPDATE … RETURNING statement. */
const nextAtomic = async (tx: Db, entityType: string): Promise<string> => {
  const year = new Date().getFullYear().toString().slice(-2)
  const defaults = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
  const [row] = await tx
    .insert(numberSequences)
    .values({ entityType, prefix: defaults.prefix, lastNumber: 1, padLength: defaults.padLength })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ prefix: numberSequences.prefix, lastNumber: numberSequences.lastNumber, padLength: numberSequences.padLength })
  return `${row.prefix}-${year}-${String(row.lastNumber).padStart(row.padLength, '0')}`
}

export const initializeSequences = async (): Promise<void> => {
  for (const [entityType, config] of Object.entries(DEFAULT_SEQUENCES)) {
    const existing = await db
      .select()
      .from(numberSequences)
      .where(eq(numberSequences.entityType, entityType))
      .limit(1)

    if (existing.length === 0) {
      await db.insert(numberSequences).values({
        entityType,
        prefix: config.prefix,
        lastNumber: 0,
        padLength: config.padLength,
      })
    }
  }
}
