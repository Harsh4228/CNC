// Cutting bars into pieces (Stores → Cut bars). One cut takes whole bars out of a bar lot, makes pieces for a batch,
// and settles every leftover: kept for reuse (a remnant lot of its own, offered first next time) or scrapped (scrap
// stock, source OFFCUT). Everything happens in one transaction: lot balance, ledger, remnants, scrap, the batch's
// material issue and the cut record. The rules are pure (barCut.rules.ts).
import { and, asc, desc, eq, gt, like, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  barCutGroups, barCuts, employees, itemBom, items, machines, materialIssues, materialLots, materials, stockLedger, users, workOrders,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { generateNumber } from '@/utils/numberSequence'
import { auditInTx } from '@/modules/auth/audit'
import { recordScrap, scrapOnHand } from '@/modules/scrap/scrapLedger'
import { bomRawMaterial } from '@/modules/master/itemScrap'
import type { Tx } from './stores.types'
import { availableBalance } from './stores.helpers'
import { piecesPerBar, round3, suggestedDecision, workOutCut, type CutGroupInput } from './barCut.rules'

type Db = typeof db | Tx

/** The item to cut for: through its batch, or directly. */
const itemAndBatch = async (tx: Db, woId: string | null | undefined, itemId: string | null | undefined) => {
  if (woId) {
    const [wo] = await tx.select({
      id: workOrders.id, woNo: workOrders.woNo, qty: workOrders.qty, status: workOrders.status, itemId: workOrders.itemId,
    }).from(workOrders).where(eq(workOrders.id, woId)).limit(1)
    if (!wo) throw new AppError('Batch not found', 404)
    if (['COMPLETED', 'CLOSED', 'CANCELLED'].includes(wo.status)) throw new AppError(`Batch ${wo.woNo} is ${wo.status.toLowerCase()} — bars cannot be cut for it`, 409)
    itemId = wo.itemId
    const [item] = await tx.select({ id: items.id, code: items.code, name: items.name, cutLength: items.stockLengthMm, rawMaterialId: items.rawMaterialId })
      .from(items).where(eq(items.id, itemId)).limit(1)
    return { wo, item }
  }
  if (!itemId) throw new AppError('Choose the batch or the item to cut for', 400)
  const [item] = await tx.select({ id: items.id, code: items.code, name: items.name, cutLength: items.stockLengthMm, rawMaterialId: items.rawMaterialId })
    .from(items).where(eq(items.id, itemId)).limit(1)
  if (!item) throw new AppError('Item not found', 404)
  return { wo: null, item }
}

/** The raw material of an item: the one picked on it, else the first raw material of its BOM (same rule as quoting). */
const rawMaterialOfItem = async (tx: Db, itemId: string, picked: string | null) => {
  if (picked) return picked
  const bom = await tx.select({
    materialId: itemBom.materialId, qtyPerPiece: itemBom.quantityPerPiece, unit: itemBom.unit, code: materials.code, name: materials.name,
    unitCost: materials.unitCost, materialType: materials.materialType, materialUnit: materials.unit, scrapRate: sql<string | null>`null`,
  }).from(itemBom).leftJoin(materials, eq(itemBom.materialId, materials.id)).where(eq(itemBom.itemId, itemId))
  return bomRawMaterial(bom)?.materialId ?? null
}

const kgPerBarOf = (lot: { qtyReceived: string; barsReceived: number | null }) =>
  lot.barsReceived ? Number(lot.qtyReceived) / lot.barsReceived : 0

/** What the cut screen shows once a batch or an item is chosen: its cut length, the bars to take (remnants first), pieces per bar. */
export const planBarCut = async (q: { woId?: string; itemId?: string; materialId?: string }) => {
  const { wo, item } = await itemAndBatch(db, q.woId, q.itemId)
  const materialId = q.materialId ?? await rawMaterialOfItem(db, item.id, item.rawMaterialId)
  if (!materialId) throw new AppError(`${item.code} has no raw material — pick it on the item first`, 409)
  const [mat] = await db.select({
    id: materials.id, code: materials.code, name: materials.name, shape: materials.shape, sizeMm: materials.sizeMm,
    barLengthMm: materials.barLengthMm, minRemnantMm: materials.minRemnantMm, scrapTypeId: materials.scrapTypeId,
  }).from(materials).where(eq(materials.id, materialId)).limit(1)
  if (!mat) throw new AppError('Material not found', 404)
  const cutLength = item.cutLength === null ? null : Number(item.cutLength)

  const lots = await db.select({
    id: materialLots.id, lotNo: materialLots.lotNo, isRemnant: materialLots.isRemnant, barLengthMm: materialLots.barLengthMm,
    barsAvailable: materialLots.barsAvailable, qtyReceived: materialLots.qtyReceived, barsReceived: materialLots.barsReceived,
    supplierLotNo: materialLots.supplierLotNo, storageLocation: materialLots.storageLocation,
  }).from(materialLots)
    .where(and(eq(materialLots.materialId, materialId), eq(materialLots.status, 'AVAILABLE'), gt(materialLots.barsAvailable, 0)))
    // Remnants first (they are the cheapest way to avoid new waste), then the oldest lot
    .orderBy(desc(materialLots.isRemnant), asc(materialLots.createdAt))
  const minRemnant = mat.minRemnantMm === null ? null : Number(mat.minRemnantMm)
  const bars = lots.map(l => {
    const len = Number(l.barLengthMm)
    const per = cutLength ? piecesPerBar(len, cutLength) : 0
    const left = cutLength ? Math.round((len - per * cutLength) * 10) / 10 : null
    return {
      id: l.id, lotNo: l.lotNo, isRemnant: l.isRemnant, barLengthMm: len, barsAvailable: l.barsAvailable ?? 0,
      kgPerBar: round3(kgPerBarOf(l)), supplierLotNo: l.supplierLotNo, storageLocation: l.storageLocation,
      plannedPiecesPerBar: per, plannedLeftoverMm: left,
      suggestedDecision: left === null ? 'SCRAP' as const : suggestedDecision(left, minRemnant),
    }
  })

  let cutSoFar = 0
  let needPieces: number | null = null
  if (wo) {
    const [c] = await db.select({ total: sql<string>`coalesce(sum(${barCuts.piecesCut}), 0)` }).from(barCuts).where(eq(barCuts.woId, wo.id))
    cutSoFar = Number(c?.total ?? 0)
    needPieces = Math.max(0, Number(wo.qty) - cutSoFar)
  }
  return {
    item: { id: item.id, code: item.code, name: item.name, cutLengthMm: cutLength },
    batch: wo ? { id: wo.id, woNo: wo.woNo, qty: Number(wo.qty), cutSoFar, needPieces } : null,
    material: { id: mat.id, code: mat.code, name: mat.name, shape: mat.shape, sizeMm: mat.sizeMm === null ? null : Number(mat.sizeMm), minRemnantMm: minRemnant, hasScrapType: !!mat.scrapTypeId },
    bars,
  }
}

export interface BarCutInput {
  lotId: string
  woId?: string | null
  itemId?: string | null
  groups: CutGroupInput[]
  differenceReason?: string | null
  place?: string | null
  machineId?: string | null
  notes?: string | null
}

export const createBarCut = async (tx: Tx, input: BarCutInput, userId: string) => {
  const { wo, item } = await itemAndBatch(tx, input.woId, input.itemId)
  const cutLength = item.cutLength === null ? 0 : Number(item.cutLength)
  if (!(cutLength > 0)) throw new AppError(`${item.code} has no cut length — set "Cut length" on the item first`, 409)

  const [lot] = await tx.select({
    id: materialLots.id, lotNo: materialLots.lotNo, materialId: materialLots.materialId, status: materialLots.status,
    qtyAvailable: materialLots.qtyAvailable, qtyReceived: materialLots.qtyReceived, unit: materialLots.unit,
    barLengthMm: materialLots.barLengthMm, barsAvailable: materialLots.barsAvailable, barsReceived: materialLots.barsReceived,
    isRemnant: materialLots.isRemnant, supplierLotNo: materialLots.supplierLotNo, storageLocation: materialLots.storageLocation,
  }).from(materialLots).where(eq(materialLots.id, input.lotId)).for('update').limit(1)
  if (!lot) throw new AppError('Bar lot not found', 404)
  if (lot.status !== 'AVAILABLE') throw new AppError(`Lot ${lot.lotNo} is not available`, 409)
  if (!lot.barLengthMm || !lot.barsReceived || lot.barsAvailable === null) throw new AppError(`Lot ${lot.lotNo} is not kept as bars`, 409)

  const rawMaterialId = await rawMaterialOfItem(tx, item.id, item.rawMaterialId)
  if (rawMaterialId && rawMaterialId !== lot.materialId) throw new AppError(`${item.code} is made from a different material than lot ${lot.lotNo}`, 409)
  const [mat] = await tx.select({ id: materials.id, code: materials.code, scrapTypeId: materials.scrapTypeId })
    .from(materials).where(eq(materials.id, lot.materialId)).limit(1)

  const barLen = Number(lot.barLengthMm)
  const kgPerBar = kgPerBarOf(lot)
  let result
  try { result = workOutCut(input.groups, { lengthMm: barLen, kgPerBar }, cutLength) } catch (e) { throw new AppError((e as Error).message, 400) }
  if (result.barsUsed > lot.barsAvailable) throw new AppError(`Lot ${lot.lotNo} has only ${lot.barsAvailable} bar(s) left`, 409)

  const planned = result.barsUsed * piecesPerBar(barLen, cutLength)
  const reason = input.differenceReason?.trim() || null
  if (result.piecesCut !== planned && !reason) {
    throw new AppError(`The plan was ${planned} pieces and ${result.piecesCut} were cut — say why`, 400)
  }
  if (result.scrapKg > 0 && !mat?.scrapTypeId) {
    throw new AppError(`${mat?.code ?? 'The material'} has no scrap type — set it in Master → Materials so the leftover scrap can be booked, or keep the leftovers`, 409)
  }

  const cutNo = await generateNumber('BAR_CUT', tx)

  // ── Lot: bars out ──
  const barsLeft = lot.barsAvailable - result.barsUsed
  const newQty = barsLeft === 0 ? 0 : Math.max(0, round3(Number(lot.qtyAvailable) - result.usedKg))
  await tx.update(materialLots).set({
    barsAvailable: barsLeft, qtyAvailable: String(newQty), status: barsLeft === 0 ? 'DEPLETED' : 'AVAILABLE',
  }).where(eq(materialLots.id, lot.id))
  await tx.insert(stockLedger).values({
    materialId: lot.materialId, lotId: lot.id, txnType: 'ISSUE', qty: String(-result.usedKg),
    referenceId: wo?.id ?? item.id, referenceType: 'BAR_CUT', txnDate: new Date(), balanceAfter: await availableBalance(tx, lot.materialId),
    notes: `${cutNo}: ${result.barsUsed} bar(s) cut`, createdBy: userId,
  })

  // ── Leftovers kept: one remnant lot per group; scrapped: scrap stock ──
  const base = lot.lotNo.replace(/-R\d+$/, '')
  // Serialise remnant numbering of one source bar family
  await tx.execute(sql`select 1 from material_lots where lot_no = ${base} for update`)
  const [rn] = await tx.select({ n: sql<number>`count(*)::int` }).from(materialLots).where(like(materialLots.lotNo, `${base}-R%`))
  let remnantSeq = rn?.n ?? 0
  const groupRows: { g: typeof result.groups[number]; remnantLotId: string | null }[] = []
  for (const g of result.groups) {
    let remnantLotId: string | null = null
    if (g.decision === 'REUSE') {
      remnantSeq += 1
      const kg = round3(g.leftoverKg * g.bars)
      const [r] = await tx.insert(materialLots).values({
        lotNo: `${base}-R${remnantSeq}`, materialId: lot.materialId, grId: null, qtyReceived: String(kg), qtyAvailable: String(kg), unit: lot.unit,
        supplierLotNo: lot.supplierLotNo, storageLocation: lot.storageLocation, status: 'AVAILABLE',
        barLengthMm: String(g.leftoverMm), barsReceived: g.bars, barsAvailable: g.bars, isRemnant: true, parentLotId: lot.id,
      }).returning({ id: materialLots.id })
      remnantLotId = r.id
      await tx.insert(stockLedger).values({
        materialId: lot.materialId, lotId: r.id, txnType: 'RETURN', qty: String(kg), referenceId: wo?.id ?? item.id, referenceType: 'BAR_CUT',
        txnDate: new Date(), balanceAfter: await availableBalance(tx, lot.materialId), notes: `${cutNo}: leftover kept (${g.bars} × ${g.leftoverMm} mm)`, createdBy: userId,
      })
    }
    groupRows.push({ g, remnantLotId })
  }
  if (result.scrapKg > 0 && mat?.scrapTypeId) {
    await scrapOnHand(tx, mat.scrapTypeId, true)
    // woId stays empty: the batch's own scrap is booked once when it completes (one row per batch and source)
    await recordScrap(tx, {
      scrapTypeId: mat.scrapTypeId, txnType: 'PRODUCED', source: 'OFFCUT', qtyKg: result.scrapKg, itemId: item.id, pieces: null,
      notes: `${cutNo}: leftover ends scrapped${wo ? ` (batch ${wo.woNo})` : ''}`, userId,
    })
  }

  // ── The batch is given the bar it used: what the pieces, the kerf and the scrapped ends took (kept leftovers excluded) ──
  const issuedKg = round3(result.usedKg - result.remnantKg)
  if (wo && issuedKg > 0) {
    await tx.insert(materialIssues).values({
      issueNo: await generateNumber('MATERIAL_ISSUE', tx), woId: wo.id, materialLotId: lot.id, materialId: lot.materialId,
      qtyIssued: String(issuedKg), issuedBy: userId,
    })
  }

  const [cut] = await tx.insert(barCuts).values({
    cutNo, materialId: lot.materialId, lotId: lot.id, woId: wo?.id ?? null, itemId: item.id, cutLengthMm: String(cutLength),
    barLengthMm: String(barLen), barsUsed: result.barsUsed, piecesPlanned: planned, piecesCut: result.piecesCut, differenceReason: reason,
    usedKg: String(result.usedKg), scrapKg: String(result.scrapKg), remnantKg: String(result.remnantKg),
    place: input.place?.trim() || null, machineId: input.machineId ?? null, notes: input.notes?.trim() || null, cutBy: userId,
  }).returning({ id: barCuts.id })
  await tx.insert(barCutGroups).values(groupRows.map(({ g, remnantLotId }) => ({
    cutId: cut.id, bars: g.bars, piecesPerBar: g.piecesPerBar, leftoverMm: String(g.leftoverMm), leftoverKg: String(g.leftoverKg),
    decision: g.decision, remnantLotId,
  })))
  await auditInTx(tx, {
    userId, action: 'BAR_CUT', entityType: 'bar_cut', entityId: cut.id,
    newValues: { cutNo, lotNo: lot.lotNo, bars: result.barsUsed, piecesCut: result.piecesCut, planned, usedKg: result.usedKg, remnantKg: result.remnantKg, scrapKg: result.scrapKg, woId: wo?.id ?? null },
  })
  return { id: cut.id, cutNo, ...result, piecesPlanned: planned, batchNo: wo?.woNo ?? null }
}

export interface BarCutQuery { woId?: string; materialId?: string; from?: Date; to?: Date; page: number; pageSize: number }

/** History of cuts with the yield: pieces cut against planned, bars used, kept and scrapped weight. */
export const listBarCuts = async (q: BarCutQuery) => {
  const where = and(
    q.woId ? eq(barCuts.woId, q.woId) : undefined,
    q.materialId ? eq(barCuts.materialId, q.materialId) : undefined,
    q.from ? sql`${barCuts.cutAt} >= ${q.from.toISOString()}::timestamp` : undefined,
    q.to ? sql`${barCuts.cutAt} < ${q.to.toISOString()}::timestamp` : undefined,
  )
  const rows = await db.select({
    id: barCuts.id, cutNo: barCuts.cutNo, cutAt: barCuts.cutAt, place: barCuts.place, notes: barCuts.notes,
    barsUsed: barCuts.barsUsed, piecesPlanned: barCuts.piecesPlanned, piecesCut: barCuts.piecesCut, differenceReason: barCuts.differenceReason,
    cutLengthMm: barCuts.cutLengthMm, barLengthMm: barCuts.barLengthMm,
    usedKg: barCuts.usedKg, remnantKg: barCuts.remnantKg, scrapKg: barCuts.scrapKg,
    materialCode: materials.code, materialName: materials.name, lotNo: materialLots.lotNo,
    woNo: workOrders.woNo, itemCode: items.code, machineName: machines.name, cutBy: sql<string | null>`coalesce((select e.name from ${employees} e where e.user_id = ${users.id}), ${users.username})`,
  }).from(barCuts)
    .innerJoin(materials, eq(barCuts.materialId, materials.id))
    .innerJoin(materialLots, eq(barCuts.lotId, materialLots.id))
    .leftJoin(workOrders, eq(barCuts.woId, workOrders.id))
    .leftJoin(items, eq(barCuts.itemId, items.id))
    .leftJoin(users, eq(barCuts.cutBy, users.id))
    .leftJoin(machines, eq(barCuts.machineId, machines.id))
    .where(where).orderBy(desc(barCuts.cutAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize)
  const [t] = await db.select({
    total: sql<number>`count(*)::int`, bars: sql<string>`coalesce(sum(${barCuts.barsUsed}), 0)`,
    planned: sql<string>`coalesce(sum(${barCuts.piecesPlanned}), 0)`, cut: sql<string>`coalesce(sum(${barCuts.piecesCut}), 0)`,
    usedKg: sql<string>`coalesce(sum(${barCuts.usedKg}), 0)`, remnantKg: sql<string>`coalesce(sum(${barCuts.remnantKg}), 0)`,
    scrapKg: sql<string>`coalesce(sum(${barCuts.scrapKg}), 0)`,
  }).from(barCuts).where(where)
  return {
    rows, total: t?.total ?? 0,
    totals: {
      bars: Number(t?.bars ?? 0), piecesPlanned: Number(t?.planned ?? 0), piecesCut: Number(t?.cut ?? 0),
      usedKg: round3(Number(t?.usedKg ?? 0)), remnantKg: round3(Number(t?.remnantKg ?? 0)), scrapKg: round3(Number(t?.scrapKg ?? 0)),
    },
  }
}

