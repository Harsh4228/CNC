// Quality decides a piece: OK / rework / reject, from the readings the quality team took (stage FINAL) next to the operator's
// own (stage PROCESS). The rules are in pieceDecisionRules.ts; this file reads the data and applies a decision in one
// transaction, the same way the tablet would (piece operations, piece log, NCR, tasks, batch totals).
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  productionLots, productionPieces, pieceOperations, pieceMeasurements, pieceDecisions, jobCards, operations, workOrders, items,
  lotTasks, machines, employees, jobTimeLogs,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { lockWorkOrder, announce, lastJobCardId } from '@/modules/production/taskEngine'
import { dimensionsForLot, limitsOf } from './pieceMeasurements'
import {
  type PieceDecisionKind, type PieceOp, type OpChange, type PieceState, type OpState,
  decisionBlock, planReject, planSendBack, planAcceptRework, needsReason, suggestion, ngDirection, lastReached,
} from './pieceDecisionRules'
import { applyPlans, type PiecePlan, type Decider } from './pieceChanges'
import type { Db } from '@/modules/engineering/drawingLinks'

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const OPEN_BATCH = ['RELEASED', 'IN_PROGRESS']

// ── Reading the data ─────────────────────────────────────────────────────────

/** The route of a batch (operations not skipped), for the "send back to" list */
export const routeOf = (tx: Db, woId: string) => tx
  .select({ id: jobCards.id, sequence: jobCards.sequence, jcNo: jobCards.jcNo, isExternal: jobCards.isExternal, name: operations.name })
  .from(jobCards).leftJoin(operations, eq(jobCards.operationId, operations.id))
  .where(and(eq(jobCards.woId, woId), isNull(jobCards.skippedAt))).orderBy(asc(jobCards.sequence))

/** Every piece of a lot with what the operator and quality measured and what quality decided: the sheet quality works from */
export const decisionSheet = async (lotId: string) => {
  const [lot] = await db.select({
    id: productionLots.id, lotNo: productionLots.lotNo, qty: productionLots.qty, woId: workOrders.id, woNo: workOrders.woNo,
    woStatus: workOrders.status, itemCode: items.code, itemName: items.name,
  }).from(productionLots).innerJoin(workOrders, eq(productionLots.woId, workOrders.id)).leftJoin(items, eq(workOrders.itemId, items.id))
    .where(eq(productionLots.id, lotId)).limit(1)
  if (!lot) throw new AppError('Lot not found', 404)

  const pieces = await db.select({
    id: productionPieces.id, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo, status: productionPieces.status,
    rejectReason: productionPieces.rejectReason,
  }).from(productionPieces).where(eq(productionPieces.lotId, lotId)).orderBy(asc(productionPieces.pieceNo))
  const ids = pieces.map((p) => p.id)
  const route = await routeOf(db, lot.woId)

  const [opRows, readings, decisions] = ids.length ? await Promise.all([
    db.select({ pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status })
      .from(pieceOperations).innerJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
      .where(and(inArray(pieceOperations.pieceId, ids), isNull(jobCards.skippedAt))),
    db.select({
      pieceId: pieceMeasurements.pieceId, stage: pieceMeasurements.stage,
      ok: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'OK')::int`,
      ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
    }).from(pieceMeasurements).where(inArray(pieceMeasurements.pieceId, ids)).groupBy(pieceMeasurements.pieceId, pieceMeasurements.stage),
    db.select().from(pieceDecisions).where(inArray(pieceDecisions.pieceId, ids)).orderBy(desc(pieceDecisions.decidedAt)),
  ]) : [[], [], []]

  const seq = new Map(route.map((r) => [r.id, r]))
  const sheet = pieces.map((p) => {
    const ops: PieceOp[] = opRows.filter((o) => o.pieceId === p.id && seq.has(o.jobCardId))
      .map((o) => ({ jobCardId: o.jobCardId, sequence: seq.get(o.jobCardId)!.sequence, status: o.status as OpState, isExternal: !!seq.get(o.jobCardId)!.isExternal }))
    const last = lastReached(ops)
    const read = (stage: string) => {
      const r = readings.find((x) => x.pieceId === p.id && x.stage === stage)
      return { ok: Number(r?.ok ?? 0), ng: Number(r?.ng ?? 0) }
    }
    const mine = decisions.filter((d) => d.pieceId === p.id)
    const final = read('FINAL')
    return {
      ...p,
      lastOp: last ? { jobCardId: last.jobCardId, name: seq.get(last.jobCardId)!.name ?? seq.get(last.jobCardId)!.jcNo, status: last.status } : null,
      process: read('PROCESS'),
      final,
      decision: mine[0] ? { decision: mine[0].decision, reason: mine[0].reason, at: mine[0].decidedAt } : null,
      reworkRounds: mine.filter((d) => d.decision === 'REWORK').length,
      suggestion: suggestion(final),
    }
  })

  const open = OPEN_BATCH.includes(lot.woStatus)
  return {
    lot: { id: lot.id, lotNo: lot.lotNo, qty: lot.qty, woId: lot.woId, woNo: lot.woNo, woStatus: lot.woStatus, itemCode: lot.itemCode, itemName: lot.itemName },
    canDecide: open,
    blockedReason: open ? null : `Batch ${lot.woNo} is ${lot.woStatus.toLowerCase().replace('_', ' ')}: quality decides while the batch is open. Put a final inspection step at the end of the routing, so the batch stays open until quality has decided.`,
    route: route.map((r) => ({ id: r.id, sequence: r.sequence, name: r.name ?? r.jcNo, isExternal: !!r.isExternal })),
    pieces: sheet,
  }
}

/** One piece: every dimension of its drawing with the operator's reading and quality's reading side by side */
export const pieceReadings = async (pieceId: string) => {
  const [piece] = await db.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status, lotId: productionPieces.lotId })
    .from(productionPieces).where(eq(productionPieces.id, pieceId)).limit(1)
  if (!piece) throw new AppError('Piece not found', 404)
  const { dims } = await dimensionsForLot(piece.lotId)
  const rows = await db.select().from(pieceMeasurements).where(eq(pieceMeasurements.pieceId, pieceId)).orderBy(desc(pieceMeasurements.measuredAt))
  const latest = (dimId: string, stage: string) => {
    const r = rows.find((x) => x.dimensionId === dimId && x.stage === stage)
    return r ? { measured: num(r.measured), text: r.measuredText, result: r.result, at: r.measuredAt, instrument: r.instrument } : null
  }
  return {
    piece: { id: piece.id, serialNo: piece.serialNo, status: piece.status },
    dimensions: dims.map((d) => {
      const { lower, upper, nominal } = limitsOf(d)
      const process = latest(d.id, 'PROCESS')
      const final = latest(d.id, 'FINAL')
      return {
        id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, unit: d.unit, nominal, lower, upper, instrument: d.measuringInstrument,
        process, final,
        direction: final ? ngDirection(final.measured, lower, upper) : null,
      }
    }),
  }
}

// ── Deciding ────────────────────────────────────────────────────────────────

export interface DecideInput {
  pieceIds: string[]
  decision: PieceDecisionKind
  reason?: string | null
  notes?: string | null
  /** REWORK: the operation to redo from */
  reworkJobCardId?: string | null
}
export type { Decider }

const group = <T, K>(list: T[], key: (t: T) => K) => {
  const m = new Map<K, T[]>()
  for (const t of list) m.set(key(t), [...(m.get(key(t)) ?? []), t])
  return m
}

export const decidePieces = async (input: DecideInput, who: Decider) => {
  const ids = [...new Set(input.pieceIds)]
  const reason = input.reason?.trim() || null
  const notes = input.notes?.trim() || null
  const done = await db.transaction(async (tx) => {
    const found = await tx.select({ id: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status, woId: productionLots.woId })
      .from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id)).where(inArray(productionPieces.id, ids))
    if (found.length !== ids.length) throw new AppError('Some of the pieces were not found', 404)
    const woIds = [...new Set(found.map((p) => p.woId))]
    if (woIds.length > 1) throw new AppError('Decide the pieces of one batch at a time', 422)
    const woId = woIds[0]
    const wo = await lockWorkOrder(tx, woId)
    if (!OPEN_BATCH.includes(wo.status)) {
      throw new AppError(`Batch ${wo.woNo} is ${wo.status.toLowerCase().replace('_', ' ')}: quality decides while the batch is open. Put a final inspection step at the end of the routing, so the batch stays open until quality has decided.`, 409)
    }
    // Pieces locked in a fixed order (two people deciding the same pieces never wait on each other)
    const locked = await tx.select({ id: productionPieces.id, status: productionPieces.status, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo })
      .from(productionPieces).where(inArray(productionPieces.id, ids)).orderBy(asc(productionPieces.id)).for('update')

    const route = await routeOf(tx, woId)
    const routeById = new Map(route.map((r) => [r.id, r]))
    const lastId = await lastJobCardId(tx, woId)
    const opRows = await tx.select({
      pieceId: pieceOperations.pieceId, jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, operatorId: pieceOperations.operatorId,
    }).from(pieceOperations).where(inArray(pieceOperations.pieceId, ids))
    const finals = await tx.select({
      pieceId: pieceMeasurements.pieceId,
      ok: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'OK')::int`,
      ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
    }).from(pieceMeasurements).where(and(inArray(pieceMeasurements.pieceId, ids), eq(pieceMeasurements.stage, 'FINAL'))).groupBy(pieceMeasurements.pieceId)

    if (input.decision === 'REWORK' && (!input.reworkJobCardId || !routeById.has(input.reworkJobCardId))) {
      throw new AppError('Pick the operation the pieces are sent back to', 422)
    }

    // What each piece needs
    const plans = locked.map((p) => {
      const block = decisionBlock(input.decision, p.status as PieceState)
      if (block) throw new AppError(`Piece ${p.serialNo} ${block}`, 409)
      const f = finals.find((x) => x.pieceId === p.id)
      const ng = Number(f?.ng ?? 0)
      const ok = Number(f?.ok ?? 0)
      if (needsReason(input.decision, ng, p.status as PieceState) && !reason) {
        throw new AppError(input.decision === 'ACCEPT'
          ? `Piece ${p.serialNo}: give the reason it is accepted (a reading is out of limits, or the operator sent it to rework)`
          : 'Give the reason: what is wrong with the piece', 422)
      }
      const ops: PieceOp[] = opRows.filter((o) => o.pieceId === p.id && routeById.has(o.jobCardId))
        .map((o) => ({ jobCardId: o.jobCardId, sequence: routeById.get(o.jobCardId)!.sequence, status: o.status as OpState, isExternal: !!routeById.get(o.jobCardId)!.isExternal }))
      let changes: OpChange[] = []
      try {
        if (input.decision === 'REJECT') changes = planReject(ops)
        else if (input.decision === 'REWORK') changes = planSendBack(ops, input.reworkJobCardId!)
        else if (p.status === 'REWORK') changes = planAcceptRework(ops)
      } catch (err) { throw new AppError(`Piece ${p.serialNo} ${(err as Error).message}`, 409) }
      const from = lastReached(ops)
      const atLast = !!lastId && changes.some((c) => c.jobCardId === lastId)
      const pieceTo: PieceState | null = input.decision === 'REJECT' ? 'REJECTED' : input.decision === 'REWORK' ? 'REWORK'
        : p.status === 'REWORK' ? (atLast ? 'OK' : 'IN_PROCESS') : null
      return {
        piece: p, ok, ng, changes, decision: input.decision as string, fromJobCardId: from?.jobCardId ?? null,
        toJobCardId: input.decision === 'REWORK' ? input.reworkJobCardId! : null, pieceTo,
      } satisfies PiecePlan
    })

    const applied = await applyPlans(tx, plans, {
      woId, reason, notes, lastId, who, opRows, action: `PIECE_${input.decision}`,
      extra: { decision: input.decision, toOperation: input.reworkJobCardId ?? null },
    })
    return { woId, decision: input.decision, pieces: applied.pieces, ncrNos: applied.ncrNos }
  })
  announce('task-pieces', { woId: done.woId, result: input.decision })
  return done
}

// ── The rework queue ────────────────────────────────────────────────────────

/** Pieces waiting for rework, pieces redone and waiting for quality to look again, and the minutes spent on rework */
export const reworkQueue = async () => {
  const waiting = await db.select({
    pieceId: productionPieces.id, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, lotId: productionLots.id,
    woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name,
    jobCardId: jobCards.id, jcNo: jobCards.jcNo, operationName: operations.name,
    reason: pieceOperations.rejectReason, notes: pieceOperations.notes, flaggedAt: pieceOperations.completedAt, startedAt: pieceOperations.startedAt,
    operatorName: employees.name, taskId: lotTasks.id, taskNo: lotTasks.taskNo, taskStatus: lotTasks.status, machineName: machines.name,
  }).from(pieceOperations)
    .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
    .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
    .leftJoin(items, eq(workOrders.itemId, items.id))
    .innerJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
    .leftJoin(operations, eq(jobCards.operationId, operations.id))
    .leftJoin(lotTasks, eq(pieceOperations.taskId, lotTasks.id))
    .leftJoin(machines, eq(lotTasks.machineId, machines.id))
    .leftJoin(employees, eq(pieceOperations.operatorId, employees.id))
    .where(and(eq(pieceOperations.status, 'REWORK'), notInArray(productionPieces.status, ['RETURNED', 'SCRAPPED', 'REJECTED'])))
    .orderBy(asc(workOrders.woNo), asc(productionPieces.pieceNo)).limit(1000)

  // Quality's decisions on pieces that were ever sent back
  const sentBack = await db.selectDistinct({ pieceId: pieceDecisions.pieceId }).from(pieceDecisions).where(eq(pieceDecisions.decision, 'REWORK')).limit(2000)
  const sentIds = sentBack.map((r) => r.pieceId)
  const decisions = sentIds.length
    ? await db.select({
      pieceId: pieceDecisions.pieceId, decision: pieceDecisions.decision, reason: pieceDecisions.reason, toJobCardId: pieceDecisions.toJobCardId,
      decidedAt: pieceDecisions.decidedAt, decidedBy: pieceDecisions.decidedBy,
    }).from(pieceDecisions).where(inArray(pieceDecisions.pieceId, sentIds)).orderBy(desc(pieceDecisions.decidedAt))
    : []

  const ids = waiting.map((w) => w.pieceId)
  const logs = ids.length
    ? await db.select({ pieceId: jobTimeLogs.pieceId, jobCardId: jobTimeLogs.jobCardId, startedAt: jobTimeLogs.startedAt, sec: jobTimeLogs.durationSec })
      .from(jobTimeLogs).where(inArray(jobTimeLogs.pieceId, ids))
    : []

  const queue = waiting.map((w) => {
    const mine = decisions.filter((d) => d.pieceId === w.pieceId && d.decision === 'REWORK')
    const byQuality = w.flaggedAt === null && mine.some((d) => d.toJobCardId === w.jobCardId)
    const flagged = byQuality ? mine.find((d) => d.toJobCardId === w.jobCardId)!.decidedAt : (w.flaggedAt ?? w.startedAt)
    const seconds = logs.filter((l) => l.pieceId === w.pieceId && l.jobCardId === w.jobCardId && l.startedAt >= flagged).reduce((s, l) => s + Number(l.sec ?? 0), 0)
    return {
      pieceId: w.pieceId, serialNo: w.serialNo, pieceNo: w.pieceNo, lotId: w.lotId, woId: w.woId, woNo: w.woNo, itemCode: w.itemCode, itemName: w.itemName,
      jobCardId: w.jobCardId, operation: w.operationName ?? w.jcNo,
      reason: w.reason, notes: w.notes, flaggedAt: flagged, source: byQuality ? 'QUALITY' : 'OPERATOR',
      operatorName: w.operatorName, taskId: w.taskId, taskNo: w.taskNo, taskStatus: w.taskStatus, machineName: w.machineName,
      rounds: Math.max(mine.length, 1), reworkMinutes: Math.round((seconds / 60) * 10) / 10,
    }
  })

  // Redone: the latest decision of the piece is a REWORK, and the operation it was sent back to is OK again
  const latest = new Map<string, (typeof decisions)[number]>()
  for (const d of decisions) if (!latest.has(d.pieceId)) latest.set(d.pieceId, d)
  const redoneIds = [...latest.values()].filter((d) => d.decision === 'REWORK' && d.toJobCardId).map((d) => d.pieceId)
  const redone = redoneIds.length
    ? await db.select({
      pieceId: productionPieces.id, serialNo: productionPieces.serialNo, status: productionPieces.status, lotId: productionLots.id, woId: workOrders.id, woNo: workOrders.woNo,
      itemCode: items.code, jobCardId: pieceOperations.jobCardId, opStatus: pieceOperations.status, completedAt: pieceOperations.completedAt, operation: operations.name, jcNo: jobCards.jcNo,
    }).from(productionPieces)
      .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
      .innerJoin(workOrders, eq(productionLots.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .innerJoin(pieceOperations, eq(pieceOperations.pieceId, productionPieces.id))
      .innerJoin(jobCards, eq(pieceOperations.jobCardId, jobCards.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .where(and(inArray(productionPieces.id, redoneIds), inArray(productionPieces.status, ['IN_PROCESS', 'OK'])))
    : []
  const again = redone.filter((r) => {
    const d = latest.get(r.pieceId)!
    return r.jobCardId === d.toJobCardId && r.opStatus === 'OK'
  }).map((r) => {
    const d = latest.get(r.pieceId)!
    return {
      pieceId: r.pieceId, serialNo: r.serialNo, lotId: r.lotId, woId: r.woId, woNo: r.woNo, itemCode: r.itemCode, operation: r.operation ?? r.jcNo,
      reason: d.reason, sentAt: d.decidedAt, redoneAt: r.completedAt,
      rounds: decisions.filter((x) => x.pieceId === r.pieceId && x.decision === 'REWORK').length,
    }
  })

  return {
    waiting: queue,
    redone: again,
    totals: {
      waiting: queue.length, redone: again.length,
      reworkMinutes: Math.round(queue.reduce((s, q) => s + q.reworkMinutes, 0) * 10) / 10,
      byQuality: queue.filter((q) => q.source === 'QUALITY').length,
    },
  }
}
