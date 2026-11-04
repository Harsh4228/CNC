// Piece-level stock booking: generating a lot's piece IDs, assigning pieces to a job card on issue,
// and marking them OK / REJECTED from production logs (called by shopfloor).
import { eq, and, count, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, lotPieces } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'

export const generateLotPieces = async (lotId: string) => {
  const [lot] = await db
    .select({ id: materialLots.id, lotNo: materialLots.lotNo, qtyReceived: materialLots.qtyReceived })
    .from(materialLots)
    .where(eq(materialLots.id, lotId))
    .limit(1)
  if (!lot) throw new AppError('Lot not found', 404)

  const pieceCount = Math.floor(Number(lot.qtyReceived))
  if (pieceCount <= 0) throw new AppError('Lot has no pieces to generate', 400)

  const [{ existing }] = await db.select({ existing: count() }).from(lotPieces).where(eq(lotPieces.lotId, lotId))
  if (Number(existing) > 0) return { alreadyGenerated: true, count: Number(existing) }

  const pieces = Array.from({ length: pieceCount }, (_, i) => ({
    pieceNo: `${lot.lotNo}-${String(i + 1).padStart(3, '0')}`,
    lotId,
    sequence: i + 1,
  }))

  // Insert in batches of 500 to avoid parameter limits
  for (let i = 0; i < pieces.length; i += 500) {
    await db.insert(lotPieces).values(pieces.slice(i, i + 500))
  }

  return { generated: pieceCount, lotNo: lot.lotNo }
}

export const ensureLotPieces = async (lotId: string): Promise<void> => {
  const [{ existing }] = await db.select({ existing: count() }).from(lotPieces).where(eq(lotPieces.lotId, lotId))
  if (Number(existing) === 0) await generateLotPieces(lotId)
}

export const assignPiecesToJobCard = async (lotId: string, jobCardId: string, qty: number): Promise<number> => {
  if (qty <= 0) return 0
  await ensureLotPieces(lotId)

  // Locked and skipped: two issues at once can never take the same pieces
  return db.transaction(async (tx) => {
    const available = await tx
      .select({ id: lotPieces.id })
      .from(lotPieces)
      .where(and(eq(lotPieces.lotId, lotId), eq(lotPieces.status, 'UNPROCESSED')))
      .orderBy(lotPieces.sequence)
      .limit(qty)
      .for('update', { skipLocked: true })
    if (available.length === 0) return 0

    const pieceIds = available.map((p) => p.id)
    await tx.update(lotPieces).set({ status: 'IN_PROCESS', jobCardId }).where(inArray(lotPieces.id, pieceIds))
    return pieceIds.length
  })
}

export const updatePiecesFromLog = async (
  jobCardId: string,
  goodQty: number,
  rejectQty: number,
  rejectReason: string | null,
  operatorId?: string,
  machineId?: string,
): Promise<void> => {
  const now = new Date()
  const nextInProcess = (limit: number) => db
    .select({ id: lotPieces.id })
    .from(lotPieces)
    .where(and(eq(lotPieces.jobCardId, jobCardId), eq(lotPieces.status, 'IN_PROCESS')))
    .orderBy(lotPieces.sequence)
    .limit(limit)

  if (goodQty > 0) {
    const toMark = await nextInProcess(goodQty)
    if (toMark.length > 0) {
      await db
        .update(lotPieces)
        .set({ status: 'OK', processedBy: operatorId, machineId, processedAt: now })
        .where(inArray(lotPieces.id, toMark.map((p) => p.id)))
    }
  }

  if (rejectQty > 0) {
    const toMark = await nextInProcess(rejectQty)
    if (toMark.length > 0) {
      await db
        .update(lotPieces)
        .set({ status: 'REJECTED', processedBy: operatorId, machineId, processedAt: now, rejectReason: rejectReason ?? undefined })
        .where(inArray(lotPieces.id, toMark.map((p) => p.id)))
    }
  }
}
