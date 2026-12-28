// Admin → Settings → Auto counters: every running number the software gives out (document numbers, batch counts,
// master codes), where each has reached, and setting one back after a wrong record was deleted.
//   Raising a counter is always allowed (numbers are skipped).
//   Lowering it is allowed only when none of the numbers it would give out again exists anywhere in this company's
//   data: each of them is looked up in every unique number / code column of the database, so no table is missed.
import type { Request, Response, NextFunction } from 'express'
import { asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/config/database'
import { numberSequences } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditSafely } from '@/modules/auth/audit'
import { NUMBERED_DOCUMENTS } from '@/services/companySettings'
import { DEFAULT_SEQUENCES, RETIRED_SEQUENCES } from '@/utils/sequenceDefaults'
import { BATCH_KEY, formatCounter } from '@/utils/numberSequence'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Names of the counters that are not company-formatted documents */
const LABELS: Record<string, string> = {
  ...NUMBERED_DOCUMENTS,
  JOB_CARD: 'Job card', RFQ: 'Sales RFQ', ITEM_RECEIPT: 'Item receipt', SCRAP_SALE: 'Scrap sale', STOCK_COUNT: 'Stock count', ITEM_LOT: 'Item lot (item inward)',
  NCR: 'NCR', CAPA: 'CAPA', INSPECTION: 'Inspection', MAINTENANCE: 'Maintenance ticket', COMPLAINT: 'Customer complaint',
  SAFETY_INCIDENT: 'Safety incident', MATERIAL_ISSUE: 'Material issue', MATERIAL_REQUEST: 'Material request', BAR_CUT: 'Bar cut',
  LOT: 'Material lot (before L- lot numbers)', SA: 'Setting approval', PRODUCTION_LOT: 'Production lot (before batch numbers)',
  LOT_TASK: 'Task', ITEM_GI: 'Item code (in-house)', ITEM_GJ: 'Item code (job work)', OPERATION: 'Operation code',
  VENDOR_CODE: 'Vendor code', SCRAP_TYPE: 'Scrap type code',
}

/** What a counter is: a document, a part's batches, or a master code */
export const describeCounter = (key: string) => {
  const [base, period] = key.split('@')
  if (base.startsWith(BATCH_KEY)) return { group: 'Batches' as const, label: `Batches of part ${base.slice(BATCH_KEY.length)}`, period: null }
  const periodLabel = period ? (period.startsWith('FY') ? `FY ${period.slice(2, 6)}-${String(Number(period.slice(2, 6)) + 1).slice(-2)}` : period) : null
  if (DEFAULT_SEQUENCES[base]) return { group: 'Documents' as const, label: LABELS[base] ?? base, period: periodLabel }
  if (base.startsWith('MATERIAL_')) return { group: 'Master codes' as const, label: `Material code (${base.slice(9)})`, period: null }
  return { group: 'Master codes' as const, label: LABELS[base] ?? base, period: null }
}

/** A counter that gives out no numbers any more (this year's row too: WORK_ORDER@2026) */
export const isRetiredCounter = (key: string) => (RETIRED_SEQUENCES as readonly string[]).includes(key.split('@')[0])

/** Every unique single text column of the company database (document numbers, lot numbers, codes) */
const numberColumns = async (tx: Tx) => {
  const rows = await tx.execute<{ table: string; column: string }>(sql`
    select c.relname as "table", a.attname as "column"
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = current_schema()
    join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0]
    where i.indisunique and i.indnatts = 1 and a.atttypid in ('varchar'::regtype, 'text'::regtype)
      and c.relname not in ('number_sequences', '__drizzle_migrations')`)
  return [...rows]
}

/** The numbers among `candidates` already used somewhere (at most a few, for the message) */
const usedNumbers = async (tx: Tx, candidates: string[], like: boolean) => {
  if (!candidates.length) return []
  const found: string[] = []
  for (const { table, column } of await numberColumns(tx)) {
    const col = sql.identifier(column)
    const match = like
      ? sql.join(candidates.map(c => sql`${col} like ${c}`), sql` or `)
      : sql`${col} in (${sql.join(candidates.map(c => sql`${c}`), sql`, `)})`
    const rows = await tx.execute<{ v: string }>(sql`select ${col}::text as v from ${sql.identifier(table)} where ${match} limit 5`)
    found.push(...rows.map(r => r.v))
    if (found.length >= 5) break
  }
  return found.slice(0, 5)
}

/** Longest step a counter may be set back at once */
const MAX_BACK = 500

export const setCounterSchema = z.object({
  key: z.string().trim().min(1).max(100),
  lastNumber: z.coerce.number().int().min(0).max(99_999_999),
}).strict()

export const countersController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = (await db.select().from(numberSequences).orderBy(asc(numberSequences.entityType))).filter(r => !isRetiredCounter(r.entityType))
      const out = await Promise.all(rows.map(async (r) => ({
        key: r.entityType, ...describeCounter(r.entityType), lastNumber: r.lastNumber,
        last: r.lastNumber > 0 ? await formatCounter(r, r.lastNumber) : null,
        next: await formatCounter(r, r.lastNumber + 1),
      })))
      const order = { Documents: 0, Batches: 1, 'Master codes': 2 }
      success(res, out.sort((a, b) => order[a.group] - order[b.group] || a.label.localeCompare(b.label) || a.key.localeCompare(b.key)))
    } catch (err) { next(err) }
  },

  set: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { key, lastNumber } = req.body as z.infer<typeof setCounterSchema>
      const result = await db.transaction(async (tx) => {
        // Locked: no number is given out from this counter while it is being changed
        let [row] = await tx.select().from(numberSequences).where(eq(numberSequences.entityType, key)).for('update').limit(1)
        // A document counter not used yet (e.g. this year's when it restarts yearly): made at 0
        const doc = DEFAULT_SEQUENCES[key.split('@')[0]]
        if (!row && doc) {
          ;[row] = await tx.insert(numberSequences).values({ entityType: key, prefix: doc.prefix, lastNumber: 0, padLength: doc.padLength })
            .onConflictDoNothing().returning()
          if (!row) [row] = await tx.select().from(numberSequences).where(eq(numberSequences.entityType, key)).for('update').limit(1)
        }
        if (!row) throw new AppError('Counter not found', 404)
        if (lastNumber === row.lastNumber) return { row, before: row.lastNumber }
        if (lastNumber < row.lastNumber) {
          if (row.lastNumber - lastNumber > MAX_BACK) throw new AppError(`Set it back at most ${MAX_BACK} at a time`, 422)
          // The numbers that would be given out again must not exist anywhere
          const ns = Array.from({ length: row.lastNumber - lastNumber }, (_, i) => lastNumber + 1 + i)
          const batch = row.entityType.startsWith(BATCH_KEY)
          const candidates = await Promise.all(ns.map(async n => {
            const v = await formatCounter(row, n, tx)
            // A batch number ends with its size: any size counts ("7845-A-3-" matches 7845-A-3-25)
            return batch ? `${v.slice(0, -1).replace(/[\\%_]/g, (c) => `\\${c}`)}%` : v
          }))
          const used = await usedNumbers(tx, candidates, batch)
          if (used.length) {
            throw new AppError(`Cannot set it back to ${lastNumber}: ${used.join(', ')} ${used.length === 1 ? 'is' : 'are'} still in use. Set it back only past numbers that no longer exist.`, 409)
          }
        }
        const [saved] = await tx.update(numberSequences).set({ lastNumber }).where(eq(numberSequences.id, row.id)).returning()
        return { row: saved, before: row.lastNumber }
      })
      await auditSafely({
        userId: req.user?.userId, action: 'COUNTER_CHANGED', entityType: 'number_sequence', entityId: result.row.id,
        oldValues: { key, lastNumber: result.before }, newValues: { key, lastNumber }, ipAddress: req.ip ?? null,
      })
      success(res, {
        key, lastNumber, last: lastNumber > 0 ? await formatCounter(result.row, lastNumber) : null, next: await formatCounter(result.row, lastNumber + 1),
      }, `Counter set — the next one is ${await formatCounter(result.row, lastNumber + 1)}`)
    } catch (err) { next(err) }
  },
}
