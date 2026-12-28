import { db } from '../config/database'
import { items, numberSequences, productionLots, workOrders } from '../db/schema'
import { and, eq, ne, or, sql, type AnyColumn } from 'drizzle-orm'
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

/** The document's look: the company's choice (Document numbering) over the sequence row's prefix and padding */
const documentFormat = async (tx: Db, entityType: string, row: { prefix: string; padLength: number }): Promise<NumberFormat> => {
  const chosen = ((await rulesOf('numbering', tx)) as Record<string, Partial<NumberFormat> | undefined>)[entityType] ?? {}
  return { ...DEFAULT_FORMAT, prefix: row.prefix, padLength: row.padLength, ...chosen }
}

/** The company prefix put in front of every document number (blank = none) */
export const companyPrefixOf = async (tx: Db = db) => (await rulesOf('docPrefix', tx)).companyPrefix ?? ''

/**
 * Atomic increment (insert on first use) — one INSERT … ON CONFLICT DO UPDATE … RETURNING statement. The look of
 * the number is the company's choice (Company rules → Document numbering, utils/documentNumber.ts) with the company
 * prefix in front; without a choice it stays PREFIX-YY-00001 with the prefix and padding stored on the sequence row.
 * The year is the company's calendar.
 */
const nextAtomic = async (tx: Db, entityType: string): Promise<string> => {
  const day = companyDay()
  // Both rules read once, side by side (each may fall back to the platform default)
  const [numbering, docPrefix] = await Promise.all([rulesOf('numbering', tx), rulesOf('docPrefix', tx)])
  const chosen = (numbering as Record<string, Partial<NumberFormat> | undefined>)[entityType] ?? {}
  const defaults = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
  const key = counterKey(entityType, { ...DEFAULT_FORMAT, ...chosen }, day)
  const [row] = await tx
    .insert(numberSequences)
    .values({ entityType: key, prefix: defaults.prefix, lastNumber: 1, padLength: defaults.padLength })
    .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
    .returning({ prefix: numberSequences.prefix, lastNumber: numberSequences.lastNumber, padLength: numberSequences.padLength })
  const format: NumberFormat = { ...DEFAULT_FORMAT, prefix: row.prefix, padLength: row.padLength, ...chosen }
  return formatNumber(format, row.lastNumber, day, docPrefix.companyPrefix ?? '')
}

/**
 * The number the next save of this document will get — shown on the form while it is being made. Read only: nothing is
 * used up (someone saving first gets it, and the form's own save then takes the one after).
 */
export const peekNumber = async (entityType: string, tx: Db = db): Promise<string> => {
  const day = companyDay()
  const [numbering, docPrefix] = await Promise.all([rulesOf('numbering', tx), rulesOf('docPrefix', tx)])
  const chosen = (numbering as Record<string, Partial<NumberFormat> | undefined>)[entityType] ?? {}
  const defaults = DEFAULT_SEQUENCES[entityType] ?? { prefix: entityType.slice(0, 3), padLength: 5 }
  const key = counterKey(entityType, { ...DEFAULT_FORMAT, ...chosen }, day)
  const [row] = await tx.select({ prefix: numberSequences.prefix, lastNumber: numberSequences.lastNumber, padLength: numberSequences.padLength })
    .from(numberSequences).where(eq(numberSequences.entityType, key)).limit(1)
  const format: NumberFormat = { ...DEFAULT_FORMAT, prefix: row?.prefix ?? defaults.prefix, padLength: row?.padLength ?? defaults.padLength, ...chosen }
  return formatNumber(format, (row?.lastNumber ?? 0) + 1, day, docPrefix.companyPrefix ?? '')
}

/** A day inside a counter's period (X@2026 → a 2026 day, X@FY2026 → a day of FY 26-27), else today */
const dayOfCounter = (key: string) => {
  const period = key.split('@')[1]
  if (!period) return companyDay()
  const fy = /^FY(\d{4})$/.exec(period)
  if (fy) return `${fy[1]}-06-01`
  return /^\d{4}$/.test(period) ? `${period}-06-01` : companyDay()
}

/**
 * The number a counter gives for running number `n`, exactly as the next save would make it (Admin → Settings →
 * Auto counters). Documents: their format with the company prefix; batches of a part: "<part>-<n>-<batch size>" (the
 * size is the batch's own, so '*' stands for it); master codes (GJ-1007, VEN00012…): prefix + padded number.
 */
export const formatCounter = async (row: { entityType: string; prefix: string; padLength: number }, n: number, tx: Db = db): Promise<string> => {
  const base = row.entityType.split('@')[0]
  if (base.startsWith(BATCH_KEY)) return `${base.slice(BATCH_KEY.length)}-${n}-*`
  if (DEFAULT_SEQUENCES[base]) return formatNumber(await documentFormat(tx, base, row), n, dayOfCounter(row.entityType), await companyPrefixOf(tx))
  return `${row.prefix}${String(n).padStart(row.padLength, '0')}`
}

/** The code a batch is named after: the item's customer part no., else its own code */
export const partCodeOf = async (tx: Db, itemId: string) => {
  const [it] = await tx.select({ code: items.code, customerPartNo: items.customerPartNo }).from(items).where(eq(items.id, itemId)).limit(1)
  return it?.customerPartNo?.trim() || it?.code || 'PART'
}

/** Counter of a part's batches: BATCH:<customer part code> */
export const BATCH_KEY = 'BATCH:'

/** Whether another batch or its pieces already carry this number (any case); `exceptWoId` is the batch asking */
export const batchNumberTaken = async (tx: Db, batchNo: string, exceptWoId?: string): Promise<boolean> => {
  const same = (col: AnyColumn) => sql`lower(${col}) = lower(${batchNo})`
  const [wo] = await tx.select({ id: workOrders.id }).from(workOrders)
    .where(and(or(same(workOrders.woNo), same(workOrders.lotNo)), exceptWoId ? ne(workOrders.id, exceptWoId) : undefined)).limit(1)
  if (wo) return true
  const [lot] = await tx.select({ id: productionLots.id }).from(productionLots)
    .where(and(same(productionLots.lotNo), exceptWoId ? ne(productionLots.woId, exceptWoId) : undefined)).limit(1)
  return !!lot
}

/**
 * Production batch number: <customer part code>-<count>-<batch size>, the count running per part with no zeros
 * (7845-A-1-50, 7845-A-2-50, 7845-A-3-25). The part code is the item's customer part no., else its own code.
 * A number already typed for another batch is skipped: this is the batch's only number, there is no other to fall back on.
 */
export const nextBatchNumber = async (tx: Db, partCode: string, batchSize: number): Promise<string> => {
  const part = partCode.trim().replace(/\s+/g, '').slice(0, 36) || 'PART'
  for (;;) {
    const [row] = await tx
      .insert(numberSequences)
      .values({ entityType: `${BATCH_KEY}${part}`, prefix: part.slice(0, 20), lastNumber: 1, padLength: 1 })
      .onConflictDoUpdate({ target: numberSequences.entityType, set: { lastNumber: sql`${numberSequences.lastNumber} + 1` } })
      .returning({ lastNumber: numberSequences.lastNumber })
    const batchNo = `${part}-${row.lastNumber}-${batchSize}`
    if (!(await batchNumberTaken(tx, batchNo))) return batchNo
  }
}

/** The batch number the next batch of this part would get (preview on the form — nothing is used up) */
export const peekBatchNumber = async (partCode: string, batchSize: number, tx: Db = db): Promise<string> => {
  const part = partCode.trim().replace(/\s+/g, '').slice(0, 36) || 'PART'
  const [row] = await tx.select({ last: numberSequences.lastNumber }).from(numberSequences).where(eq(numberSequences.entityType, `${BATCH_KEY}${part}`)).limit(1)
  let n = (row?.last ?? 0) + 1
  while (await batchNumberTaken(tx, `${part}-${n}-${batchSize}`)) n++
  return `${part}-${n}-${batchSize}`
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
