import { eq, and, or, ilike, count, desc, asc, sql, inArray, gte } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, stockLedger, materialIssues, materials, goodsReceipts, jobCards, lotPieces } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import type {
  StockQuery, LotListQuery, LotPiecesQuery, LedgerQuery, IssueListQuery, IssueMaterialInput, ReturnMaterialInput,
} from './stores.validators'

// ── Helpers ───────────────────────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type LotStatus = typeof materialLots.$inferSelect['status']

const round3 = (n: number) => Math.round(n * 1000) / 1000
const pageOf = (q: { page?: number; pageSize?: number }, defaultSize = 20) => {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? defaultSize
  return { page, pageSize, offset: (page - 1) * pageSize }
}
const whereOf = (conditions: (SQL | undefined)[]) => {
  const c = conditions.filter((x): x is SQL => !!x)
  return c.length ? and(...c) : undefined
}

const availableQtySql = sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)`

type StockStatus = 'OUT' | 'LOW' | 'OK'
/** OUT = nothing available, LOW = at or below min stock, OK otherwise. */
const stockStatusOf = (available: number, minStock: number): StockStatus =>
  available === 0 ? 'OUT' : minStock > 0 && available <= minStock ? 'LOW' : 'OK'

const isExpired = (expiryDate: Date | null, now = new Date()) => !!expiryDate && expiryDate < now

/** Material-wide available balance, used for ledger `balanceAfter`. */
const availableBalance = async (tx: Tx, materialId: string) => {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${materialLots.qtyAvailable}), 0)` })
    .from(materialLots)
    .where(and(eq(materialLots.materialId, materialId), eq(materialLots.status, 'AVAILABLE')))
  return row?.total ?? '0'
}

/** New lot status after its quantity changes: 0 → DEPLETED, DEPLETED with stock → AVAILABLE, else unchanged. */
const statusAfterQtyChange = sql`case
  when ${materialLots.qtyAvailable} = 0 then 'DEPLETED'::lot_status
  when ${materialLots.status} = 'DEPLETED' then 'AVAILABLE'::lot_status
  else ${materialLots.status} end`

const lotColumns = {
  id: materialLots.id,
  lotNo: materialLots.lotNo,
  materialId: materialLots.materialId,
  qtyReceived: materialLots.qtyReceived,
  qtyAvailable: materialLots.qtyAvailable,
  unit: materialLots.unit,
  supplierLotNo: materialLots.supplierLotNo,
  expiryDate: materialLots.expiryDate,
  storageLocation: materialLots.storageLocation,
  status: materialLots.status,
  grnNo: goodsReceipts.grnNo,
}

const lotResult = {
  id: materialLots.id,
  lotNo: materialLots.lotNo,
  qtyAvailable: materialLots.qtyAvailable,
  status: materialLots.status,
}

// ── Service ───────────────────────────────────────────────────────────────────

export const storesService = {
  getCurrentStock: async (params: Partial<StockQuery> = {}) => {
    const { page, pageSize, offset } = pageOf(params)
    const s = params.search ? `%${params.search}%` : undefined
    const where = whereOf([
      eq(materials.isActive, true),
      s ? or(ilike(materials.name, s), ilike(materials.code, s)) : undefined,
    ])

    const rows = await db
      .select({
        materialId: materials.id,
        code: materials.code,
        name: materials.name,
        materialType: materials.materialType,
        unit: materials.unit,
        minStockQty: materials.minStockQty,
        reorderQty: materials.reorderQty,
        totalAvailable: sql<string>`${availableQtySql}::text`,
        lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(where)
      .groupBy(materials.id)
      .orderBy(materials.name)
      .limit(pageSize)
      .offset(offset)

    // Counts over every matching material (not just this page)
    const perMaterial = db
      .select({
        minStock: sql<string>`coalesce(${materials.minStockQty}, 0)`.as('min_stock'),
        available: availableQtySql.as('available'),
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(where)
      .groupBy(materials.id)
      .as('per_material')

    const [agg] = await db
      .select({
        total: count(),
        outCount: sql<number>`count(*) filter (where ${perMaterial.available} = 0)::int`,
        lowCount: sql<number>`count(*) filter (where ${perMaterial.available} > 0 and ${perMaterial.minStock} > 0 and ${perMaterial.available} <= ${perMaterial.minStock})::int`,
      })
      .from(perMaterial)

    const items = rows.map((r) => {
      const available = Number(r.totalAvailable)
      return { ...r, totalAvailable: available, stockStatus: stockStatusOf(available, Number(r.minStockQty ?? 0)) }
    })

    return {
      items,
      total: Number(agg?.total ?? 0),
      page,
      pageSize,
      summary: {
        totalMaterials: Number(agg?.total ?? 0),
        lowCount: Number(agg?.lowCount ?? 0),
        outCount: Number(agg?.outCount ?? 0),
      },
    }
  },

  /** Available lots of a material, FIFO (oldest received first). */
  getMaterialLots: async (materialId: string) => {
    const lots = await db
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
      .orderBy(asc(materialLots.createdAt))
    const now = new Date()
    return lots.map(l => ({ ...l, isExpired: isExpired(l.expiryDate, now) }))
  },

  listMaterialLots: async (params: LotListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const s = params.search ? `%${params.search}%` : undefined
    const where = whereOf([
      params.materialId ? eq(materialLots.materialId, params.materialId) : undefined,
      params.status ? eq(materialLots.status, params.status) : undefined,
      s ? or(ilike(materialLots.lotNo, s), ilike(materials.name, s), ilike(materials.code, s)) : undefined,
    ])

    const lots = await db
      .select({ ...lotColumns, material: { code: materials.code, name: materials.name } })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
      .where(where)
      .orderBy(desc(materialLots.createdAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db
      .select({ total: count() })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .where(where)

    const now = new Date()
    return { items: lots.map(l => ({ ...l, isExpired: isExpired(l.expiryDate, now) })), total: Number(total), page, pageSize }
  },

  getLot: async (id: string) => {
    const [lot] = await db
      .select({ ...lotColumns, material: { id: materials.id, code: materials.code, name: materials.name, unit: materials.unit } })
      .from(materialLots)
      .leftJoin(materials, eq(materialLots.materialId, materials.id))
      .leftJoin(goodsReceipts, eq(materialLots.grId, goodsReceipts.id))
      .where(eq(materialLots.id, id))
      .limit(1)
    if (!lot) throw new AppError('Lot not found', 404)
    return { ...lot, isExpired: isExpired(lot.expiryDate) }
  },

  updateLotStatus: async (id: string, status: LotStatus) => {
    const [updated] = await db
      .update(materialLots)
      .set({ status })
      .where(eq(materialLots.id, id))
      .returning(lotResult)
    if (!updated) throw new AppError('Lot not found', 404)
    return updated
  },

  adjustStock: async (lotId: string, qty: number, notes: string, createdBy: string) =>
    db.transaction(async (tx) => {
      const [lot] = await tx
        .select({ id: materialLots.id, materialId: materialLots.materialId, qtyAvailable: materialLots.qtyAvailable })
        .from(materialLots)
        .where(eq(materialLots.id, lotId))
        .for('update')
        .limit(1)
      if (!lot) throw new AppError('Lot not found', 404)

      const newQty = round3(Number(lot.qtyAvailable) + qty)
      if (newQty < 0) throw new AppError('Insufficient stock for adjustment', 400)

      await tx.update(materialLots).set({ qtyAvailable: String(newQty) }).where(eq(materialLots.id, lotId))
      await tx.update(materialLots).set({ status: statusAfterQtyChange }).where(eq(materialLots.id, lotId))

      await tx.insert(stockLedger).values({
        materialId: lot.materialId,
        lotId,
        txnType: 'ADJUSTMENT',
        qty: String(qty),
        referenceType: 'MANUAL',
        txnDate: new Date(),
        balanceAfter: await availableBalance(tx, lot.materialId),
        notes,
        createdBy,
      })

      return { lotId, adjustedBy: qty, newBalance: newQty }
    }),

  getStockLedger: async (params: LedgerQuery) => {
    const { page, pageSize, offset } = pageOf(params, 30)
    const where = whereOf([
      params.materialId ? eq(stockLedger.materialId, params.materialId) : undefined,
      params.txnType ? eq(stockLedger.txnType, params.txnType) : undefined,
    ])

    const ledger = await db
      .select({
        id: stockLedger.id,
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
      .orderBy(desc(stockLedger.txnDate))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db.select({ total: count() }).from(stockLedger).where(where)
    return { items: ledger, total: Number(total), page, pageSize }
  },

  listMaterialIssues: async (params: IssueListQuery) => {
    const { page, pageSize, offset } = pageOf(params)
    const where = whereOf([params.jobCardId ? eq(materialIssues.jobCardId, params.jobCardId) : undefined])

    const issues = await db
      .select({
        id: materialIssues.id,
        issueNo: materialIssues.issueNo,
        jobCardId: materialIssues.jobCardId,
        materialId: materialIssues.materialId,
        qtyIssued: materialIssues.qtyIssued,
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
      .orderBy(desc(materialIssues.issuedAt))
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db.select({ total: count() }).from(materialIssues).where(where)
    return { items: issues, total: Number(total), page, pageSize }
  },

  issueMaterial: async (data: IssueMaterialInput & { issuedBy: string }) => {
    // Verify job card exists and is in an issuable state
    const [jc] = await db.select({ id: jobCards.id, status: jobCards.status }).from(jobCards).where(eq(jobCards.id, data.jobCardId)).limit(1)
    if (!jc) throw new AppError('Job card not found', 404)
    if (jc.status === 'COMPLETED') throw new AppError(`Cannot issue material to a ${jc.status} job card`, 400)

    const issueNo = await generateNumber('MATERIAL_ISSUE')

    const issue = await db.transaction(async (tx) => {
      // No lot chosen → oldest AVAILABLE lot of this material that can cover the quantity (FIFO)
      const lotWhere = data.materialLotId
        ? eq(materialLots.id, data.materialLotId)
        : and(
          eq(materialLots.materialId, data.materialId),
          eq(materialLots.status, 'AVAILABLE'),
          gte(materialLots.qtyAvailable, String(data.qtyIssued)),
        )
      const [lot] = await tx
        .select({ id: materialLots.id, materialId: materialLots.materialId, status: materialLots.status, qtyAvailable: materialLots.qtyAvailable })
        .from(materialLots)
        .where(lotWhere)
        .orderBy(asc(materialLots.createdAt))
        .for('update')
        .limit(1)
      if (!lot) {
        throw new AppError(data.materialLotId ? 'Material lot not found' : 'No available lot has enough stock for this quantity', data.materialLotId ? 404 : 400)
      }
      if (lot.materialId !== data.materialId) throw new AppError('Selected lot does not belong to this material', 400)
      if (lot.status !== 'AVAILABLE') throw new AppError('Lot is not available for issuance', 400)
      if (Number(lot.qtyAvailable) < data.qtyIssued) {
        throw new AppError(`Insufficient stock in lot (available: ${Number(lot.qtyAvailable)})`, 400)
      }

      const [created] = await tx.insert(materialIssues).values({
        issueNo,
        jobCardId: data.jobCardId,
        materialLotId: lot.id,
        materialId: data.materialId,
        qtyIssued: String(data.qtyIssued),
        issuedBy: data.issuedBy,
      }).returning({
        id: materialIssues.id,
        issueNo: materialIssues.issueNo,
        jobCardId: materialIssues.jobCardId,
        materialLotId: materialIssues.materialLotId,
        materialId: materialIssues.materialId,
        qtyIssued: materialIssues.qtyIssued,
        issuedAt: materialIssues.issuedAt,
      })

      const newLotQty = round3(Number(lot.qtyAvailable) - data.qtyIssued)
      await tx
        .update(materialLots)
        .set({ qtyAvailable: String(newLotQty), status: newLotQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
        .where(eq(materialLots.id, lot.id))

      await tx.insert(stockLedger).values({
        materialId: data.materialId,
        lotId: lot.id,
        txnType: 'ISSUE',
        qty: String(-data.qtyIssued),
        referenceId: data.jobCardId,
        referenceType: 'JOB_CARD',
        txnDate: new Date(),
        balanceAfter: await availableBalance(tx, data.materialId),
        createdBy: data.issuedBy,
      })

      return created
    })

    // Auto-generate pieces for this lot and assign qty to the job card (non-fatal)
    try {
      await storesService.assignPiecesToJobCard(issue.materialLotId, data.jobCardId, Math.floor(data.qtyIssued))
    } catch {
      // best-effort — pieces will be generated on-demand when operator logs
    }

    return issue
  },

  returnMaterial: async (data: ReturnMaterialInput & { returnedBy: string }) =>
    db.transaction(async (tx) => {
      const [lot] = await tx
        .select({ id: materialLots.id, materialId: materialLots.materialId, qtyAvailable: materialLots.qtyAvailable })
        .from(materialLots)
        .where(eq(materialLots.id, data.materialLotId))
        .for('update')
        .limit(1)
      if (!lot) throw new AppError('Material lot not found', 404)
      if (lot.materialId !== data.materialId) throw new AppError('Selected lot does not belong to this material', 400)

      const newLotQty = round3(Number(lot.qtyAvailable) + data.qtyReturned)
      await tx.update(materialLots).set({ qtyAvailable: String(newLotQty) }).where(eq(materialLots.id, lot.id))
      // A depleted lot becomes available again; quarantined / rejected lots keep their status
      await tx.update(materialLots).set({ status: statusAfterQtyChange }).where(eq(materialLots.id, lot.id))

      await tx.insert(stockLedger).values({
        materialId: data.materialId,
        lotId: lot.id,
        txnType: 'RETURN',
        qty: String(data.qtyReturned),
        referenceId: data.jobCardId ?? null,
        referenceType: data.jobCardId ? 'JOB_CARD' : 'MANUAL',
        txnDate: new Date(),
        balanceAfter: await availableBalance(tx, data.materialId),
        notes: data.notes,
        createdBy: data.returnedBy,
      })

      return { success: true, newBalance: newLotQty }
    }),

  getIssuesByJobCard: (jobCardId: string) =>
    db
      .select({
        id: materialIssues.id,
        issueNo: materialIssues.issueNo,
        jobCardId: materialIssues.jobCardId,
        materialLotId: materialIssues.materialLotId,
        materialId: materialIssues.materialId,
        qtyIssued: materialIssues.qtyIssued,
        issuedAt: materialIssues.issuedAt,
        material: { name: materials.name, code: materials.code, unit: materials.unit },
        lotNo: materialLots.lotNo,
      })
      .from(materialIssues)
      .leftJoin(materials, eq(materialIssues.materialId, materials.id))
      .leftJoin(materialLots, eq(materialIssues.materialLotId, materialLots.id))
      .where(eq(materialIssues.jobCardId, jobCardId))
      .orderBy(desc(materialIssues.issuedAt)),

  // ── Piece-level traceability ────────────────────────────────────────────────

  generateLotPieces: async (lotId: string) => {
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
  },

  ensureLotPieces: async (lotId: string): Promise<void> => {
    const [{ existing }] = await db.select({ existing: count() }).from(lotPieces).where(eq(lotPieces.lotId, lotId))
    if (Number(existing) === 0) await storesService.generateLotPieces(lotId)
  },

  getLotPieces: async (lotId: string, params: Partial<LotPiecesQuery> = {}) => {
    const { page, pageSize, offset } = pageOf(params, 100)
    const where = whereOf([
      eq(lotPieces.lotId, lotId),
      params.status ? eq(lotPieces.status, params.status) : undefined,
      params.jobCardId ? eq(lotPieces.jobCardId, params.jobCardId) : undefined,
    ])

    const pieces = await db
      .select({
        id: lotPieces.id,
        pieceNo: lotPieces.pieceNo,
        sequence: lotPieces.sequence,
        status: lotPieces.status,
        jobCardId: lotPieces.jobCardId,
        processedAt: lotPieces.processedAt,
        rejectReason: lotPieces.rejectReason,
      })
      .from(lotPieces)
      .where(where)
      .orderBy(lotPieces.sequence)
      .limit(pageSize)
      .offset(offset)

    const [{ total }] = await db.select({ total: count() }).from(lotPieces).where(where)

    // Summary counts per status (whole lot)
    const summary = await db
      .select({ status: lotPieces.status, cnt: count() })
      .from(lotPieces)
      .where(eq(lotPieces.lotId, lotId))
      .groupBy(lotPieces.status)
    const counts = Object.fromEntries(summary.map((s) => [s.status, Number(s.cnt)]))

    return { items: pieces, total: Number(total), page, pageSize, counts }
  },

  getJobCardPieces: async (jobCardId: string) => {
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

  assignPiecesToJobCard: async (lotId: string, jobCardId: string, qty: number): Promise<number> => {
    if (qty <= 0) return 0
    await storesService.ensureLotPieces(lotId)

    const available = await db
      .select({ id: lotPieces.id })
      .from(lotPieces)
      .where(and(eq(lotPieces.lotId, lotId), eq(lotPieces.status, 'UNPROCESSED')))
      .orderBy(lotPieces.sequence)
      .limit(qty)
    if (available.length === 0) return 0

    const pieceIds = available.map((p) => p.id)
    await db.update(lotPieces).set({ status: 'IN_PROCESS', jobCardId }).where(inArray(lotPieces.id, pieceIds))
    return pieceIds.length
  },

  updatePiecesFromLog: async (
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
  },

  /** Materials at or below min stock, with the shortfall and a reorder suggestion. */
  getLowStockMaterials: async () => {
    const rows = await db
      .select({
        id: materials.id,
        code: materials.code,
        name: materials.name,
        materialType: materials.materialType,
        unit: materials.unit,
        minStockQty: materials.minStockQty,
        reorderQty: materials.reorderQty,
        totalAvailable: sql<string>`${availableQtySql}::text`,
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(eq(materials.isActive, true))
      .groupBy(materials.id)
      .having(sql`${materials.minStockQty} is not null and ${availableQtySql} <= ${materials.minStockQty}`)
      .orderBy(materials.name)

    return rows.map(r => {
      const available = Number(r.totalAvailable)
      const minStock = Number(r.minStockQty ?? 0)
      const shortfall = round3(Math.max(minStock - available, 0))
      return {
        ...r,
        totalAvailable: available,
        stockStatus: stockStatusOf(available, minStock),
        shortfall,
        // Order the configured reorder qty, but never less than what brings stock back to min
        suggestedOrderQty: round3(Math.max(Number(r.reorderQty ?? 0), shortfall)),
      }
    })
  },
}
