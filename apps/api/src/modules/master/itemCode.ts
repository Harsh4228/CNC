// Item codes: GI#### for in-house items, GJ#### for job-work items (customer-supplied material), counted separately.
// The server generates the code inside the insert transaction; it is never typed and never edited. Four digits at
// least — past 9999 the number simply gets longer (GI10000), nothing is truncated or reused.
import { db } from '@/config/database'
import { items, numberSequences } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { sql } from 'drizzle-orm'

type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
export type ItemType = 'IN_HOUSE' | 'JOB_WORK'

export const ITEM_PREFIX: Record<ItemType, string> = { IN_HOUSE: 'GI', JOB_WORK: 'GJ' }
const PAD = 4

/** GI + 7 → GI0007; GI + 12345 → GI12345. */
export const formatItemCode = (type: ItemType, n: number) => `${ITEM_PREFIX[type]}${String(n).padStart(PAD, '0')}`

/** Atomic next code (one INSERT … ON CONFLICT DO UPDATE … RETURNING): concurrent callers never share a number. */
/**
 * The code of a new item: the part code the user typed (kept as typed, refused when another item has it), or the
 * next generated one when left empty.
 */
export const newItemCode = async (type: ItemType, typed: string | null | undefined, tx: Db = db): Promise<string> => {
  const code = (typed ?? '').trim()
  if (!code) return nextItemCode(type, tx)
  const [taken] = await tx.select({ id: items.id }).from(items).where(sql`lower(${items.code}) = lower(${code})`).limit(1)
  if (taken) throw new AppError(`Part code ${code} is already used by another item`, 409)
  return code
}

export const nextItemCode = async (type: ItemType, tx: Db = db): Promise<string> => {
  const prefix = ITEM_PREFIX[type]
  const [row] = await tx
    .insert(numberSequences)
    .values({ entityType: `ITEM_${prefix}`, prefix, lastNumber: 1, padLength: PAD })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ lastNumber: numberSequences.lastNumber })
  return formatItemCode(type, row.lastNumber)
}
