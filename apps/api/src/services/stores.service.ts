import { eq, and, or, ilike, count, desc, asc, sql, inArray } from 'drizzle-orm'
import { db } from '../config/database'
import { materialLots, stockLedger, materialIssues, materials, goodsReceipts, jobCards, lotPieces } from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'
import type { SQL } from 'drizzle-orm'

export const storesService = {
  async getCurrentStock(params: { page?: number; pageSize?: number; search?: string } = {}) {
    const { page = 1, pageSize = 20, search } = params
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = [eq(materials.isActive, true)]
    if (search) {
      const s = `%${search}%`
      const sc = or(ilike(materials.name, s), ilike(materials.code, s))
      if (sc) conditions.push(sc)
    }
    const where = conditions.length > 1 ? and(...conditions) : conditions[0]

    const rows = await db
      .select({
        materialId: materials.id,
        code: materials.code,
        name: materials.name,
        materialType: materials.materialType,
        unit: materials.unit,
        minStockQty: materials.minStockQty,
        reorderQty: materials.reorderQty,
        totalAvailable: sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)::text`,
        lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(where)
      .groupBy(materials.id)
      .limit(pageSize)
      .offset(offset)
      .orderBy(materials.name)

    const [{ total }] = await db.select({ total: count() }).from(materials).where(where)

    const items = rows.map((r) => {
      const available = Number(r.totalAvailable)
      const minStock = Number(r.minStockQty ?? 0)
      let stockStatus: 'OUT' | 'LOW' | 'OK' = 'OK'
      if (available === 0) stockStatus = 'OUT'
      else if (minStock > 0 && available <= minStock) stockStatus = 'LOW'
      return { ...r, totalAvailable: available, stockStatus }
    })

    return { items, total: Number(total), page, pageSize }
  },

  async getMaterialLots(materialId: string) {
    return db
      .select({
        id: materialLots.id,
        lotNo: materialLots.lotNo,
        qtyAvailable: materialLots.qtyAvailable,
        unit: materialLots.unit,
        status: materialLots.status,
        storageLocation: materialLots.storageLocation,
        expiryDate: materialLots.expiryDate,
      })
      .from(materialLots)
      .where(and(eq(materialLots.materialId, materialId), eq(materialLots.status, 'AVAILABLE')))
      .orderBy(asc(materialLots.createdAt)) // FIFO — oldest received first
  },

  async listMaterialLots(params: { page?: number; pageSize?: number; search?: string; materialId?: string }) {
    const { page = 1, pageSize = 20, search, materialId } = params
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = []
    if (materialId) conditions.push(eq(materialLots.materialId, materialId))
    if (search) {
      const s = `%${search}%`
      const sc = or(ilike(materialLots.lotNo, s), ilike(materials.name, s), ilike(materials.code, s))
      if (sc) conditions.push(sc)
    }
    const where = conditions.length ? and(...conditions) : undefined

    const lots = await db
      .select({
        id: materialLots.id,
        lotNo: materialLots.lotNo,
        materialId: materialLots.materialId,
        grId: materialLots.grId,
        qtyReceived: materialLots.qtyReceived,
        qtyAvailable: materialLots.qtyAvailable,
        unit: materialLots.unit,
        supplierLotNo: materialLots.supplierLotNo,
        expiryDate: materialLots.expiryDate,
        storageLocation: materialLots.storageLocation,
        status: materialLots.status,
        createdAt: materialLots.createdAt,
        material: { id: materials.id, code: materials.code, name: materials.name, materialType: materials.materialType },
        grnNo: goodsReceipts.grnNo,
      })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(materialLots.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .where(where)

    return { items: lots, total: Number(total), page, pageSize }
  },

  async getLot(id: string) {
    const [lot] = await db
      .select({
        id: materialLots.id,
        lotNo: materialLots.lotNo,
        materialId: materialLots.materialId,
        grId: materialLots.grId,
        qtyReceived: materialLots.qtyReceived,
        qtyAvailable: materialLots.qtyAvailable,
        unit: materialLots.unit,
        supplierLotNo: materialLots.supplierLotNo,
        expiryDate: materialLots.expiryDate,
        storageLocation: materialLots.storageLocation,
        status: materialLots.status,
        createdAt: materialLots.createdAt,
        material: { id: materials.id, code: materials.code, name: materials.name, unit: materials.unit },
        grnNo: goodsReceipts.grnNo,
      })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
      .where(eq(materialLots.id, id))
      .limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    return lot
  },

  async updateLotStatus(id: string, status: string) {
    const [lot] = await db.select().from(materialLots).where(eq(materialLots.id, id)).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    const [updated] = await db
      .update(materialLots)
      .set({ status: status as 'AVAILABLE' | 'DEPLETED' | 'QUARANTINE' | 'REJECTED' })
      .where(eq(materialLots.id, id))
      .returning()
    return updated
  },

  async adjustStock(lotId: string, qty: string, notes: string, createdBy: string) {
    const [lot] = await db.select().from(materialLots).where(eq(materialLots.id, lotId)).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)

    const newQty = Number(lot.qtyAvailable) + Number(qty)
    if (newQty < 0) throw new AppError('Insufficient stock for adjustment', 400)

    await db
      .update(materialLots)
      .set({ qtyAvailable: String(newQty), status: newQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
      .where(eq(materialLots.id, lotId))

    // Use material-wide balance for ledger
    const [balRow] = await db
      .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
      .from(materialLots)
      .where(and(eq(materialLots.materialId, lot.materialId), eq(materialLots.status, 'AVAILABLE')))

    await db.insert(stockLedger).values({
      materialId: lot.materialId,
      lotId,
      txnType: 'ADJUSTMENT',
      qty: String(qty),
      referenceType: 'MANUAL',
      txnDate: new Date(),
      balanceAfter: balRow?.total ?? String(newQty),
      notes,
      createdBy,
    })

    return { lotId, adjustedBy: qty, newBalance: newQty }
  },

  async getStockLedger(params: { page?: number; pageSize?: number; materialId?: string }) {
    const { page = 1, pageSize = 30, materialId } = params
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = []
    if (materialId) conditions.push(eq(stockLedger.materialId, materialId))
    const where = conditions.length ? and(...conditions) : undefined

    const ledger = await db
      .select({
        id: stockLedger.id,
        materialId: stockLedger.materialId,
        lotId: stockLedger.lotId,
        txnType: stockLedger.txnType,
        qty: stockLedger.qty,
        referenceId: stockLedger.referenceId,
        referenceType: stockLedger.referenceType,
        txnDate: stockLedger.txnDate,
        balanceAfter: stockLedger.balanceAfter,
        notes: stockLedger.notes,
        material: { name: materials.name, code: materials.code, unit: materials.unit },
        lotNo: materialLots.lotNo,
      })
      .from(stockLedger)
      .leftJoin(materials, eq(stockLedger.materialId, materials.id))
      .leftJoin(materialLots, eq(stockLedger.lotId, materialLots.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(stockLedger.txnDate))

    const [{ total }] = await db.select({ total: count() }).from(stockLedger).where(where)

    return { items: ledger, total: Number(total), page, pageSize }
  },

  async listMaterialIssues(params: { page?: number; pageSize?: number; jobCardId?: string }) {
    const { page = 1, pageSize = 20, jobCardId } = params
    const offset = (page - 1) * pageSize

    const conditions: SQL[] = []
    if (jobCardId) conditions.push(eq(materialIssues.jobCardId, jobCardId))
    const where = conditions.length ? and(...conditions) : undefined

    const issues = await db
      .select({
        id: materialIssues.id,
        issueNo: materialIssues.issueNo,
        jobCardId: materialIssues.jobCardId,
        materialLotId: materialIssues.materialLotId,
        materialId: materialIssues.materialId,
        qtyIssued: materialIssues.qtyIssued,
        issuedBy: materialIssues.issuedBy,
        issuedAt: materialIssues.issuedAt,
        material: { name: materials.name, code: materials.code, unit: materials.unit },
        lotNo: materialLots.lotNo,
        jcNo: jobCards.jcNo,
      })
      .from(materialIssues)
      .leftJoin(materials, eq(materialIssues.materialId, materials.id))
      .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
      .leftJoin(jobCards, eq(materialIssues.jobCardId, jobCards.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(materialIssues.issuedAt))

    const [{ total }] = await db.select({ total: count() }).from(materialIssues).where(where)

    return { items: issues, total: Number(total), page, pageSize }
  },

  async issueMaterial(data: {
    jobCardId: string
    materialLotId: string
    materialId: string
    qtyIssued: string
    issuedBy: string
  }) {
    // Verify job card exists and is in an issuable state
    const [jc] = await db.select({ id: jobCards.id, status: jobCards.status }).from(jobCards).where(eq(jobCards.id, data.jobCardId)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)
    if (jc.status === 'COMPLETED') {
      throw new AppError(`Cannot issue material to a ${jc.status} job card`, 400)
    }

    const [lot] = await db.select().from(materialLots).where(eq(materialLots.id, data.materialLotId)).limit(1)
    if (!lot) throw new AppError('Material lot not found', 404)
    if (lot.status !== 'AVAILABLE') throw new AppError('Lot is not available for issuance', 400)
    if (Number(lot.qtyAvailable) < Number(data.qtyIssued)) {
      throw new AppError(`Insufficient stock in lot (available: ${Number(lot.qtyAvailable)})`, 400)
    }

    const issueNo = await generateNumber('MATERIAL_ISSUE')
    const [issue] = await db.insert(materialIssues).values({ ...data, issueNo }).returning()

    // Deduct from lot
    const newLotQty = Number(lot.qtyAvailable) - Number(data.qtyIssued)
    await db
      .update(materialLots)
      .set({ qtyAvailable: String(newLotQty), status: newLotQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
      .where(eq(materialLots.id, data.materialLotId))

    // Material-wide balance for ledger (query after update so it reflects new state)
    const [balRow] = await db
      .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
      .from(materialLots)
      .where(and(eq(materialLots.materialId, data.materialId), eq(materialLots.status, 'AVAILABLE')))

    await db.insert(stockLedger).values({
      materialId: data.materialId,
      lotId: data.materialLotId,
      txnType: 'ISSUE',
      qty: String(-Number(data.qtyIssued)),
      referenceId: data.jobCardId,
      referenceType: 'JOB_CARD',
      txnDate: new Date(),
      balanceAfter: balRow?.total ?? '0',
      createdBy: data.issuedBy,
    })

    // Auto-generate pieces for this lot and assign qty to the job card (non-fatal)
    try {
      await storesService.assignPiecesToJobCard(data.materialLotId, data.jobCardId, Number(data.qtyIssued))
    } catch {
      // best-effort — pieces will be generated on-demand when operator logs
    }

    return issue
  },

  async returnMaterial(data: {
    materialLotId: string
    materialId: string
    qtyReturned: string
    jobCardId?: string
    notes: string
    returnedBy: string
  }) {
    if (!data.notes?.trim()) throw new AppError('Return reason / notes are required', 400)
    const [lot] = await db.select().from(materialLots).where(eq(materialLots.id, data.materialLotId)).limit(1)
    if (!lot) throw new AppError('Material lot not found', 404)

    const newLotQty = Number(lot.qtyAvailable) + Number(data.qtyReturned)
    await db
      .update(materialLots)
      .set({ qtyAvailable: String(newLotQty), status: 'AVAILABLE' })
      .where(eq(materialLots.id, data.materialLotId))

    const [balRow] = await db
      .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
      .from(materialLots)
      .where(and(eq(materialLots.materialId, data.materialId), eq(materialLots.status, 'AVAILABLE')))

    await db.insert(stockLedger).values({
      materialId: data.materialId,
      lotId: data.materialLotId,
      txnType: 'RETURN',
      qty: data.qtyReturned,
      referenceId: data.jobCardId,
      referenceType: data.jobCardId ? 'JOB_CARD' : 'MANUAL',
      txnDate: new Date(),
      balanceAfter: balRow?.total ?? '0',
      notes: data.notes,
      createdBy: data.returnedBy,
    })

    return { success: true, newBalance: newLotQty }
  },

  async getIssuesByJobCard(jobCardId: string) {
    return db
      .select({
        id: materialIssues.id,
        issueNo: materialIssues.issueNo,
        jobCardId: materialIssues.jobCardId,
        materialLotId: materialIssues.materialLotId,
        materialId: materialIssues.materialId,
        qtyIssued: materialIssues.qtyIssued,
        issuedBy: materialIssues.issuedBy,
        issuedAt: materialIssues.issuedAt,
        material: { name: materials.name, code: materials.code, unit: materials.unit },
        lotNo: materialLots.lotNo,
      })
      .from(materialIssues)
      .leftJoin(materials, eq(materialIssues.materialId, materials.id))
      .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
      .where(eq(materialIssues.jobCardId, jobCardId))
  },

  // ── Piece-level traceability ────────────────────────────────────────────────

  async generateLotPieces(lotId: string) {
    const [lot] = await db.select().from(materialLots).where(eq(materialLots.id, lotId)).limit(1)
    if (!lot) throw new AppError('Lot not found', 404)

    const pieceCount = Math.floor(Number(lot.qtyReceived))
    if (pieceCount <= 0) throw new AppError('Lot has no pieces to generate', 400)

    const [{ existing }] = await db
      .select({ existing: count() })
      .from(lotPieces)
      .where(eq(lotPieces.lotId, lotId))

    if (Number(existing) > 0) {
      return { alreadyGenerated: true, count: Number(existing) }
    }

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
  },

  async ensureLotPieces(lotId: string): Promise<void> {
    const [{ existing }] = await db
      .select({ existing: count() })
      .from(lotPieces)
      .where(eq(lotPieces.lotId, lotId))
    if (Number(existing) === 0) {
      await storesService.generateLotPieces(lotId)
    }
  },

  async getLotPieces(lotId: string, params: { status?: string; jobCardId?: string; page?: number; pageSize?: number } = {}) {
    const { page = 1, pageSize = 100, status, jobCardId } = params
    const offset = (page - 1) * pageSize

    const conditions = [eq(lotPieces.lotId, lotId)]
    if (status) conditions.push(eq(lotPieces.status, status as typeof lotPieces.$inferSelect['status']))
    if (jobCardId) conditions.push(eq(lotPieces.jobCardId, jobCardId))

    const pieces = await db
      .select()
      .from(lotPieces)
      .where(and(...conditions))
      .orderBy(lotPieces.sequence)
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(lotPieces)
      .where(and(...conditions))

    // Summary counts
    const summary = await db
      .select({ status: lotPieces.status, cnt: count() })
      .from(lotPieces)
      .where(eq(lotPieces.lotId, lotId))
      .groupBy(lotPieces.status)

    const counts = Object.fromEntries(summary.map((s) => [s.status, Number(s.cnt)]))

    return { items: pieces, total: Number(total), page, pageSize, counts }
  },

  async getJobCardPieces(jobCardId: string) {
    const pieces = await db
      .select({
        id: lotPieces.id,
        pieceNo: lotPieces.pieceNo,
        sequence: lotPieces.sequence,
        status: lotPieces.status,
        processedAt: lotPieces.processedAt,
        rejectReason: lotPieces.rejectReason,
        lotNo: materialLots.lotNo,
        lotId: lotPieces.lotId,
      })
      .from(lotPieces)
      .leftJoin(materialLots, eq(lotPieces.lotId, materialLots.id))
      .where(eq(lotPieces.jobCardId, jobCardId))
      .orderBy(lotPieces.sequence)

    const summary = pieces.reduce((acc, p) => {
      acc[p.status] = (acc[p.status] ?? 0) + 1
      return acc
    }, {} as Record<string, number>)

    return { pieces, summary }
  },

  async assignPiecesToJobCard(lotId: string, jobCardId: string, qty: number): Promise<number> {
    await storesService.ensureLotPieces(lotId)

    const available = await db
      .select({ id: lotPieces.id })
      .from(lotPieces)
      .where(and(eq(lotPieces.lotId, lotId), eq(lotPieces.status, 'UNPROCESSED')))
      .orderBy(lotPieces.sequence)
      .limit(qty)

    if (available.length === 0) return 0

    const pieceIds = available.map((p) => p.id)
    await db
      .update(lotPieces)
      .set({ status: 'IN_PROCESS', jobCardId })
      .where(inArray(lotPieces.id, pieceIds))

    return pieceIds.length
  },

  async updatePiecesFromLog(
    jobCardId: string,
    goodQty: number,
    rejectQty: number,
    rejectReason: string | null,
    operatorId?: string,
    machineId?: string,
  ): Promise<void> {
    const now = new Date()

    if (goodQty > 0) {
      const toMark = await db
        .select({ id: lotPieces.id })
        .from(lotPieces)
        .where(and(eq(lotPieces.jobCardId, jobCardId), eq(lotPieces.status, 'IN_PROCESS')))
        .orderBy(lotPieces.sequence)
        .limit(goodQty)

      if (toMark.length > 0) {
        await db
          .update(lotPieces)
          .set({ status: 'OK', processedBy: operatorId, machineId, processedAt: now })
          .where(inArray(lotPieces.id, toMark.map((p) => p.id)))
      }
    }

    if (rejectQty > 0) {
      const toMark = await db
        .select({ id: lotPieces.id })
        .from(lotPieces)
        .where(and(eq(lotPieces.jobCardId, jobCardId), eq(lotPieces.status, 'IN_PROCESS')))
        .orderBy(lotPieces.sequence)
        .limit(rejectQty)

      if (toMark.length > 0) {
        await db
          .update(lotPieces)
          .set({ status: 'REJECTED', processedBy: operatorId, machineId, processedAt: now, rejectReason: rejectReason ?? undefined })
          .where(inArray(lotPieces.id, toMark.map((p) => p.id)))
      }
    }
  },

  async getLowStockMaterials() {
    const rows = await db
      .select({
        id: materials.id,
        code: materials.code,
        name: materials.name,
        materialType: materials.materialType,
        unit: materials.unit,
        minStockQty: materials.minStockQty,
        reorderQty: materials.reorderQty,
        totalAvailable: sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)::text`,
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(and(eq(materials.isActive, true)))
      .groupBy(materials.id)

    return rows.filter(
      (r) => r.minStockQty != null && Number(r.totalAvailable) <= Number(r.minStockQty),
    )
  },
}
