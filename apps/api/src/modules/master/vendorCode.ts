// Vendor codes: V0001, V0002… given by the server when a vendor (customers are vendors) is added without one.
// The code can be changed afterwards on the vendor's page; a number already taken by a hand-typed or older code is
// skipped, so the next free one is used.
import { eq, sql } from 'drizzle-orm'
import { numberSequences, vendors } from '@/db/schema'
import type { Db } from '@/modules/engineering/drawingLinks'

const PREFIX = 'V'
const PAD = 4

export const formatVendorCode = (n: number) => `${PREFIX}${String(n).padStart(PAD, '0')}`

/** Atomic next free code (one INSERT … ON CONFLICT DO UPDATE … RETURNING per try) */
export const nextVendorCode = async (tx: Db): Promise<string> => {
  for (let i = 0; i < 1000; i++) {
    const [row] = await tx
      .insert(numberSequences)
      .values({ entityType: 'VENDOR_CODE', prefix: PREFIX, lastNumber: 1, padLength: PAD })
      .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
      .returning({ lastNumber: numberSequences.lastNumber })
    const code = formatVendorCode(row.lastNumber)
    const [taken] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.code, code)).limit(1)
    if (!taken) return code
  }
  throw new Error('No free vendor code found')
}

/** Adds a vendor; without a code it gets the next V####. Returns the new id and code. */
export const insertVendor = async (tx: Db, data: Omit<typeof vendors.$inferInsert, 'code'> & { code?: string | null }) => {
  const code = data.code?.trim() || await nextVendorCode(tx)
  const [row] = await tx.insert(vendors).values({ ...data, code }).returning({ id: vendors.id, code: vendors.code })
  return row
}
