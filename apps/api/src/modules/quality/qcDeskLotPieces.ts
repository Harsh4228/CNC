// Quality → Stock Check, piece by piece: every piece of an accepted stock lot as a box. Quality opens a piece to read or
// correct its dimensions, reject it (with why) or put it back as OK. Stock moves only through the receipt line and the
// item ledger (immutable rows), so Dispatch → Rejects & Returns lists a rejected piece exactly like a gate reject.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  itemLots, itemReceiptLines, items, vendors, itemIssues, itemLotPieces, itemLotPieceMeasurements, itemLotPieceEvents,
  materialReturns, rejectScraps, users,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { recordItemMovement } from '@/modules/stores/itemStockLedger'
import { round3 } from '@/modules/stores/stores.helpers'
import type { Db } from '@/modules/engineering/drawingLinks'
import { dimensionsForItem, limitsOf, judge } from './pieceMeasurements'
import { LOT_PIECE_LIMIT, pieceCountOf, serialOf, trackBlock, rejectBlock, restoreBlock, settledBlock, summaryOf, reworkBlock, reworkDoneBlock } from './qcDeskLotRules'
import type { Decider } from './pieceChanges'

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

const loadLot = async (tx: Db, lotId: string) => {
  const [lot] = await tx.select({
    id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, itemCode: items.code, itemName: items.name, unit: items.unit,
    owner: itemLots.ownerType, customer: vendors.name, status: itemLots.status, holdReason: itemLots.holdReason,
    received: itemLots.qtyReceived, available: itemLots.qtyAvailable,
  }).from(itemLots).innerJoin(items, eq(itemLots.itemId, items.id)).leftJoin(vendors, eq(itemLots.customerId, vendors.id))
    .where(eq(itemLots.id, lotId)).limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  return lot
}

/** Pieces rejected from this lot and not put back (net of the ledger's LATE_REJECT rows) */
const rejectedHere = async (tx: Db, lotId: string) => {
  const [r] = await tx.execute(sql`select coalesce(-sum(qty), 0)::float as n from item_stock_ledger where lot_id = ${lotId} and reference_type = 'LATE_REJECT'`) as unknown as { n: number }[]
  return Math.max(0, Number(r?.n ?? 0))
}

/** Makes the lot's pieces the first time it is opened (one transaction, the lot locked: two people opening it make them once) */
const ensurePieces = async (lotId: string) => {
  const has = async (tx: Db) => (await tx.select({ n: sql<number>`count(*)::int` }).from(itemLotPieces).where(eq(itemLotPieces.lotId, lotId)))[0].n > 0
  if (await has(db)) return
  await db.transaction(async (tx) => {
    await tx.select({ id: itemLots.id }).from(itemLots).where(eq(itemLots.id, lotId)).for('update')
    if (await has(tx)) return
    const lot = await loadLot(tx, lotId)
    const before = await rejectedHere(tx, lotId)
    const count = pieceCountOf(Number(lot.received), before)
    if (trackBlock(lot.unit, count)) return
    const rows = Array.from({ length: count }, (_, i) => {
      const bad = i >= count - before
      return {
        lotId, pieceNo: i + 1, serialNo: serialOf(lot.lotNo, i + 1),
        status: bad ? 'REJECTED' : 'OK', rejectReason: bad ? 'Rejected before pieces were tracked' : null,
      }
    })
    for (let i = 0; i < rows.length; i += 500) await tx.insert(itemLotPieces).values(rows.slice(i, i + 500))
  })
}

// ── The sheet: every piece of a lot ──────────────────────────────────────────

export const lotSheet = async (lotId: string) => {
  await ensurePieces(lotId)
  const lot = await loadLot(db, lotId)
  const dims = await dimensionsForItem(lot.itemId)
  const m = itemLotPieceMeasurements
  const pieces = await db.select({
    id: itemLotPieces.id, pieceNo: itemLotPieces.pieceNo, serialNo: itemLotPieces.serialNo, status: itemLotPieces.status,
    rejectReason: itemLotPieces.rejectReason,
    ok: sql<number>`count(${m.id}) filter (where ${m.result} = 'OK')::int`,
    ng: sql<number>`count(${m.id}) filter (where ${m.result} = 'NG')::int`,
    read: sql<number>`count(${m.id})::int`,
  }).from(itemLotPieces).leftJoin(m, eq(m.pieceId, itemLotPieces.id))
    .where(eq(itemLotPieces.lotId, lotId)).groupBy(itemLotPieces.id).orderBy(asc(itemLotPieces.pieceNo))
  const [issued] = await db.select({ q: sql<string>`coalesce(sum(${itemIssues.qty}), 0)::text` }).from(itemIssues).where(eq(itemIssues.lotId, lotId))
  const okPieces = pieces.filter((p) => p.status !== 'REJECTED').length
  const blocked = pieces.length ? null : trackBlock(lot.unit, pieceCountOf(Number(lot.received), await rejectedHere(db, lotId)))
  return {
    lot: {
      id: lot.id, lotNo: lot.lotNo, itemId: lot.itemId, itemCode: lot.itemCode, itemName: lot.itemName, unit: lot.unit, owner: lot.owner,
      customer: lot.customer, status: lot.status, holdReason: lot.holdReason,
      accepted: Number(lot.received), available: Number(lot.available), issued: Number(issued?.q ?? 0),
    },
    blockedReason: blocked,
    /** The lot's quantity and its OK pieces differ (a stock count or correction changed the quantity) */
    mismatch: pieces.length > 0 && okPieces !== Math.round(Number(lot.received)),
    totals: {
      pieces: pieces.length, ok: okPieces, rejected: pieces.length - okPieces, rework: pieces.filter((p) => p.status === 'REWORK').length,
      measured: pieces.filter((p) => p.read > 0).length, outOfLimit: pieces.filter((p) => p.ng > 0).length,
    },
    dimensions: dims.map((d) => {
      const { lower, upper, nominal } = limitsOf(d)
      return { id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, unit: d.unit, lower, upper, nominal }
    }),
    pieces,
    limit: LOT_PIECE_LIMIT,
  }
}

/** One piece: every dimension of the drawing with its reading, and what has been done to it */
export const pieceDetail = async (pieceId: string) => {
  const [piece] = await db.select().from(itemLotPieces).where(eq(itemLotPieces.id, pieceId)).limit(1)
  if (!piece) throw new AppError('Piece not found', 404)
  const lot = await loadLot(db, piece.lotId)
  const dims = await dimensionsForItem(lot.itemId)
  const [rows, events] = await Promise.all([
    db.select().from(itemLotPieceMeasurements).where(eq(itemLotPieceMeasurements.pieceId, pieceId)),
    db.select({
      id: itemLotPieceEvents.id, kind: itemLotPieceEvents.kind, reason: itemLotPieceEvents.reason, detail: itemLotPieceEvents.detail,
      at: itemLotPieceEvents.createdAt, by: users.username,
    }).from(itemLotPieceEvents).leftJoin(users, eq(itemLotPieceEvents.createdBy, users.id))
      .where(eq(itemLotPieceEvents.pieceId, pieceId)).orderBy(desc(itemLotPieceEvents.createdAt)).limit(50),
  ])
  return {
    piece: { id: piece.id, pieceNo: piece.pieceNo, serialNo: piece.serialNo, status: piece.status, rejectReason: piece.rejectReason },
    lot: { id: lot.id, lotNo: lot.lotNo, itemCode: lot.itemCode, status: lot.status },
    dimensions: dims.map((d) => {
      const { lower, upper, nominal } = limitsOf(d)
      const r = rows.find((x) => x.dimensionId === d.id)
      return {
        id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, unit: d.unit, nominal, lower, upper, instrument: d.measuringInstrument,
        reading: r ? { measured: num(r.measured), text: r.measuredText, result: r.result, at: r.measuredAt } : null,
      }
    }),
    events,
  }
}

/** One dimension for every piece of the lot (for typing or pasting a whole column) */
export const lotColumn = async (lotId: string, dimensionId: string) => {
  const pieces = await db.select({ id: itemLotPieces.id, pieceNo: itemLotPieces.pieceNo, serialNo: itemLotPieces.serialNo, status: itemLotPieces.status })
    .from(itemLotPieces).where(eq(itemLotPieces.lotId, lotId)).orderBy(asc(itemLotPieces.pieceNo))
  const rows = await db.select({ pieceId: itemLotPieceMeasurements.pieceId, measured: itemLotPieceMeasurements.measured, text: itemLotPieceMeasurements.measuredText, result: itemLotPieceMeasurements.result })
    .from(itemLotPieceMeasurements).innerJoin(itemLotPieces, eq(itemLotPieceMeasurements.pieceId, itemLotPieces.id))
    .where(and(eq(itemLotPieces.lotId, lotId), eq(itemLotPieceMeasurements.dimensionId, dimensionId)))
  return pieces.map((p) => {
    const r = rows.find((x) => x.pieceId === p.id)
    return { ...p, reading: r ? { measured: num(r.measured), text: r.text, result: r.result } : null }
  })
}

// ── Readings ─────────────────────────────────────────────────────────────────

export interface LotReadingItem { pieceId: string; dimensionId: string; measured?: number | null; measuredText?: string | null }

/** Writes readings. A reading that exists is changed in place and its old value kept (with the reason) as a READING event. */
export const writeLotReadings = async (itemsIn: LotReadingItem[], reason: string | null, who: Decider) => {
  const pieceIds = [...new Set(itemsIn.map((i) => i.pieceId))]
  const found = await db.select({ id: itemLotPieces.id, lotId: itemLotPieces.lotId }).from(itemLotPieces).where(inArray(itemLotPieces.id, pieceIds))
  if (found.length !== pieceIds.length) throw new AppError('Some of the pieces were not found', 404)
  const lotIds = [...new Set(found.map((p) => p.lotId))]
  if (lotIds.length > 1) throw new AppError('Correct the readings of one lot at a time', 422)
  const lot = await loadLot(db, lotIds[0])
  const dimById = new Map((await dimensionsForItem(lot.itemId)).map((d) => [d.id, d]))

  return db.transaction(async (tx) => {
    const existing = await tx.select().from(itemLotPieceMeasurements).where(inArray(itemLotPieceMeasurements.pieceId, pieceIds)).for('update')
    let changed = 0, added = 0, same = 0
    const now = new Date()
    for (const it of itemsIn) {
      const d = dimById.get(it.dimensionId)
      if (!d) throw new AppError('A dimension is not on this item\'s drawing', 422)
      const measured = it.measured === undefined || it.measured === null ? null : it.measured
      const text = measured === null ? (it.measuredText?.trim().toUpperCase() || null) : null
      if (measured === null && text === null) continue
      const { lower, upper } = limitsOf(d)
      const result = judge(measured, text, lower, upper)
      const row = existing.find((r) => r.pieceId === it.pieceId && r.dimensionId === it.dimensionId)
      if (row) {
        if (num(row.measured) === measured && (row.measuredText ?? null) === text) { same++; continue }
        if (!reason) throw new AppError('Give the reason the reading is changed', 422)
        await tx.insert(itemLotPieceEvents).values({
          pieceId: it.pieceId, lotId: lot.id, kind: 'READING', reason, createdBy: who.userId, createdAt: now,
          detail: { dimensionId: d.id, characteristic: d.dimensionName, was: { measured: num(row.measured), text: row.measuredText, result: row.result }, now: { measured, text, result } },
        })
        await tx.update(itemLotPieceMeasurements).set({ measured: measured === null ? null : String(measured), measuredText: text, result, measuredBy: who.userId, measuredAt: now })
          .where(eq(itemLotPieceMeasurements.id, row.id))
        changed++
      } else {
        await tx.insert(itemLotPieceMeasurements).values({
          pieceId: it.pieceId, dimensionId: d.id, balloonNo: d.balloonNo ?? null, characteristic: d.dimensionName,
          lowerLimit: lower === null ? null : String(lower), upperLimit: upper === null ? null : String(upper),
          measured: measured === null ? null : String(measured), measuredText: text, result, unit: d.unit ?? null,
          instrument: d.measuringInstrument ?? null, measuredBy: who.userId, measuredAt: now,
        })
        added++
      }
    }
    for (const pieceId of pieceIds) {
      const rs = await tx.select({ r: itemLotPieceMeasurements.result }).from(itemLotPieceMeasurements).where(eq(itemLotPieceMeasurements.pieceId, pieceId))
      await tx.update(itemLotPieces).set({ inspectionResult: summaryOf(rs.map((x) => x.r)) }).where(eq(itemLotPieces.id, pieceId))
    }
    if (changed || added) {
      await auditInTx(tx, {
        userId: who.userId, action: 'ITEM_LOT_READINGS', entityType: 'item_lot', entityId: lot.id,
        newValues: { lotNo: lot.lotNo, pieces: pieceIds.length, changed, added, reason },
      })
    }
    return { changed, added, same }
  })
}

// ── Reject / put back ────────────────────────────────────────────────────────

/** Locks the lot and its pieces (in a fixed order) and the receipt line: everything a reject or a put-back changes */
const lockForChange = async (tx: Db, pieceIds: string[]) => {
  const ids = [...new Set(pieceIds)]
  const found = await tx.select({ id: itemLotPieces.id, lotId: itemLotPieces.lotId }).from(itemLotPieces).where(inArray(itemLotPieces.id, ids))
  if (found.length !== ids.length) throw new AppError('Some of the pieces were not found', 404)
  const lotIds = [...new Set(found.map((p) => p.lotId))]
  if (lotIds.length > 1) throw new AppError('Change the pieces of one lot at a time', 422)
  const lotId = lotIds[0]
  const [lot] = await tx.select({
    id: itemLots.id, lotNo: itemLots.lotNo, itemId: itemLots.itemId, ownerType: itemLots.ownerType, customerId: itemLots.customerId,
    received: itemLots.qtyReceived, available: itemLots.qtyAvailable, status: itemLots.status,
  }).from(itemLots).where(eq(itemLots.id, lotId)).for('update').limit(1)
  if (!lot) throw new AppError('Lot not found', 404)
  const pieces = await tx.select({ id: itemLotPieces.id, pieceNo: itemLotPieces.pieceNo, serialNo: itemLotPieces.serialNo, status: itemLotPieces.status })
    .from(itemLotPieces).where(inArray(itemLotPieces.id, ids)).orderBy(asc(itemLotPieces.id)).for('update')
  const [line] = await tx.select({
    id: itemReceiptLines.id, accepted: itemReceiptLines.qtyAccepted, rejected: itemReceiptLines.qtyRejected, reason: itemReceiptLines.rejectionReason,
  }).from(itemReceiptLines).where(and(eq(itemReceiptLines.lotId, lot.id), eq(itemReceiptLines.itemId, lot.itemId))).for('update').limit(1)
  if (!line) throw new AppError(`${lot.lotNo} has no receipt line to book this on`, 422)
  return { lot, pieces: pieces.sort((a, b) => a.pieceNo - b.pieceNo), line }
}

const nosOf = (pieces: { pieceNo: number }[]) => pieces.slice(0, 20).map((p) => p.pieceNo).join(', ') + (pieces.length > 20 ? ` … (${pieces.length})` : '')

/** Pieces found bad after they were accepted: they leave the lot's stock and wait in Dispatch → Rejects & Returns */
export const rejectLotPieces = async (pieceIds: string[], reason: string, who: Decider) => {
  const text = reason.trim()
  if (!text) throw new AppError('Give the reason: what is wrong with the pieces', 422)
  return db.transaction(async (tx) => {
    const { lot, pieces, line } = await lockForChange(tx, pieceIds)
    for (const p of pieces) { const b = rejectBlock(p.status); if (b) throw new AppError(`Piece ${p.pieceNo} ${b}`, 409) }
    const k = pieces.length
    const available = Number(lot.available)
    if (k > available + 1e-9) {
      throw new AppError(`Only ${available} of ${lot.lotNo} is still in store. Pieces already given to a batch are rejected in that batch (Production Check).`, 422)
    }
    const left = round3(available - k)
    await tx.update(itemLots).set({
      qtyAvailable: String(left), qtyReceived: String(round3(Number(lot.received) - k)),
      status: left === 0 && lot.status !== 'QUARANTINE' ? 'DEPLETED' : lot.status,
    }).where(eq(itemLots.id, lot.id))
    const stamp = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    await tx.update(itemReceiptLines).set({
      qtyAccepted: String(round3(Number(line.accepted) - k)), qtyRejected: String(round3(Number(line.rejected) + k)),
      rejectionReason: [line.reason, `${k} found bad later (${stamp}): ${text} [pieces ${nosOf(pieces)}]`].filter(Boolean).join(' · ').slice(0, 1000),
    }).where(eq(itemReceiptLines.id, line.id))
    await tx.update(itemLotPieces).set({ status: 'REJECTED', rejectReason: text.slice(0, 300) }).where(inArray(itemLotPieces.id, pieces.map((p) => p.id)))
    await tx.insert(itemLotPieceEvents).values(pieces.map((p) => ({ pieceId: p.id, lotId: lot.id, kind: 'REJECT', reason: text.slice(0, 300), createdBy: who.userId })))
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: -k,
      referenceType: 'LATE_REJECT', referenceId: line.id, referenceNo: lot.lotNo,
      notes: `Rejected by quality after receipt (pieces ${nosOf(pieces)}): ${text}`, userId: who.userId,
    })
    return { lotNo: lot.lotNo, count: k, left }
  })
}

/** Rejected pieces put back as OK (a wrong rejection, or the piece was measured again and is fine): the stock comes back */
export const restoreLotPieces = async (pieceIds: string[], reason: string, who: Decider, as: 'OK' | 'REWORK' = 'OK') => {
  const text = reason.trim()
  if (!text) throw new AppError('Give the reason the pieces are put back', 422)
  return db.transaction(async (tx) => {
    const { lot, pieces, line } = await lockForChange(tx, pieceIds)
    for (const p of pieces) { const b = restoreBlock(p.status); if (b) throw new AppError(`Piece ${p.pieceNo} ${b}`, 409) }
    const k = pieces.length
    const [ret] = await tx.select({ q: sql<string>`coalesce(sum(${materialReturns.qty}), 0)::text` }).from(materialReturns).where(eq(materialReturns.receiptLineId, line.id))
    const [scr] = await tx.select({ q: sql<string>`coalesce(sum(${rejectScraps.qty}), 0)::text` }).from(rejectScraps).where(eq(rejectScraps.receiptLineId, line.id))
    const pending = Number(line.rejected) - Number(ret?.q ?? 0) - Number(scr?.q ?? 0)
    const block = settledBlock(pending, k)
    if (block) throw new AppError(block, 409)
    const now = round3(Number(lot.available) + k)
    await tx.update(itemLots).set({
      qtyAvailable: String(now), qtyReceived: String(round3(Number(lot.received) + k)),
      status: lot.status === 'DEPLETED' ? 'AVAILABLE' : lot.status,
    }).where(eq(itemLots.id, lot.id))
    await tx.update(itemReceiptLines).set({
      qtyAccepted: String(round3(Number(line.accepted) + k)), qtyRejected: String(round3(Number(line.rejected) - k)),
    }).where(eq(itemReceiptLines.id, line.id))
    await tx.update(itemLotPieces).set({ status: as, rejectReason: as === 'REWORK' ? text.slice(0, 300) : null }).where(inArray(itemLotPieces.id, pieces.map((p) => p.id)))
    await tx.insert(itemLotPieceEvents).values(pieces.map((p) => ({ pieceId: p.id, lotId: lot.id, kind: as === 'REWORK' ? 'REWORK' : 'RESTORE', reason: text.slice(0, 300), createdBy: who.userId })))
    await recordItemMovement(tx, {
      itemId: lot.itemId, lotId: lot.id, ownerType: lot.ownerType, customerId: lot.customerId, txnType: 'ADJUSTMENT', qty: k,
      referenceType: 'LATE_REJECT', referenceId: line.id, referenceNo: lot.lotNo,
      notes: `Put back as OK by quality (pieces ${nosOf(pieces)}): ${text}`, userId: who.userId,
    })
    return { lotNo: lot.lotNo, count: k, available: now }
  })
}

/** Flags OK pieces as needing rework (they stay in the lot's stock), or clears the flag. No stock moves; the reason is kept. */
export const reworkLotPieces = async (pieceIds: string[], reason: string, who: Decider, to: 'REWORK' | 'OK') => {
  const text = reason.trim()
  if (!text) throw new AppError('Give the reason', 422)
  return db.transaction(async (tx) => {
    const { lot, pieces } = await lockForChange(tx, pieceIds)
    for (const p of pieces) { const b = to === 'REWORK' ? reworkBlock(p.status) : reworkDoneBlock(p.status); if (b) throw new AppError(`Piece ${p.pieceNo} ${b}`, 409) }
    await tx.update(itemLotPieces).set({ status: to, rejectReason: to === 'REWORK' ? text.slice(0, 300) : null }).where(inArray(itemLotPieces.id, pieces.map((p) => p.id)))
    await tx.insert(itemLotPieceEvents).values(pieces.map((p) => ({ pieceId: p.id, lotId: lot.id, kind: to === 'REWORK' ? 'REWORK' : 'REWORKED', reason: text.slice(0, 300), createdBy: who.userId })))
    return { lotNo: lot.lotNo, count: pieces.length }
  })
}
