// Operation codes: OP-0001, OP-0002… given by the server when an operation is added without one. A typed code is
// still accepted (and the AI process plan gives its own); a number already taken by a typed or older code is skipped,
// so the next free one is used.
import { sql } from 'drizzle-orm'
import { numberSequences, operations } from '@/db/schema'
import type { Db } from '@/modules/engineering/drawingLinks'

const PREFIX = 'OP-'
const PAD = 4

export const formatOperationCode = (n: number) => `${PREFIX}${String(n).padStart(PAD, '0')}`

/** Atomic next free code (one INSERT … ON CONFLICT DO UPDATE … RETURNING per try) */
export const nextOperationCode = async (tx: Db): Promise<string> => {
  for (let i = 0; i < 1000; i++) {
    const [row] = await tx
      .insert(numberSequences)
      .values({ entityType: 'OPERATION', prefix: PREFIX, lastNumber: 1, padLength: PAD })
      .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
      .returning({ lastNumber: numberSequences.lastNumber })
    const code = formatOperationCode(row.lastNumber)
    const [taken] = await tx.select({ id: operations.id }).from(operations).where(sql`lower(${operations.code}) = lower(${code})`).limit(1)
    if (!taken) return code
  }
  throw new Error('No free operation code found')
}

/** The values of a new operation: without a code it gets the next OP-####. */
export const newOperationValues = async (tx: Db, data: Omit<typeof operations.$inferInsert, 'code'> & { code?: string | null }) => ({
  ...data,
  code: data.code?.trim() || await nextOperationCode(tx),
})
