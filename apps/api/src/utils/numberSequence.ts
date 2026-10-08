import { db } from '../config/database'
import { numberSequences } from '../db/schema'
import { eq, sql } from 'drizzle-orm'

/** A transaction handle or the db itself */
type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

const DEFAULT_SEQUENCES: Record<string, { prefix: string; padLength: number }> = {
  WORK_ORDER: { prefix: 'WO', padLength: 5 },
  JOB_CARD: { prefix: 'JC', padLength: 5 },
  SALES_ORDER: { prefix: 'SO', padLength: 5 },
  RFQ: { prefix: 'RFQ', padLength: 4 },
  QUOTATION: { prefix: 'QT', padLength: 5 },
  PURCHASE_ORDER: { prefix: 'PO', padLength: 5 },
  GRN: { prefix: 'GRN', padLength: 5 },
  DISPATCH_NOTE: { prefix: 'DN', padLength: 5 },
  INVOICE: { prefix: 'INV', padLength: 5 },
  NCR: { prefix: 'NCR', padLength: 5 },
  CAPA: { prefix: 'CAPA', padLength: 4 },
  INSPECTION: { prefix: 'INS', padLength: 5 },
  MAINTENANCE: { prefix: 'MT', padLength: 5 },
  COMPLAINT: { prefix: 'CC', padLength: 5 },
  SAFETY_INCIDENT: { prefix: 'SI', padLength: 5 },
  MATERIAL_ISSUE: { prefix: 'MI', padLength: 5 },
  LOT: { prefix: 'LOT', padLength: 6 },
  SA: { prefix: 'SA', padLength: 5 },
  PRODUCTION_LOT: { prefix: 'PL', padLength: 5 },
  LOT_TASK: { prefix: 'T', padLength: 5 },
}

/**
 * Next number of a sequence. Pass the transaction (`tx`) when the number belongs to rows written in it: the
 * increment is atomic and rolls back with the transaction, so concurrent callers never get the same number.
 */
export const generateNumber = async (entityType: string, tx?: Db): Promise<string> => {
  if (tx) return nextInTransaction(tx, entityType)
  const year = new Date().getFullYear().toString().slice(-2)

  // Get or create sequence record
  const existing = await db
    .select()
    .from(numberSequences)
    .where(eq(numberSequences.entityType, entityType))
    .limit(1)

  let sequence: typeof numberSequences.$inferSelect

  if (existing.length === 0) {
    const defaults = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
    const [created] = await db
      .insert(numberSequences)
      .values({
        entityType,
        prefix: defaults.prefix,
        lastNumber: 1,
        padLength: defaults.padLength,
      })
      .returning()
    sequence = created
    const paddedNum = String(1).padStart(sequence.padLength, '0')
    return `${sequence.prefix}-${year}-${paddedNum}`
  } else {
    sequence = existing[0]
    const newNumber = sequence.lastNumber + 1
    await db
      .update(numberSequences)
      .set({ lastNumber: newNumber })
      .where(eq(numberSequences.entityType, entityType))
    const paddedNum = String(newNumber).padStart(sequence.padLength, '0')
    return `${sequence.prefix}-${year}-${paddedNum}`
  }
}

/** Atomic increment (insert on first use) inside the caller's transaction. */
const nextInTransaction = async (tx: Db, entityType: string): Promise<string> => {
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
