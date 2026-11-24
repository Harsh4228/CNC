import { db } from '../config/database'
import { numberSequences } from '../db/schema'
import { eq, sql } from 'drizzle-orm'
import { DEFAULT_SEQUENCES } from './sequenceDefaults'
import { DEFAULT_FORMAT, counterKey, formatNumber } from './documentNumber'
import { rulesOf, type NumberFormat } from '../services/companySettings'
import { companyDay } from '../services/companyClock'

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

/**
 * Atomic increment (insert on first use) — one INSERT … ON CONFLICT DO UPDATE … RETURNING statement. The look of
 * the number is the company's choice (Company rules → Document numbering, utils/documentNumber.ts); without one it
 * stays PREFIX-YY-00001 with the prefix and padding stored on the sequence row. The year is the company's calendar.
 */
const nextAtomic = async (tx: Db, entityType: string): Promise<string> => {
  const day = companyDay()
  const chosen = ((await rulesOf('numbering', tx)) as Record<string, Partial<NumberFormat> | undefined>)[entityType] ?? {}
  const defaults = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
  const key = counterKey(entityType, { ...DEFAULT_FORMAT, ...chosen }, day)
  const [row] = await tx
    .insert(numberSequences)
    .values({ entityType: key, prefix: defaults.prefix, lastNumber: 1, padLength: defaults.padLength })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ prefix: numberSequences.prefix, lastNumber: numberSequences.lastNumber, padLength: numberSequences.padLength })
  const format: NumberFormat = { ...DEFAULT_FORMAT, prefix: row.prefix, padLength: row.padLength, ...chosen }
  return formatNumber(format, row.lastNumber, day)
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
