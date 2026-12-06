// Request validation for task-based production (docs/production-tasks.md §4) — planner (production) and
// operator (shopfloor) endpoints. Wire with validate() from @/middleware/validate.
import { z } from 'zod'
import { downtimeReasonEnum, activityTypeEnum } from '@/db/schema'
import { uuid, optUuid, optText, optDate, bool, idParams } from '@/utils/validation'

const MAX_PIECES = 5000
const pieceIds = z.array(uuid).min(1, 'Choose at least one piece').max(MAX_PIECES)
const optPieceIds = z.array(uuid).max(MAX_PIECES)

export const taskParams = idParams

// ── Planner ──────────────────────────────────────────────────────────────────
/** null clears the machine / operator; omitted leaves it */
export const assignTaskBody = z.object({
  machineId: optUuid.optional(),
  operatorId: optUuid.optional(),
  queueRank: z.coerce.number().int().min(0).max(100_000).optional(),
})

export const splitTaskBody = z
  .object({
    pieceIds: optPieceIds.optional(),
    count: z.coerce.number().int().min(1).max(MAX_PIECES).optional(),
    machineId: optUuid.optional(),
    operatorId: optUuid.optional(),
    /** Pieces in the task as the planner saw them — a retried split is refused (409) */
    expectedPieceCount: z.coerce.number().int().min(0).max(1_000_000).optional(),
  })
  .refine(d => !!d.pieceIds?.length || !!d.count, { message: 'Choose the pieces or how many to split off', path: ['count'] })

/** A task → one or more machines at once; the counts must add up to the task's pieces not started. */
export const distributeTaskBody = z.object({
  parts: z.array(z.object({
    machineId: uuid,
    count: z.coerce.number().int().min(1, 'At least 1 piece').max(MAX_PIECES),
  })).min(1, 'Pick at least one machine').max(20),
  /** Pieces in the task as the planner saw them — a retried request is refused (409) */
  expectedPieceCount: z.coerce.number().int().min(0).max(1_000_000).optional(),
}).refine(d => new Set(d.parts.map(p => p.machineId)).size === d.parts.length, { message: 'Each machine only once', path: ['parts'] })

/**
 * One operation (job card) of a batch onto machines: the counts add up to its pieces not started yet. No
 * machine (one part, machineId null) = "any machine": the first free machine of the right type takes it.
 */
export const planMachinesBody = z.object({
  parts: z.array(z.object({
    machineId: uuid.nullable(),
    count: z.coerce.number().int().min(1, 'At least 1 piece').max(MAX_PIECES),
  })).min(1, 'Pick at least one machine').max(20),
  expectedPieceCount: z.coerce.number().int().min(0).max(1_000_000).optional(),
})
  .refine(d => new Set(d.parts.map(p => p.machineId)).size === d.parts.length, { message: 'Each machine only once', path: ['parts'] })
  .refine(d => d.parts.length === 1 || d.parts.every(p => p.machineId), { message: '"Any machine" cannot be mixed with machines', path: ['parts'] })

export const movePiecesBody = z.object({ pieceIds, toTaskId: uuid })
export const mergeTaskBody = z.object({ fromTaskId: uuid })

export const machineQueuesQuery = z.object({ machineType: z.string().trim().max(30).optional() })
export const reorderQueueBody = z.object({ machineId: uuid, taskIds: z.array(uuid).min(1).max(1000) })

/** Omitted qty = every piece available */
export const finishedGoodsBody = z.object({
  qty: z.coerce.number().int('Whole pieces only').min(1).max(1_000_000).optional(),
  storageLocation: optText(255).optional(),
  /** Pieces already in finished goods as the planner saw them — a retried move is refused (409) */
  expectedMoved: z.coerce.number().min(0).max(100_000_000).optional(),
})

export const decideFirstOffBody = z.object({ approved: bool, note: optText(1000).optional() })
export const overrideFirstOffBody = z.object({
  reason: z.string().trim().min(3, 'Give the reason (it is kept in the audit log)').max(500),
})

/** Omitted pieceIds = all ready pieces */
export const sendTaskBody = z.object({
  pieceIds: optPieceIds.optional(),
  vendorId: optUuid.optional(),
  /** Blank = the next job-work challan number (JW-…) */
  challanNo: z.preprocess(v => (v === '' ? undefined : v), z.string().trim().max(100).optional()),
  expectedReturn: optDate.optional(),
  vehicleNo: z.preprocess(v => (v === '' ? undefined : v), z.string().trim().max(50).optional()),
  /** The challan: what the vendor does, value per piece, transport for the e-way bill, notes */
  process: optText(255).optional(),
  valuePerPiece: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(0).max(100_000_000).optional()),
  transporter: optText(255).optional(),
  transporterId: optText(15).optional(),
  lrNo: optText(100).optional(),
  distanceKm: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0).max(4000).optional()),
  transportName: optText(100).optional(),
  loadingName: optText(100).optional(),
  loadingTime: optText(10).optional(),
  notes: optText(2000).optional(),
})

export const receiveTaskBody = z
  .object({
    okPieceIds: optPieceIds.optional().default([]),
    rejectedPieceIds: optPieceIds.optional().default([]),
    reason: optText(100).optional(),
  })
  .refine(d => d.okPieceIds.length + d.rejectedPieceIds.length > 0, { message: 'Choose the pieces received', path: ['okPieceIds'] })

// ── Operator (operatorId only honoured for supervisors acting on behalf) ─────
const actor = { operatorId: optUuid.optional() }

export const actorBody = z.object(actor)
export const takeTaskBody = z.object({ ...actor, machineId: optUuid.optional() })
export const startTaskBody = z.object({ ...actor, machineId: optUuid.optional() })
export const pauseTaskBody = z.object({
  ...actor,
  reason: z.enum(downtimeReasonEnum.enumValues),
  notes: optText(2000).optional(),
  /** End of shift: the job stays paused on the machine, free for the next shift's operator (operator cleared) */
  endShift: bool.optional(),
})
/** splitRemaining: move the pieces not done to a new OPEN task and finish this one */
export const completeTaskBody = z.object({ ...actor, splitRemaining: bool.optional() })
export const startPiecesBody = z.object({ ...actor, pieceIds })
export const completePiecesBody = z.object({
  ...actor,
  pieceIds,
  result: z.enum(['OK', 'REJECTED', 'REWORK']),
  /** Pieces not started yet are started and recorded in the same step (one tap, one request) */
  startFirst: z.boolean().optional(),
  /** When the operator tapped (server-corrected tablet clock) — used for a result replayed from the offline outbox */
  clientAt: z.coerce.date().optional(),
  // Reject reason master id / code / category (required for REJECTED)
  reason: z.string().trim().max(100).optional().nullable(),
  notes: optText(1000).optional(),
})
/** A booked piece's result changed afterwards: OK → rejected or rejected → OK */
export const changePieceResultBody = z.object({
  ...actor,
  result: z.enum(['OK', 'REJECTED']),
  reason: z.string().trim().max(100).optional().nullable(),
  notes: optText(500).optional(),
})
export const requestFirstOffBody = z.object({ ...actor, pieceId: uuid })
/** Timer taps: when the operator tapped (server clock as the tablet knows it) and which browser tab sent it */
const tap = { clientAt: z.coerce.date().optional(), clientId: z.string().max(64).optional() }
export const taskActivityBody = z.object({
  ...actor,
  ...tap,
  activity: z.enum(activityTypeEnum.enumValues),
  /** The timer button's name (Admin → Work timers); left out = the activity's own name */
  label: optText(60).optional(),
  pieceId: optUuid.optional(),
  notes: optText(500).optional(),
})
export const taskStopActivityBody = z.object({ ...actor, ...tap })

export type AssignTaskBody = z.infer<typeof assignTaskBody>
export type SplitTaskBody = z.infer<typeof splitTaskBody>
export type DistributeTaskBody = z.infer<typeof distributeTaskBody>
export type PlanMachinesBody = z.infer<typeof planMachinesBody>
export type SendTaskBody = z.infer<typeof sendTaskBody>
export type ReceiveTaskBody = z.infer<typeof receiveTaskBody>
export type ChangePieceResultBody = z.infer<typeof changePieceResultBody>
export type CompletePiecesBody = z.infer<typeof completePiecesBody>
export type TaskActivityBody = z.infer<typeof taskActivityBody>
export type TaskStopActivityBody = z.infer<typeof taskStopActivityBody>
export type PauseTaskBody = z.infer<typeof pauseTaskBody>

// ── Return to customer (return challan) ─────────────────────────────────────
const returnHeader = {
  returnNo: optText(100).optional(),
  returnDate: optDate.optional(),
  customerId: optUuid.optional(),
  reason: z.string().trim().min(3, 'Say why the material goes back').max(1000),
  vehicleNo: optText(50).optional(),
  transporter: optText(255).optional(),
  transporterId: optText(15).optional(),
  lrNo: optText(100).optional(),
  distanceKm: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0).max(4000).optional()),
  transportName: optText(100).optional(),
  loadingName: optText(100).optional(),
  loadingTime: optText(10).optional(),
  notes: optText(2000).optional(),
}
/** Pieces of a batch back to the customer: how many from which stage (see workOrderReturnStages) */
export const returnFromWorkOrderBody = z.object({
  ...returnHeader,
  lines: z.array(z.object({
    stage: z.string().regex(/^(NOT_STARTED|FINISHED|FG|REJECTED_MATERIAL|REJECTED_OTHER|AFTER:[0-9a-f-]{36})$/, 'Unknown stage'),
    qty: z.coerce.number().int('Whole pieces only').min(0).max(1_000_000),
  })).min(1).max(100),
  /** Our own goods: the rate per piece of each stage (they are sold — the tax invoice is made in the same step) */
  rates: z.array(z.object({ stage: z.string().min(1).max(60), unitPrice: z.coerce.number().min(0).max(100_000_000) })).max(100).optional(),
})
/** Customer's stock never issued, back from its store lot */
export const returnFromLotBody = z.object({ ...returnHeader, qty: z.coerce.number().positive().max(1_000_000) })
export const materialReturnsQuery = z.object({ woId: optUuid.optional(), itemLotId: optUuid.optional(), itemId: optUuid.optional(), customerId: optUuid.optional(), receiptLineId: optUuid.optional(), returnType: z.enum(['CUSTOMER', 'SUPPLIER']).optional(), search: optText(100).optional() })
