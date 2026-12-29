// Applies what quality decided about pieces, in the caller's transaction, the same way the tablet would: piece log
// corrections (and the NCR of a rejection), the piece's operations and status, the decision history, tasks that must
// open again, and the batch totals. Used by Piece Decisions (pieceDecision.ts) and Production Check (qcDeskProduction.ts).
import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  productionPieces, pieceOperations, pieceDecisions, jobCards, lotTasks, finishedGoods,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { auditInTx } from '@/modules/auth/audit'
import { bookOutput } from '@/modules/shopfloor/shopfloorOps'
import { recomputeWorkOrder, shiftOf, serialList } from '@/modules/production/taskEngine'
import type { Db } from '@/modules/engineering/drawingLinks'
import { type OpChange, type PieceState, finishedGoodsBlock } from './pieceDecisionRules'

export interface Decider { userId: string; employeeId: string | null }

/** What one piece needs: the operation changes, its status afterwards (null = unchanged) and the decision to keep */
export interface PiecePlan {
  piece: { id: string; serialNo: string; status: string }
  changes: OpChange[]
  /** ACCEPT | REWORK | REJECT | MOVE */
  decision: string
  fromJobCardId: string | null
  toJobCardId: string | null
  pieceTo: PieceState | null
  /** The piece goes into rework while its last setup stays OK: it leaves the "ready for dispatch" count */
  leavesReady?: boolean
  /** The quality readings (latest per dimension) when it was decided */
  ok: number
  ng: number
}

export interface ApplyMeta {
  woId: string
  reason: string | null
  notes: string | null
  lastId: string | null
  who: Decider
  /** Who worked each operation of these pieces (a rejection is booked on the operator who did it) */
  opRows: { pieceId: string; jobCardId: string; operatorId: string | null }[]
  /** For the audit entry */
  action: string
  extra?: Record<string, unknown>
}

/** The note an operation carries after a change */
const noteOf = (decision: string, c: OpChange, reason: string | null, notes: string | null) => {
  const text = notes ?? reason ?? ''
  if (c.to === 'REJECTED' || c.to === 'REWORK') return `Quality: ${text}`
  if (c.to === 'OK') return decision === 'MOVE' ? `Moved on by quality: ${text}` : c.wasRejected ? `Quality took the rejection back: ${text}` : `Quality accepted: ${text}`
  return null
}

export const applyPlans = async (tx: Db, plans: PiecePlan[], meta: ApplyMeta) => {
  const { woId, reason, notes, lastId, who, opRows } = meta

  // Pieces already moved to finished goods cannot all be taken back
  if (lastId) {
    const takenBack = plans.filter((x) => x.decision !== 'ACCEPT' && (x.leavesReady || x.changes.some((c) => c.jobCardId === lastId && c.wasOk))).length
    if (takenBack) {
      const [okAtLast] = await tx.select({ n: sql<number>`count(*)::int` }).from(pieceOperations)
        .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
        .where(and(eq(pieceOperations.jobCardId, lastId), eq(pieceOperations.status, 'OK'), sql`${productionPieces.status} not in ('RETURNED', 'REWORK')`))
      const [moved] = await tx.select({ q: sql<string>`coalesce(sum(${finishedGoods.qty}), 0)::text` }).from(finishedGoods).where(eq(finishedGoods.woId, woId))
      const block = finishedGoodsBlock(Number(moved?.q ?? 0), Number(okAtLast?.n ?? 0), takenBack)
      if (block) throw new AppError(block, 409)
    }
  }

  // Piece log corrections and the NCR, per operation
  const involved = [...new Set(plans.flatMap((x) => x.changes.map((c) => c.jobCardId)))]
  const jcInfo = involved.length
    ? await tx.select({ id: jobCards.id, jcNo: jobCards.jcNo, routingOperationId: jobCards.routingOperationId }).from(jobCards).where(inArray(jobCards.id, involved))
    : []
  const bookings = new Map<string, { good: number; reject: number; serials: { serialNo: string }[]; operatorId: string | null }>()
  const book = (jobCardId: string, piece: { serialNo: string }, good: number, reject: number, operatorId: string | null) => {
    const b = bookings.get(jobCardId) ?? { good: 0, reject: 0, serials: [], operatorId: null }
    b.good += good; b.reject += reject
    if (reject > 0) b.serials.push(piece)
    b.operatorId = b.operatorId ?? operatorId
    bookings.set(jobCardId, b)
  }
  for (const x of plans) {
    for (const c of x.changes) {
      // A piece moved on past a setup was not made there: no piece log (and no tool wear) for it
      if (x.decision === 'MOVE' && c.to === 'OK') continue
      const opOperator = opRows.find((o) => o.pieceId === x.piece.id && o.jobCardId === c.jobCardId)?.operatorId ?? null
      // A reject taken back is a −1 reject; an OK taken back a −1 good
      const back = c.wasRejected ? -1 : 0
      if (c.to === 'REJECTED') book(c.jobCardId, x.piece, c.wasOk ? -1 : 0, 1, opOperator)
      else if (c.to === 'OK') book(c.jobCardId, x.piece, 1, back, opOperator)
      else if (c.wasOk) book(c.jobCardId, x.piece, -1, back, opOperator)
      else if (back) book(c.jobCardId, x.piece, 0, back, opOperator)
    }
  }
  const ncrByJobCard = new Map<string, string | null>()
  for (const [jobCardId, b] of bookings) {
    if (!b.good && !b.reject) continue
    const operatorId = who.employeeId ?? b.operatorId
    if (!operatorId) throw new AppError('Your login has no employee record and the operator of this operation is not known: ask HR to link your user to an employee', 422)
    const shiftId = await shiftOf(operatorId)
    const jc = jcInfo.find((j) => j.id === jobCardId)
    const out = await bookOutput(tx, {
      jobCardId, refNo: jc?.jcNo ?? '', routingOperationId: jc?.routingOperationId ?? null, operatorId, shiftId,
      goodQty: b.good, rejectQty: b.reject, reasons: reason && b.reject > 0 ? [reason] : [],
      ncrDetail: b.reject > 0 ? `${serialList(b.serials)} (rejected by quality after inspection)` : undefined,
    })
    ncrByJobCard.set(jobCardId, out.ncrNo)
  }

  // Apply to the pieces
  const now = new Date()
  for (const x of plans) {
    for (const c of x.changes) {
      const note = noteOf(x.decision, c, reason, notes)
      const set = c.to === 'REJECTED' ? { status: 'REJECTED' as const, completedAt: now, rejectReason: reason, notes: note }
        : c.to === 'REWORK' ? { status: 'REWORK' as const, completedAt: null, rejectReason: reason, notes: note }
        : c.to === 'OK' ? { status: 'OK' as const, completedAt: now, rejectReason: null, notes: note }
        : { status: 'QUEUED' as const, completedAt: null }
      await tx.update(pieceOperations).set(set).where(and(eq(pieceOperations.pieceId, x.piece.id), eq(pieceOperations.jobCardId, c.jobCardId)))
    }
    if (x.pieceTo) {
      await tx.update(productionPieces).set({ status: x.pieceTo, ...(x.pieceTo === 'REJECTED' ? { rejectReason: reason } : x.piece.status === 'REJECTED' ? { rejectReason: null } : {}) })
        .where(eq(productionPieces.id, x.piece.id))
    }
    await tx.insert(pieceDecisions).values({
      pieceId: x.piece.id, woId, decision: x.decision, fromJobCardId: x.fromJobCardId, toJobCardId: x.toJobCardId, reason, notes,
      okReadings: x.ok, ngReadings: x.ng,
      ncrNo: x.decision === 'REJECT' && x.fromJobCardId ? ncrByJobCard.get(x.changes.find((c) => c.to === 'REJECTED')?.jobCardId ?? x.fromJobCardId) ?? null : null,
      decidedBy: who.userId, decidedAt: now,
    })
  }

  // A finished task that has pieces to redo again is open again (a task with a machine goes back to its machine's queue)
  const reopen = [...new Set(plans.flatMap((x) => x.changes.filter((c) => c.to === 'REWORK' || c.to === 'QUEUED').map((c) => c.jobCardId)))]
  if (reopen.length) {
    const pieceIds = plans.map((x) => x.piece.id)
    const lotIds = (await tx.select({ lotId: productionPieces.lotId }).from(productionPieces).where(inArray(productionPieces.id, pieceIds))).map((r) => r.lotId)
    await tx.update(lotTasks).set({ status: sql`(case when ${lotTasks.machineId} is null then 'OPEN' else 'ASSIGNED' end)::lot_task_status`, completedAt: null, updatedAt: now })
      .where(and(inArray(lotTasks.jobCardId, reopen), inArray(lotTasks.lotId, lotIds), eq(lotTasks.status, 'DONE')))
  }
  await recomputeWorkOrder(tx, woId)
  await auditInTx(tx, {
    userId: who.userId, action: meta.action, entityType: 'work_order', entityId: woId,
    newValues: { pieces: plans.map((x) => x.piece.serialNo), reason, ...(meta.extra ?? {}) },
  })
  return { woId, pieces: plans.length, ncrNos: [...new Set([...ncrByJobCard.values()].filter((n): n is string => !!n))] }
}
