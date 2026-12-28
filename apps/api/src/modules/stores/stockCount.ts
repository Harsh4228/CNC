// Physical stock count: make a sheet of what the system says is on the shelf, count, and post the difference.
//
//   OPEN      the sheet is made (lots and scrap types as the system holds them at that moment), people count and type in
//   POSTED    one adjustment per counted line with a difference, each with the reason "Stock count SC-…": the ledgers are
//             never edited, the correction is a new row. The sheet is frozen after that.
//   CANCELLED nothing was changed
// The difference is counted − what the sheet said, applied to the stock as it is at posting: movements made while the count
// was going on are kept (a lot that cannot take the correction without going below zero stops the posting with a message).
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { stockCounts, stockCountLines, materialLots, materials, itemLots, items, stockLedger, vendors } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { generateNumber } from '@/utils/numberSequence'
import { isPieceUnit } from '@/utils/units'
import { recordItemMovement } from './itemStockLedger'
import { availableBalance, statusAfterQtyChange, round3 } from './stores.helpers'
import { scrapOnHand, recordScrap } from '@/modules/scrap/scrapLedger'

export const COUNT_SCOPES = ['MATERIAL', 'ITEM', 'SCRAP', 'ALL'] as const
export type CountScope = (typeof COUNT_SCOPES)[number]
export type LineKind = 'MATERIAL_LOT' | 'ITEM_LOT' | 'SCRAP'
const MAX_LINES = 5000

// ── Pure rules ────────────────────────────────────────────────────────────────

/** Counted − what the sheet said (null = not counted) */
export const varianceOf = (system: number, counted: number | null) => (counted === null ? null : round3(counted - system))

/** Why a counted quantity cannot be accepted (null = fine): never negative, and whole for pieces */
export const countedProblem = (unit: string, qty: number): string | null => {
  if (!Number.isFinite(qty) || qty < 0) return 'A count cannot be negative'
  if (isPieceUnit(unit) && !Number.isInteger(qty)) return `Count whole ${unit.toLowerCase()}: ${qty} is not a whole number`
  return null
}

/** What a posting would do, line by line, from the sheet alone (shown before posting) */
export const postingSummary = (lines: { systemQty: number; countedQty: number | null }[]) => {
  let counted = 0; let adjusted = 0; let over = 0; let under = 0
  for (const l of lines) {
    const v = varianceOf(l.systemQty, l.countedQty)
    if (v === null) continue
    counted += 1
    if (v !== 0) { adjusted += 1; if (v > 0) over += 1; else under += 1 }
  }
  return { lines: lines.length, counted, notCounted: lines.length - counted, adjusted, over, under }
}

// ── Making a sheet ────────────────────────────────────────────────────────────

export const createCount = async (scope: CountScope, notes: string | null, userId: string) =>
  db.transaction(async (tx) => {
    const lines: (typeof stockCountLines.$inferInsert)[] = []
    const countId = crypto.randomUUID()
    if (scope === 'MATERIAL' || scope === 'ALL') {
      const rows = await tx.select({ id: materialLots.id, lotNo: materialLots.lotNo, qty: materialLots.qtyAvailable, unit: materialLots.unit, code: materials.code, name: materials.name })
        .from(materialLots).innerJoin(materials, eq(materialLots.materialId, materials.id))
        .where(and(inArray(materialLots.status, ['AVAILABLE', 'QUARANTINE']), sql`${materialLots.qtyAvailable} > 0`))
        .orderBy(asc(materials.code), asc(materialLots.lotNo)).limit(MAX_LINES)
      for (const r of rows) lines.push({ countId, kind: 'MATERIAL_LOT', refId: r.id, code: r.code, name: r.name, lotNo: r.lotNo, unit: r.unit, systemQty: r.qty })
    }
    if (scope === 'ITEM' || scope === 'ALL') {
      const rows = await tx.select({
        id: itemLots.id, lotNo: itemLots.lotNo, qty: itemLots.qtyAvailable, unit: items.unit, code: items.code, name: items.name,
        owner: itemLots.ownerType, customer: vendors.name,
      }).from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).leftJoin(vendors, eq(itemLots.customerId, vendors.id))
        .where(and(inArray(itemLots.status, ['AVAILABLE', 'QUARANTINE']), sql`${itemLots.qtyAvailable} > 0`))
        .orderBy(asc(items.code), asc(itemLots.lotNo)).limit(MAX_LINES)
      for (const r of rows) {
        lines.push({
          countId, kind: 'ITEM_LOT', refId: r.id, code: r.code, name: r.owner === 'CUSTOMER' ? `${r.name} · customer's (${r.customer ?? '?'})` : r.name,
          lotNo: r.lotNo, unit: r.unit, systemQty: r.qty,
        })
      }
    }
    if (scope === 'SCRAP' || scope === 'ALL') {
      const rows = await tx.execute(sql`
        select t.id::text as id, t.code, t.name, coalesce(sum(l.qty_kg), 0)::text as kg
        from scrap_types t left join scrap_ledger l on l.scrap_type_id = t.id where t.is_active group by t.id order by t.name`) as unknown as { id: string; code: string; name: string; kg: string }[]
      for (const r of rows) lines.push({ countId, kind: 'SCRAP', refId: r.id, code: r.code, name: `${r.name} scrap`, lotNo: null, unit: 'kg', systemQty: String(round3(Number(r.kg))) })
    }
    if (!lines.length) throw new AppError('There is no stock to count for this scope', 422)
    if (lines.length >= MAX_LINES) throw new AppError(`More than ${MAX_LINES} lines: count one part at a time (raw material, items or scrap)`, 422)
    const countNo = await generateNumber('STOCK_COUNT', tx)
    await tx.insert(stockCounts).values({ id: countId, countNo, scope, notes, createdBy: userId })
    for (let i = 0; i < lines.length; i += 500) await tx.insert(stockCountLines).values(lines.slice(i, i + 500))
    await auditInTx(tx, { userId, action: 'STOCK_COUNT_STARTED', entityType: 'stock_count', entityId: countId, newValues: { countNo, scope, lines: lines.length } })
    return { id: countId, countNo, lines: lines.length }
  })

// ── Reading ───────────────────────────────────────────────────────────────────

export const listCounts = async () => {
  const rows = await db.execute(sql`
    select c.id::text as id, c.count_no as "countNo", c.scope, c.status, c.notes, c.created_at as "createdAt", c.posted_at as "postedAt",
           coalesce(e.name, u.username) as "createdBy",
           (select count(*)::int from stock_count_lines l where l.count_id = c.id) as lines,
           (select count(*)::int from stock_count_lines l where l.count_id = c.id and l.counted_qty is not null) as counted,
           (select count(*)::int from stock_count_lines l where l.count_id = c.id and l.adjusted_qty is not null and l.adjusted_qty <> 0) as adjusted
    from stock_counts c left join users u on u.id = c.created_by left join employees e on e.id = u.employee_id
    order by c.created_at desc limit 200`)
  return rows as unknown as Record<string, unknown>[]
}

/** The sheet with, for each line, what the system holds now (so a count that has gone stale is seen before posting) */
export const getCount = async (id: string) => {
  const [c] = await db.select().from(stockCounts).where(eq(stockCounts.id, id)).limit(1)
  if (!c) throw new AppError('Stock count not found', 404)
  const lines = await db.select().from(stockCountLines).where(eq(stockCountLines.countId, id)).orderBy(asc(stockCountLines.kind), asc(stockCountLines.code), asc(stockCountLines.lotNo))
  const ids = (k: LineKind) => lines.filter((l) => l.kind === k).map((l) => l.refId)
  const nowOf = new Map<string, number>()
  if (c.status === 'OPEN') {
    const m = ids('MATERIAL_LOT'); const i = ids('ITEM_LOT'); const s = ids('SCRAP')
    if (m.length) for (const r of await db.select({ id: materialLots.id, q: materialLots.qtyAvailable }).from(materialLots).where(inArray(materialLots.id, m))) nowOf.set(r.id, Number(r.q))
    if (i.length) for (const r of await db.select({ id: itemLots.id, q: itemLots.qtyAvailable }).from(itemLots).where(inArray(itemLots.id, i))) nowOf.set(r.id, Number(r.q))
    if (s.length) {
      const rows = await db.execute(sql`select scrap_type_id::text as id, coalesce(sum(qty_kg), 0)::float as q from scrap_ledger where scrap_type_id in ${sql`(${sql.join(s.map((x) => sql`${x}::uuid`), sql`, `)})`} group by scrap_type_id`) as unknown as { id: string; q: number }[]
      for (const r of rows) nowOf.set(r.id, Number(r.q))
      for (const x of s) if (!nowOf.has(x)) nowOf.set(x, 0)
    }
  }
  const out = lines.map((l) => {
    const system = Number(l.systemQty)
    const counted = l.countedQty === null ? null : Number(l.countedQty)
    const live = nowOf.get(l.refId)
    const now = live === undefined ? null : round3(live)
    return {
      id: l.id, kind: l.kind, code: l.code, name: l.name, lotNo: l.lotNo, unit: l.unit, systemQty: system, countedQty: counted,
      variance: varianceOf(system, counted), note: l.note, adjustedQty: l.adjustedQty === null ? null : Number(l.adjustedQty),
      /** The system's quantity now, when it is not what the sheet said (stock moved while counting) */
      systemNow: now !== null && Math.abs(now - system) > 0.0005 ? now : null,
    }
  })
  return { count: c, lines: out, summary: postingSummary(out) }
}

// ── Counting, posting, cancelling ─────────────────────────────────────────────

export const saveCounts = async (id: string, input: { id: string; countedQty: number | null; note?: string | null }[], userId: string) =>
  db.transaction(async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update')
    if (!c) throw new AppError('Stock count not found', 404)
    if (c.status !== 'OPEN') throw new AppError(`${c.countNo} is ${c.status.toLowerCase()}: it cannot be changed`, 409)
    const lines = await tx.select().from(stockCountLines).where(and(eq(stockCountLines.countId, id), inArray(stockCountLines.id, input.map((l) => l.id))))
    const byId = new Map(lines.map((l) => [l.id, l]))
    const now = new Date()
    for (const l of input) {
      const row = byId.get(l.id)
      if (!row) throw new AppError('A line does not belong to this count', 422)
      if (l.countedQty !== null) {
        const problem = countedProblem(row.unit, l.countedQty)
        if (problem) throw new AppError(`${row.code}${row.lotNo ? ` ${row.lotNo}` : ''}: ${problem}`, 422)
      }
      await tx.update(stockCountLines).set({
        countedQty: l.countedQty === null ? null : String(round3(l.countedQty)), note: l.note?.trim() || null,
        countedBy: l.countedQty === null ? null : userId, countedAt: l.countedQty === null ? null : now,
      }).where(eq(stockCountLines.id, l.id))
    }
    return { saved: input.length }
  })

export const cancelCount = async (id: string, userId: string) =>
  db.transaction(async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update')
    if (!c) throw new AppError('Stock count not found', 404)
    if (c.status !== 'OPEN') throw new AppError(`${c.countNo} is ${c.status.toLowerCase()}: it cannot be cancelled`, 409)
    await tx.update(stockCounts).set({ status: 'CANCELLED' }).where(eq(stockCounts.id, id))
    await auditInTx(tx, { userId, action: 'STOCK_COUNT_CANCELLED', entityType: 'stock_count', entityId: id, newValues: { countNo: c.countNo } })
    return { countNo: c.countNo }
  })

export const postCount = async (id: string, userId: string) =>
  db.transaction(async (tx) => {
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update')
    if (!c) throw new AppError('Stock count not found', 404)
    if (c.status !== 'OPEN') throw new AppError(`${c.countNo} is already ${c.status.toLowerCase()}`, 409)
    // Fixed order (kind, then id): two postings at once never wait on each other for the same lots
    const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, id)).orderBy(asc(stockCountLines.kind), asc(stockCountLines.refId))
    if (!lines.some((l) => l.countedQty !== null)) throw new AppError('Count at least one line before posting', 422)
    const why = `Stock count ${c.countNo}`
    let adjusted = 0
    for (const l of lines) {
      if (l.countedQty === null) continue
      const delta = round3(Number(l.countedQty) - Number(l.systemQty))
      if (delta === 0) { await tx.update(stockCountLines).set({ adjustedQty: '0' }).where(eq(stockCountLines.id, l.id)); continue }
      const label = `${l.code}${l.lotNo ? ` lot ${l.lotNo}` : ''}`
      const moved = (have: number) => new AppError(`${label}: stock moved while counting, and only ${have} ${l.unit} is there now, so ${delta} cannot be taken off. Cancel this count and make a new sheet.`, 409)
      if (l.kind === 'MATERIAL_LOT') {
        const [lot] = await tx.select({ id: materialLots.id, materialId: materialLots.materialId, qty: materialLots.qtyAvailable }).from(materialLots).where(eq(materialLots.id, l.refId)).for('update').limit(1)
        if (!lot) throw new AppError(`${label} no longer exists`, 409)
        const now = round3(Number(lot.qty) + delta)
        if (now < 0) throw moved(Number(lot.qty))
        await tx.update(materialLots).set({ qtyAvailable: String(now) }).where(eq(materialLots.id, lot.id))
        await tx.update(materialLots).set({ status: statusAfterQtyChange }).where(eq(materialLots.id, lot.id))
        await tx.insert(stockLedger).values({
          materialId: lot.materialId, lotId: lot.id, txnType: 'ADJUSTMENT', qty: String(delta), referenceType: 'MANUAL', txnDate: new Date(),
          balanceAfter: await availableBalance(tx, lot.materialId), notes: why, createdBy: userId,
        })
      } else if (l.kind === 'ITEM_LOT') {
        const [lot] = await tx.select({ id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId, qty: itemLots.qtyAvailable, status: itemLots.status })
          .from(itemLots).where(eq(itemLots.id, l.refId)).for('update').limit(1)
        if (!lot) throw new AppError(`${label} no longer exists`, 409)
        const now = round3(Number(lot.qty) + delta)
        if (now < 0) throw moved(Number(lot.qty))
        await tx.update(itemLots).set({ qtyAvailable: String(now), status: now === 0 ? 'DEPLETED' : lot.status === 'QUARANTINE' ? 'QUARANTINE' : 'AVAILABLE' }).where(eq(itemLots.id, lot.id))
        await recordItemMovement(tx, {
          itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: delta,
          referenceType: 'MANUAL', referenceId: c.id, referenceNo: c.countNo, notes: why, userId,
        })
      } else {
        const have = await scrapOnHand(tx, l.refId, true)
        if (have + delta < -0.0005) throw moved(have)
        await recordScrap(tx, { scrapTypeId: l.refId, txnType: 'ADJUSTMENT', qtyKg: delta, notes: why, userId })
      }
      await tx.update(stockCountLines).set({ adjustedQty: String(delta) }).where(eq(stockCountLines.id, l.id))
      adjusted += 1
    }
    await tx.update(stockCounts).set({ status: 'POSTED', postedBy: userId, postedAt: new Date() }).where(eq(stockCounts.id, id))
    await auditInTx(tx, { userId, action: 'STOCK_COUNT_POSTED', entityType: 'stock_count', entityId: id, newValues: { countNo: c.countNo, linesCounted: lines.filter((l) => l.countedQty !== null).length, adjusted } })
    return { countNo: c.countNo, adjusted }
  })

// ── Reorder levels ───────────────────────────────────────────────────────────

export const setReorder = async (kind: 'ITEM' | 'MATERIAL', id: string, level: number | null, qty: number | null, userId: string) => {
  const set = { reorderLevel: level === null ? null : String(round3(level)), reorderQty: qty === null ? null : String(round3(qty)) }
  const rows = kind === 'ITEM'
    ? await db.update(items).set(set).where(eq(items.id, id)).returning({ code: items.code })
    : await db.update(materials).set(set).where(eq(materials.id, id)).returning({ code: materials.code })
  if (!rows.length) throw new AppError(`${kind === 'ITEM' ? 'Item' : 'Material'} not found`, 404)
  await db.transaction(async (tx) => {
    await auditInTx(tx, { userId, action: 'REORDER_LEVEL_CHANGED', entityType: kind === 'ITEM' ? 'item' : 'material', entityId: id, newValues: { code: rows[0].code, reorderLevel: level, reorderQty: qty } })
  })
  return { code: rows[0].code }
}

