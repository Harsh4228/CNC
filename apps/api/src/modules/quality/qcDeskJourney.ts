// Quality → Production Check: the full story of one piece (for the admin and quality): its path through the setups, how
// many times each setup was done, who and which machine, every decision (rework, move, reject, OK) and every correction.
import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { productionPieces, productionLots, workOrders, pieceOperations, pieceDecisions, pieceMeasurementEdits, pieceMeasurements, employees, machines, users, items } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { routeOf } from './pieceDecision'

export const pieceJourney = async (pieceId: string) => {
  const [piece] = await db.select({
    id: productionPieces.id, serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, status: productionPieces.status,
    rejectReason: productionPieces.rejectReason, lotId: productionPieces.lotId, lotNo: productionLots.lotNo, woId: productionLots.woId,
    woNo: workOrders.woNo, itemCode: items.code,
  }).from(productionPieces).innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id))
    .innerJoin(workOrders, eq(productionLots.woId, workOrders.id)).leftJoin(items, eq(workOrders.itemId, items.id))
    .where(eq(productionPieces.id, pieceId)).limit(1)
  if (!piece) throw new AppError('Piece not found', 404)
  const route = await routeOf(db, piece.woId)
  const name = (id: string | null) => { const r = route.find((x) => x.id === id); return r ? `${r.sequence} · ${r.name ?? r.jcNo}` : null }

  const [ops, decisions, edits, reads, changed, added] = await Promise.all([
    db.select({
      jobCardId: pieceOperations.jobCardId, status: pieceOperations.status, startedAt: pieceOperations.startedAt, completedAt: pieceOperations.completedAt,
      operator: employees.name, machine: machines.name, rejectReason: pieceOperations.rejectReason, notes: pieceOperations.notes,
    }).from(pieceOperations).leftJoin(employees, eq(pieceOperations.operatorId, employees.id)).leftJoin(machines, eq(pieceOperations.machineId, machines.id))
      .where(eq(pieceOperations.pieceId, pieceId)),
    db.select({
      decision: pieceDecisions.decision, reason: pieceDecisions.reason, fromId: pieceDecisions.fromJobCardId, toId: pieceDecisions.toJobCardId,
      ncrNo: pieceDecisions.ncrNo, at: pieceDecisions.decidedAt, by: users.username,
    }).from(pieceDecisions).leftJoin(users, eq(pieceDecisions.decidedBy, users.id)).where(eq(pieceDecisions.pieceId, pieceId)).orderBy(asc(pieceDecisions.decidedAt)),
    db.select({ jobCardId: pieceMeasurementEdits.jobCardId, n: sql<number>`count(*)::int` }).from(pieceMeasurementEdits).where(eq(pieceMeasurementEdits.pieceId, pieceId)).groupBy(pieceMeasurementEdits.jobCardId),
    db.select({
      jobCardId: pieceMeasurements.jobCardId,
      ok: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'OK')::int`,
      ng: sql<number>`count(*) filter (where ${pieceMeasurements.result} = 'NG')::int`,
    }).from(pieceMeasurements).where(eq(pieceMeasurements.pieceId, pieceId)).groupBy(pieceMeasurements.jobCardId),
    // Every changed reading (old and new value, why, who), and every reading quality added by hand
    db.select({
      jobCardId: pieceMeasurementEdits.jobCardId, name: pieceMeasurementEdits.characteristic, stage: pieceMeasurementEdits.stage,
      oldMeasured: pieceMeasurementEdits.oldMeasured, oldText: pieceMeasurementEdits.oldText, newMeasured: pieceMeasurementEdits.newMeasured, newText: pieceMeasurementEdits.newText,
      reason: pieceMeasurementEdits.reason, at: pieceMeasurementEdits.editedAt, by: users.username,
    }).from(pieceMeasurementEdits).leftJoin(users, eq(pieceMeasurementEdits.editedBy, users.id)).where(eq(pieceMeasurementEdits.pieceId, pieceId)),
    db.select({
      jobCardId: pieceMeasurements.jobCardId, name: pieceMeasurements.characteristic, stage: pieceMeasurements.stage,
      measured: pieceMeasurements.measured, text: pieceMeasurements.measuredText, result: pieceMeasurements.result, at: pieceMeasurements.measuredAt, by: users.username,
    }).from(pieceMeasurements).leftJoin(users, eq(pieceMeasurements.measuredBy, users.id)).where(and(eq(pieceMeasurements.pieceId, pieceId), eq(pieceMeasurements.source, 'MANUAL'))),
  ])
  const val = (m: string | null, t: string | null) => (m !== null ? String(Number(m)) : t ?? '-')
  const readingEvents = [
    ...changed.map((c) => ({
      decision: 'READING_CHANGED', reason: c.reason, from: name(c.jobCardId), to: null as string | null, ncrNo: null as string | null, at: c.at, by: c.by,
      detail: `${c.name} (${c.stage === 'FINAL' ? 'quality' : 'operator'}): ${val(c.oldMeasured, c.oldText)} → ${val(c.newMeasured, c.newText)}`,
    })),
    ...added.map((a) => ({
      decision: 'READING_ADDED', reason: null as string | null, from: name(a.jobCardId), to: null as string | null, ncrNo: null as string | null, at: a.at, by: a.by,
      detail: `${a.name} (${a.stage === 'FINAL' ? 'quality' : 'operator'}): ${val(a.measured, a.text)}${a.result ? ` · ${a.result}` : ''}`,
    })),
  ]
  const setups = route.map((r) => {
    const o = ops.find((x) => x.jobCardId === r.id)
    const redone = decisions.filter((d) => d.toId === r.id && (d.decision === 'REWORK' || d.decision === 'MOVE')).length
    const rd = reads.find((x) => x.jobCardId === r.id)
    return {
      id: r.id, sequence: r.sequence, name: r.name ?? r.jcNo, isExternal: !!r.isExternal,
      status: o?.status ?? 'QUEUED', startedAt: o?.completedAt || o?.status !== 'QUEUED' ? o?.startedAt ?? null : null, completedAt: o?.completedAt ?? null,
      operator: o?.operator ?? null, machine: o?.machine ?? null, rejectReason: o?.rejectReason ?? null, notes: o?.notes ?? null,
      /** Times quality sent the piece back or moved it to this setup */
      timesRedone: redone, readingsOk: rd?.ok ?? 0, readingsNg: rd?.ng ?? 0, corrections: edits.find((x) => x.jobCardId === r.id)?.n ?? 0,
    }
  })
  return {
    piece: { id: piece.id, serialNo: piece.serialNo, pieceNo: piece.pieceNo, status: piece.status, rejectReason: piece.rejectReason, lotId: piece.lotId, lotNo: piece.lotNo, woNo: piece.woNo, itemCode: piece.itemCode },
    setups,
    // Quality's decisions and reading changes in one timeline, latest first
    events: [
      ...decisions.map((d) => ({ decision: d.decision, reason: d.reason, from: name(d.fromId), to: name(d.toId), ncrNo: d.ncrNo, at: d.at, by: d.by, detail: null as string | null })),
      ...readingEvents,
    ].sort((a, b) => +new Date(b.at) - +new Date(a.at)),
  }
}
