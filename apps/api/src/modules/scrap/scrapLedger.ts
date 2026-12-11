// The scrap inventory: one immutable ledger row per movement, with the balance after it. The balance is kept per scrap type
// by summing the ledger, so it cannot drift from the rows. Every movement also lands in audit_logs.
import { eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { scrapLedger } from '@/db/schema'
import { auditInTx } from '@/modules/auth/audit'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const round3 = (v: number) => Math.round(v * 1000) / 1000

export interface ScrapMovement {
  scrapTypeId: string
  txnType: 'PRODUCED' | 'SOLD' | 'ADJUSTMENT'
  source?: 'MACHINING' | 'REJECTION' | 'OFFCUT' | null
  /** Signed: + in, − out */
  qtyKg: number
  woId?: string | null
  soId?: string | null
  itemId?: string | null
  saleId?: string | null
  pieces?: number | null
  notes?: string | null
  userId: string | null
}

/** On hand of one scrap type, from the ledger. Locks the type's rows so two sales cannot both spend the same kg. */
export const scrapOnHand = async (tx: Tx, scrapTypeId: string, lock = false) => {
  if (lock) await tx.execute(sql`select id from scrap_types where id = ${scrapTypeId} for update`)
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${scrapLedger.qtyKg}), 0)` })
    .from(scrapLedger).where(eq(scrapLedger.scrapTypeId, scrapTypeId))
  return round3(Number(row?.total ?? 0))
}

/** Appends the movement and returns the balance after it. The caller must hold the type lock (scrapOnHand(…, true)) for outflows. */
export const recordScrap = async (tx: Tx, m: ScrapMovement) => {
  const before = await scrapOnHand(tx, m.scrapTypeId)
  const balanceAfter = round3(before + m.qtyKg)
  if (balanceAfter < -0.0005) throw new Error(`Scrap stock cannot go below zero (have ${before} kg)`)
  const [row] = await tx.insert(scrapLedger).values({
    scrapTypeId: m.scrapTypeId, txnType: m.txnType, source: m.source ?? null, qtyKg: String(round3(m.qtyKg)),
    balanceAfter: String(balanceAfter), woId: m.woId ?? null, soId: m.soId ?? null, itemId: m.itemId ?? null,
    saleId: m.saleId ?? null, pieces: m.pieces === null || m.pieces === undefined ? null : String(m.pieces),
    notes: m.notes ?? null, createdBy: m.userId,
  }).returning({ id: scrapLedger.id })
  await auditInTx(tx, {
    userId: m.userId, action: `SCRAP_${m.txnType}`, entityType: 'scrap_stock', entityId: row.id,
    newValues: { scrapTypeId: m.scrapTypeId, source: m.source ?? null, qtyKg: round3(m.qtyKg), balanceAfter, woId: m.woId ?? null, saleId: m.saleId ?? null },
  })
  return { id: row.id, balanceAfter }
}
