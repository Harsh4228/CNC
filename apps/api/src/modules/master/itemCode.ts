// Item codes: GI#### for in-house items, GJ#### for job-work items (customer-supplied material), counted separately.
// The server generates the code inside the insert transaction; it is never typed and never edited. Four digits at
// least — past 9999 the number simply gets longer (GI10000), nothing is truncated or reused.
import { db } from '@/config/database'
import { numberSequences } from '@/db/schema'
import { sql } from 'drizzle-orm'

type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
export type ItemType = 'IN_HOUSE' | 'JOB_WORK'

export const ITEM_PREFIX: Record<ItemType, string> = { IN_HOUSE: 'GI', JOB_WORK: 'GJ' }
const PAD = 4

/** GI + 7 → GI0007; GI + 12345 → GI12345. */
export const formatItemCode = (type: ItemType, n: number) => `${ITEM_PREFIX[type]}${String(n).padStart(PAD, '0')}`

/** Atomic next code (one INSERT … ON CONFLICT DO UPDATE … RETURNING): concurrent callers never share a number. */
export const nextItemCode = async (type: ItemType, tx: Db = db): Promise<string> => {
  const prefix = ITEM_PREFIX[type]
  const [row] = await tx
    .insert(numberSequences)
    .values({ entityType: `ITEM_${prefix}`, prefix, lastNumber: 1, padLength: PAD })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ lastNumber: numberSequences.lastNumber })
  return formatItemCode(type, row.lastNumber)
}
