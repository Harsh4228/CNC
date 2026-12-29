// Quality → Production Check: find a batch by item / stock lot, see every piece by setup (operation), correct readings,
// and set a piece's result at a setup (OK, rework, reject) or move it to another setup. The rules are in qcDeskRules.ts;
// the changes are booked by pieceChanges.ts, the same way the tablet and Piece Decisions book them.
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  productionLots, productionPieces, pieceOperations, pieceMeasurements, pieceMeasurementEdits, pieceDecisions, workOrders, items, users, jobCards,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { lockWorkOrder, announce, lastJobCardId } from '@/modules/production/taskEngine'
import { dimensionsForLot, limitsOf, judge, refreshInspectionResult } from './pieceMeasurements'
import { type PieceOp, type OpState, type PieceState, lastReached, planSendBack } from './pieceDecisionRules'
import {
  type DeskAction, changeBlock, planSetOk, planReworkOne, targetFor, planRejectAt, planMoveTo, derivePieceStatus,
} from './qcDeskRules'
import { applyPlans, type PiecePlan, type Decider } from './pieceChanges'
import { routeOf } from './pieceDecision'

const OPEN_BATCH = ['RELEASED', 'IN_PROGRESS']
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const likeOf = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

// ── Finding a batch ──────────────────────────────────────────────────────────

export interface BatchFilter { itemId?: string; stockLotId?: string; search?: string; state?: 'open' | 'rework' | 'all'; limit?: number }

/** Batches (that have pieces) with what is where, newest first; by item, by the stock lot they were made from, or by number */
export const listBatches = async (f: BatchFilter) => {
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 300)
  const term = f.search?.trim() ? likeOf(f.search.trim()) : null
  const rows = await db.execute(sql`
    select pl.id as "lotId", w.id as "woId", pl.lot_no as "batchNo", w.status as "status", pl.qty::int as "qty", pl.created_at as "createdAt",
           i.id as "itemId", i.code as "itemCode", i.name as "itemName",
           coalesce(pc.ok, 0) as "ok", coalesce(pc.in_process, 0) as "inProcess", coalesce(pc.rework, 0) as "rework", coalesce(pc.rejected, 0) as "rejected",
           (select string_agg(distinct l.lot_no, ', ') from item_issues ii join item_lots l on l.id = ii.lot_id where ii.wo_id = w.id) as "stockLots"
    from production_lots pl
    join work_orders w on w.id = pl.wo_id
    join items i on i.id = w.item_id
    left join (
      select lot_id,
             count(*) filter (where status = 'OK')::int as ok,
             count(*) filter (where status = 'IN_PROCESS')::int as in_process,
             count(*) filter (where status = 'REWORK')::int as rework,
             count(*) filter (where status in ('REJECTED', 'SCRAPPED'))::int as rejected
      from production_pieces group by lot_id
    ) pc on pc.lot_id = pl.id
    where w.status not in ('CANCELLED', 'PLANNED')
      ${f.itemId ? sql`and w.item_id = ${f.itemId}` : sql``}
      ${f.stockLotId ? sql`and exists (select 1 from item_issues ii2 where ii2.wo_id = w.id and ii2.lot_id = ${f.stockLotId})` : sql``}
      ${term ? sql`and (pl.lot_no ilike ${term} or w.wo_no ilike ${term} or i.code ilike ${term} or i.name ilike ${term})` : sql``}
      ${f.state === 'open' ? sql`and w.status in ('RELEASED', 'IN_PROGRESS')` : sql``}
      ${f.state === 'rework' ? sql`and coalesce(pc.rework, 0) > 0` : sql``}
    order by pl.created_at desc
    limit ${limit}`)
  return [...rows] as unknown as {
    lotId: string; woId: string; batchNo: string; status: string; qty: number; createdAt: string
    itemId: string; itemCode: string; itemName: string; ok: number; inProcess: number; rework: number; rejected: number; stockLots: string | null
  }[]
}


/**
 * The dimensions of one setup: those the drawing assigns to that step of the routing (Engineering → Drawings → assign to step),
 * plus any that already have a reading at this setup. If the drawing assigns no dimension to any step of this route, every
 * dimension is offered at every setup, so the page still works.
 */
const setupDimensionIds = async (woId: string, dims: { id: string; routingOperationId: string | null }[], measuredAt: Map<string, Set<string>> | null) => {
  const cards = await db.select({ id: jobCards.id, step: jobCards.routingOperationId }).from(jobCards).where(and(eq(jobCards.woId, woId), isNull(jobCards.skippedAt)))
  const steps = new Set(cards.map((c) => c.step).filter((x): x is string => !!x))
  const anyAssigned = dims.some((d) => d.routingOperationId && steps.has(d.routingOperationId))
  const out = new Map<string, Set<string>>()
  for (const c of cards) {
    const ids = new Set(anyAssigned ? dims.filter((d) => d.routingOperationId && d.routingOperationId === c.step).map((d) => d.id) : dims.map((d) => d.id))
    for (const id of measuredAt?.get(c.id) ?? []) ids.add(id)
    out.set(c.id, ids)
  }
  return out
}

// ── The grid: every piece by setup ───────────────────────────────────────────

export const batchGrid = async (lotId: string) => {
  const [lot] = await db.select({
    id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty, woId: workOrders.id, woNo: workOrders.woNo,
    woStatus: workOrders.status, itemId: items.id, itemCode: items.code, itemName: items.name,
  }).from(productionLots).innerJoin(workOrders, eq(productionLots.woId, workOrders.id)).leftJoin(items, eq(workOrders.itemId, items.id))
    .where(eq(productionLots.id, lotId)).limit(1)
  if (!lot) throw new AppError('Batch not found', 404)

  const pieces = await db.select({
    id: productionPieces.id, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, status: productionPieces.status,
    rejectReason: productionPieces.rejectReason,
  }).from(productionPieces).where(eq(productionPieces.lotId, lotId)).orderBy(asc(productionPieces.pieceNo))
  const route = await routeOf(db, lot.woId)
  const routeIds = new Set(route.map((r) => r.id))

  const [opRows, readings, edits, decisions] = await Promise.all([
    db.select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, notes: pieceOperations.notes, rejectReason: pieceOperations.rejectReason })
      .from(pieceOperations).innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id)).where(eq(productionPieces.lotId, lotId)),
    db.select({
      pieceId: pieceMeasurements.pieceId, jobCardId: pieceMeasurements.jobCardId, stage: pieceMeasurements.stage,
      ok: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'OK')::int`,
      ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
    }).from(pieceMeasurements).innerJoin(productionPieces, eq(pieceMeasurements.pieceId, productionPieces.id)).where(eq(productionPieces.lotId, lotId))
      .groupBy(pieceMeasurements.pieceId, pieceMeasurements.jobCardId, pieceMeasurements.stage),
    db.select({ pieceId: pieceMeasurementEdits.pieceId, jobCardId: pieceMeasurementEdits.jobCardId, n: sql<number>`count(*)::int` })
      .from(pieceMeasurementEdits).innerJoin(productionPieces, eq(pieceMeasurementEdits.pieceId, productionPieces.id)).where(eq(productionPieces.lotId, lotId))
      .groupBy(pieceMeasurementEdits.pieceId, pieceMeasurementEdits.jobCardId),
    db.selectDistinctOn([pieceDecisions.pieceId], { pieceId: pieceDecisions.pieceId, decision: pieceDecisions.decision, reason: pieceDecisions.reason, at: pieceDecisions.decidedAt })
      .from(pieceDecisions).innerJoin(productionPieces, eq(pieceDecisions.pieceId, productionPieces.id)).where(eq(productionPieces.lotId, lotId))
      .orderBy(pieceDecisions.pieceId, desc(pieceDecisions.decidedAt)),
  ])

  const counts = (stage: 'PROCESS' | 'FINAL', pieceId: string, jobCardId: string | null) => {
    const r = readings.filter((x) => x.pieceId === pieceId && x.stage === stage && (jobCardId === null ? x.jobCardId === null : x.jobCardId === jobCardId))
    return { ok: r.reduce((s, x) => s + Number(x.ok), 0), ng: r.reduce((s, x) => s + Number(x.ng), 0) }
  }

  const setups = route.map((r) => {
    const mine = opRows.filter((o) => o.jobCardId === r.id)
    const n = (s: string) => mine.filter((o) => o.status === s).length
    return {
      id: r.id, sequence: r.sequence, name: r.name ?? r.jcNo, isExternal: !!r.isExternal,
      counts: { queued: n('QUEUED'), inProcess: n('IN_PROCESS'), ok: n('OK'), rejected: n('REJECTED'), rework: n('REWORK'), atVendor: n('AT_VENDOR') },
    }
  })

  const rows = pieces.map((p) => {
    const cells: Record<string, { status: string; opOk: number; opNg: number; qcOk: number; qcNg: number; edits: number }> = {}
    for (const o of opRows) {
      if (o.pieceId !== p.id || !routeIds.has(o.jobCardId)) continue
      const op = counts('PROCESS', p.id, o.jobCardId)
      const qc = counts('FINAL', p.id, o.jobCardId)
      cells[o.jobCardId] = {
        status: o.status, opOk: op.ok, opNg: op.ng, qcOk: qc.ok, qcNg: qc.ng,
        edits: edits.filter((e) => e.pieceId === p.id && e.jobCardId === o.jobCardId).reduce((s, e) => s + Number(e.n), 0),
      }
    }
    const d = decisions.find((x) => x.pieceId === p.id)
    const loose = counts('FINAL', p.id, null)
    return { ...p, cells, looseQc: loose, decision: d ? { decision: d.decision, reason: d.reason, at: d.at } : null }
  })

  const { dims } = await dimensionsForLot(lotId)
  const read = await db.selectDistinct({ jobCardId: pieceMeasurements.jobCardId, dimensionId: pieceMeasurements.dimensionId })
    .from(pieceMeasurements).innerJoin(productionPieces, eq(pieceMeasurements.pieceId, productionPieces.id)).where(eq(productionPieces.lotId, lotId))
  const measured = new Map<string, Set<string>>()
  for (const r of read) if (r.jobCardId && r.dimensionId) { const m = measured.get(r.jobCardId) ?? new Set<string>(); m.add(r.dimensionId); measured.set(r.jobCardId, m) }
  const perSetup = await setupDimensionIds(lot.woId, dims, measured)
  const open = OPEN_BATCH.includes(lot.woStatus)
  return {
    lot: { id: lot.id, lotNo: lot.lotNo, qty: lot.qty, woId: lot.woId, woNo: lot.woNo, woStatus: lot.woStatus, itemId: lot.itemId, itemCode: lot.itemCode, itemName: lot.itemName },
    dimensions: dims.map((d) => {
      const { lower, upper, nominal } = limitsOf(d)
      return { id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, unit: d.unit, lower, upper, nominal }
    }),
    canChange: open,
    canCorrect: !['CANCELLED', 'PLANNED'].includes(lot.woStatus),
    blockedReason: open ? null : `Batch ${lot.woNo} is ${lot.woStatus.toLowerCase().replace('_', ' ')}: pieces can only be changed while the batch is open. Readings can still be corrected.`,
    setups: setups.map((x) => ({ ...x, dimensionIds: [...(perSetup.get(x.id) ?? [])] })), pieces: rows,
  }
}

// ── One piece at one setup ───────────────────────────────────────────────────

/** Every dimension of the drawing with the operator's reading, quality's reading and the last correction, at one setup */
export const setupReadings = async (pieceId: string, jobCardId: string) => {
  const [piece] = await db.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status, lotId: productionPieces.lotId })
    .from(productionPieces).where(eq(productionPieces.id, pieceId)).limit(1)
  if (!piece) throw new AppError('Piece not found', 404)
  const route = await routeOf(db, (await db.select({ woId: productionLots.woId }).from(productionLots).where(eq(productionLots.id, piece.lotId)).limit(1))[0].woId)
  const setup = route.find((r) => r.id === jobCardId)
  if (!setup) throw new AppError('That setup is not on this batch\'s route', 404)
  const [op] = await db.select({ status: pieceOperations.status, notes: pieceOperations.notes, rejectReason: pieceOperations.rejectReason })
    .from(pieceOperations).where(and(eq(pieceOperations.pieceId, pieceId), eq(pieceOperations.jobCardId, jobCardId))).limit(1)

  const { dims: allDims, lot: dl } = await dimensionsForLot(piece.lotId)
  const [mineRead] = await Promise.all([db.selectDistinct({ dimensionId: pieceMeasurements.dimensionId }).from(pieceMeasurements)
    .innerJoin(productionPieces, eq(pieceMeasurements.pieceId, productionPieces.id)).where(and(eq(productionPieces.lotId, piece.lotId), eq(pieceMeasurements.jobCardId, jobCardId)))])
  const allowed = (await setupDimensionIds(dl.woId, allDims, new Map([[jobCardId, new Set(mineRead.map((x) => x.dimensionId).filter((x): x is string => !!x))]]))).get(jobCardId) ?? new Set<string>()
  const dims = allDims.filter((d) => allowed.has(d.id))
  const [rows, edits, decisions] = await Promise.all([
    db.select().from(pieceMeasurements).where(eq(pieceMeasurements.pieceId, pieceId)).orderBy(desc(pieceMeasurements.measuredAt)),
    db.select().from(pieceMeasurementEdits).where(eq(pieceMeasurementEdits.pieceId, pieceId)).orderBy(desc(pieceMeasurementEdits.editedAt)),
    db.select({
      decision: pieceDecisions.decision, reason: pieceDecisions.reason, fromId: pieceDecisions.fromJobCardId, toId: pieceDecisions.toJobCardId,
      ncrNo: pieceDecisions.ncrNo, at: pieceDecisions.decidedAt, by: users.username,
    }).from(pieceDecisions).leftJoin(users, eq(pieceDecisions.decidedBy, users.id))
      .where(eq(pieceDecisions.pieceId, pieceId)).orderBy(desc(pieceDecisions.decidedAt)).limit(30),
  ])
  const nameOf = (id: string | null) => { const r = route.find((x) => x.id === id); return r ? `${r.sequence} · ${r.name ?? r.jcNo}` : null }
  const reading = (dimId: string, stage: 'PROCESS' | 'FINAL') => {
    const r = rows.find((x) => x.dimensionId === dimId && x.stage === stage && x.jobCardId === jobCardId)
    return r ? { measured: num(r.measured), text: r.measuredText, result: r.result, at: r.measuredAt, instrument: r.instrument } : null
  }
  return {
    piece: { id: piece.id, serialNo: piece.serialNo, status: piece.status },
    history: decisions.map((d) => ({ decision: d.decision, reason: d.reason, from: nameOf(d.fromId), to: nameOf(d.toId), ncrNo: d.ncrNo, at: d.at, by: d.by })),
    setup: { id: setup.id, sequence: setup.sequence, name: setup.name ?? setup.jcNo, status: op?.status ?? 'QUEUED', notes: op?.notes ?? null, rejectReason: op?.rejectReason ?? null },
    dimensions: dims.map((d) => {
      const { lower, upper, nominal } = limitsOf(d)
      const mine = edits.filter((e) => e.dimensionId === d.id && e.jobCardId === jobCardId)
      const last = mine[0]
      return {
        id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, unit: d.unit, nominal, lower, upper, instrument: d.measuringInstrument,
        process: reading(d.id, 'PROCESS'), final: reading(d.id, 'FINAL'),
        changed: last ? {
          times: mine.length, reason: last.reason, at: last.editedAt, stage: last.stage,
          was: last.oldMeasured !== null ? Number(last.oldMeasured) : last.oldText, wasResult: last.oldResult,
        } : null,
      }
    }),
  }
}

/** One dimension at one setup for every piece of the batch: what the operator and quality read (for correcting a whole column) */
export const columnReadings = async (lotId: string, jobCardId: string, dimensionId: string) => {
  const pieces = await db.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, status: productionPieces.status })
    .from(productionPieces).where(eq(productionPieces.lotId, lotId)).orderBy(asc(productionPieces.pieceNo))
  const rows = await db.select({
    pieceId: pieceMeasurements.pieceId, stage: pieceMeasurements.stage, measured: pieceMeasurements.measured,
    text: pieceMeasurements.measuredText, result: pieceMeasurements.result,
  }).from(pieceMeasurements).innerJoin(productionPieces, eq(pieceMeasurements.pieceId, productionPieces.id))
    .where(and(eq(productionPieces.lotId, lotId), eq(pieceMeasurements.jobCardId, jobCardId), eq(pieceMeasurements.dimensionId, dimensionId)))
  const of = (pieceId: string, stage: string) => {
    const r = rows.find((x) => x.pieceId === pieceId && x.stage === stage)
    return r ? { measured: num(r.measured), text: r.text, result: r.result } : null
  }
  return pieces.map((p) => ({ ...p, process: of(p.id, 'PROCESS'), final: of(p.id, 'FINAL') }))
}

// ── Correcting readings ──────────────────────────────────────────────────────

export interface ReadingItem {
  pieceId: string; jobCardId: string; dimensionId: string
  /** PROCESS = the operator's reading (corrected), FINAL = quality's own */
  stage: 'PROCESS' | 'FINAL'
  measured?: number | null; measuredText?: string | null
}

/**
 * Writes readings at a setup. A reading that exists is changed in place (so SPC and every report see the new value) and the
 * old one is kept in piece_measurement_edits with the reason; one that does not exist is added.
 */
export const writeReadings = async (itemsIn: ReadingItem[], reason: string | null, who: Decider) => {
  const pieceIds = [...new Set(itemsIn.map((i) => i.pieceId))]
  const found = await db.select({ id: productionPieces.id, lotId: productionPieces.lotId }).from(productionPieces).where(inArray(productionPieces.id, pieceIds))
  if (found.length !== pieceIds.length) throw new AppError('Some of the pieces were not found', 404)
  const lotIds = [...new Set(found.map((p) => p.lotId))]
  if (lotIds.length > 1) throw new AppError('Correct the readings of one batch at a time', 422)
  const { dims, lot } = await dimensionsForLot(lotIds[0])
  const dimById = new Map(dims.map((d) => [d.id, d]))
  const [wo] = await db.select({ status: workOrders.status, woNo: workOrders.woNo }).from(workOrders).where(eq(workOrders.id, lot.woId)).limit(1)
  if (!wo || ['CANCELLED', 'PLANNED'].includes(wo.status)) throw new AppError('This batch has no readings to change', 409)

  const result = await db.transaction(async (tx) => {
    const existing = await tx.select().from(pieceMeasurements).where(inArray(pieceMeasurements.pieceId, pieceIds)).for('update')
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
      const row = existing.find((r) => r.pieceId === it.pieceId && r.dimensionId === it.dimensionId && r.stage === it.stage && r.jobCardId === it.jobCardId)
      if (row) {
        const sameValue = (num(row.measured) === measured) && ((row.measuredText ?? null) === text)
        if (sameValue) { same++; continue }
        if (!reason) throw new AppError('Give the reason the reading is changed', 422)
        await tx.insert(pieceMeasurementEdits).values({
          measurementId: row.id, pieceId: it.pieceId, jobCardId: it.jobCardId, dimensionId: it.dimensionId, characteristic: row.characteristic, stage: it.stage,
          oldMeasured: row.measured, oldText: row.measuredText, oldResult: row.result,
          newMeasured: measured === null ? null : String(measured), newText: text, newResult: result,
          reason, editedBy: who.userId, editedAt: now,
        })
        await tx.update(pieceMeasurements).set({ measured: measured === null ? null : String(measured), measuredText: text, result }).where(eq(pieceMeasurements.id, row.id))
        changed++
      } else {
        await tx.insert(pieceMeasurements).values({
          pieceId: it.pieceId, jobCardId: it.jobCardId, dimensionId: d.id, balloonNo: d.balloonNo ?? null, characteristic: d.dimensionName,
          nominal: d.nominalValue ?? null, lowerLimit: lower === null ? null : String(lower), upperLimit: upper === null ? null : String(upper),
          measured: measured === null ? null : String(measured), measuredText: text, result, unit: d.unit ?? null,
          instrument: d.measuringInstrument ?? null, source: 'MANUAL', stage: it.stage, measuredBy: who.userId, measuredAt: now,
        })
        added++
      }
    }
    await refreshInspectionResult(tx, pieceIds)
    if (changed || added) {
      await auditInTx(tx, {
        userId: who.userId, action: 'PIECE_READINGS_CHANGED', entityType: 'work_order', entityId: lot.woId,
        newValues: { batch: wo.woNo, pieces: pieceIds.length, changed, added, reason },
      })
    }
    return { changed, added, same, woId: lot.woId }
  })
  if (result.changed || result.added) announce('task-pieces', { woId: result.woId, result: 'READINGS' })
  return result
}

// ── Setting a result / moving ────────────────────────────────────────────────

export interface ChangeInput { pieceIds: string[]; action: DeskAction; jobCardId: string; reason: string; notes?: string | null }

export const changePieces = async (input: ChangeInput, who: Decider) => {
  const ids = [...new Set(input.pieceIds)]
  const reason = input.reason.trim()
  const notes = input.notes?.trim() || null
  if (!reason) throw new AppError('Give the reason', 422)
  const done = await db.transaction(async (tx) => {
    const found = await tx.select({ id: productionPieces.id, woId: productionLots.woId })
      .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id)).where(inArray(productionPieces.id, ids))
    if (found.length !== ids.length) throw new AppError('Some of the pieces were not found', 404)
    const woIds = [...new Set(found.map((p) => p.woId))]
    if (woIds.length > 1) throw new AppError('Change the pieces of one batch at a time', 422)
    const woId = woIds[0]
    const wo = await lockWorkOrder(tx, woId)
    if (!OPEN_BATCH.includes(wo.status)) {
      throw new AppError(`Batch ${wo.woNo} is ${wo.status.toLowerCase().replace('_', ' ')}: pieces can only be changed while the batch is open. The readings can still be corrected.`, 409)
    }
    const locked = await tx.select({ id: productionPieces.id, status: productionPieces.status, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo })
      .from(productionPieces).where(inArray(productionPieces.id, ids)).orderBy(asc(productionPieces.id)).for('update')

    const route = await routeOf(tx, woId)
    const routeById = new Map(route.map((r) => [r.id, r]))
    if (!routeById.has(input.jobCardId)) throw new AppError('That setup is not on this batch\'s route', 422)
    const lastId = await lastJobCardId(tx, woId)
    const opRows = await tx.select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, operatorId: pieceOperations.operatorId })
      .from(pieceOperations).where(inArray(pieceOperations.pieceId, ids))
    const finals = await tx.select({
      pieceId: pieceMeasurements.pieceId,
      ok: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'OK')::int`,
      ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
    }).from(pieceMeasurements).where(and(inArray(pieceMeasurements.pieceId, ids), eq(pieceMeasurements.stage, 'FINAL'))).groupBy(pieceMeasurements.pieceId)

    let okWithoutRun = false
    let appliedWhereItIs = false
    const plans: PiecePlan[] = locked.map((p) => {
      const block = changeBlock(input.action, p.status as PieceState)
      if (block) throw new AppError(`Piece ${p.serialNo} ${block}`, 409)
      const ops: PieceOp[] = opRows.filter((o) => o.pieceId === p.id && routeById.has(o.jobCardId))
        .map((o) => ({ jobCardId: o.jobCardId, sequence: routeById.get(o.jobCardId)!.sequence, status: o.status as OpState, isExternal: !!routeById.get(o.jobCardId)!.isExternal }))
      let changes
      let decision: string
      let jc = input.jobCardId
      try {
        // A reject or rework at a setup the piece has not reached applies where the piece is now
        const t = targetFor(input.action, ops, input.jobCardId)
        jc = t.jobCardId
        if (t.moved) appliedWhereItIs = true
        if (input.action === 'OK') {
          changes = planSetOk(ops, input.jobCardId)
          // A setup that never ran is booked like a move forward: OK by quality, no piece log, no good count for work not done
          const unrun = ops.find((o) => o.jobCardId === input.jobCardId)?.status === 'QUEUED'
          decision = unrun ? 'MOVE' : 'ACCEPT'
          if (unrun) okWithoutRun = true
        }
        else if (input.action === 'REJECT') { changes = planRejectAt(ops, jc); decision = 'REJECT' }
        else if (input.action === 'REWORK') { changes = planSendBack(ops, jc); decision = 'REWORK' }
        else if (input.action === 'REWORK_ONE') { changes = planReworkOne(ops, jc); decision = 'REWORK' }
        else { const m = planMoveTo(ops, input.jobCardId); changes = m.changes; decision = m.direction === 'BACK' ? 'REWORK' : 'MOVE' }
      } catch (err) { throw new AppError(`Piece ${p.serialNo} ${(err as Error).message}`, 409) }
      const f = finals.find((x) => x.pieceId === p.id)
      const next = derivePieceStatus(ops, changes, lastId)
      const from = lastReached(ops)
      return {
        piece: p, changes, decision, fromJobCardId: from?.jobCardId ?? null,
        toJobCardId: decision === 'REWORK' || decision === 'MOVE' ? jc : null,
        pieceTo: next === p.status ? null : next, ok: Number(f?.ok ?? 0), ng: Number(f?.ng ?? 0),
        // Only this setup is redone but the last setup stays OK: the piece must not count as ready for dispatch meanwhile
        leavesReady: input.action === 'REWORK_ONE' && ops.find((o) => o.jobCardId === lastId)?.status === 'OK' && !changes.some((c) => c.jobCardId === lastId),
      }
    })
    const applied = await applyPlans(tx, plans, {
      woId, reason,
      notes: [input.action === 'REWORK_ONE' ? 'Only this setup is redone' : null, okWithoutRun ? 'Set OK without the setup being run' : null, appliedWhereItIs ? 'The piece had not reached the picked setup: applied where it is' : null, notes].filter(Boolean).join('. ') || null, lastId, who, opRows, action: `PIECE_${input.action}`,
      extra: { action: input.action, setup: input.jobCardId },
    })
    return { ...applied, action: input.action }
  })
  announce('task-pieces', { woId: done.woId, result: input.action })
  return done
}
