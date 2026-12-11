// Item codes: one GJ- series per type — job-work items (customer-supplied material) GJ-101, GJ-102…; own (in-house)
// products GJ-1001, GJ-1002…. The server gives the next one inside the insert transaction when no part code is typed;
// a code is never edited afterwards. A number another item already has (typed by hand, or the job-work series reaching
// the in-house numbers) is passed over.
import { db } from '@/config/database'
import { items, numberSequences } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { sql } from 'drizzle-orm'

type Db = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
export type ItemType = 'IN_HOUSE' | 'JOB_WORK'

export const ITEM_PREFIX = 'GJ-'
export const ITEM_FIRST_NUMBER: Record<ItemType, number> = { IN_HOUSE: 1001, JOB_WORK: 101 }
/** Counter of each type (the names are from the older GI / GJ codes and stay) */
const COUNTER: Record<ItemType, string> = { IN_HOUSE: 'ITEM_GI', JOB_WORK: 'ITEM_GJ' }

export const formatItemCode = (n: number) => `${ITEM_PREFIX}${n}`

const codeTaken = async (code: string, tx: Db) => {
  const [taken] = await tx.select({ id: items.id }).from(items).where(sql`lower(${items.code}) = lower(${code})`).limit(1)
  return !!taken
}

/**
 * The code of a new item: the part code the user typed (kept as typed, refused when another item has it), or the
 * next generated one when left empty.
 */
export const newItemCode = async (type: ItemType, typed: string | null | undefined, tx: Db = db): Promise<string> => {
  const code = (typed ?? '').trim()
  if (!code) return nextItemCode(type, tx)
  if (await codeTaken(code, tx)) throw new AppError(`Part code ${code} is already used by another item`, 409)
  return code
}

/**
 * The code a new item of this type will get — shown on the form while it is made. Read only: nothing is used up (the
 * save takes the next free one, normally the same).
 */
export const peekItemCode = async (type: ItemType, tx: Db = db): Promise<string> => {
  const [row] = await tx.select({ lastNumber: numberSequences.lastNumber }).from(numberSequences).where(sql`${numberSequences.entityType} = ${COUNTER[type]}`).limit(1)
  let n = row ? row.lastNumber + 1 : ITEM_FIRST_NUMBER[type]
  while (await codeTaken(formatItemCode(n), tx)) n += 1
  return formatItemCode(n)
}

/** Atomic next code (one INSERT … ON CONFLICT DO UPDATE … RETURNING): concurrent callers never share a number. */
export const nextItemCode = async (type: ItemType, tx: Db = db): Promise<string> => {
  for (;;) {
    const [row] = await tx
      .insert(numberSequences)
      .values({ entityType: COUNTER[type], prefix: ITEM_PREFIX, lastNumber: ITEM_FIRST_NUMBER[type], padLength: 1 })
      .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
      .returning({ lastNumber: numberSequences.lastNumber })
    const code = formatItemCode(row.lastNumber)
    if (!(await codeTaken(code, tx))) return code
  }
}
