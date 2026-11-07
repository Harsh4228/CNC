// shopfloor request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { downtimeReasonEnum, activityTypeEnum } from '@/db/schema'
import { uuid, optUuid, optText, reqDate, optDate, idParams } from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
/** Piece count logged by an operator: whole number, never negative, blank → 0. */
const pieceQty = z.preprocess(
  v => (v === '' || v === undefined || v === null ? 0 : v),
  z.coerce.number().int('Piece count must be a whole number').min(0, 'Piece count cannot be negative').max(1_000_000),
)
/** YYYY-MM-DD report date (kept as a string — the service builds the day window). */
const reportDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional()

// ── Params ───────────────────────────────────────────────────────────────────
export const jobCardParams = idParams
export const machineParams = idParams
export const qrParams = z.object({ qrCode: z.string().trim().min(1).max(500) })

// ── Bodies ───────────────────────────────────────────────────────────────────
export const scanBody = z.object({ qrCode: z.string().trim().min(1, 'QR code is required').max(500) })

/** start / resume / stop / complete. operatorId is only honoured for ADMIN/MANAGER acting on behalf. */
export const jobActionBody = z.object({
  operatorId: optUuid.optional(),
  machineId: optUuid.optional(),
  shiftId: optUuid.optional(),
})

export const pauseBody = jobActionBody.extend({
  reasonCategory: z.enum(downtimeReasonEnum.enumValues).optional(),
  reason: z.enum(downtimeReasonEnum.enumValues).optional(),
  description: optText(2000).optional(),
})

export const logPiecesBody = z
  .object({
    operatorId: optUuid.optional(),
    shiftId: optUuid.optional(),
    goodQty: pieceQty,
    rejectQty: pieceQty,
    // Reject reason master ids (uuid) or reason category codes (e.g. DIMENSION)
    rejectReasons: z.array(z.string().trim().min(1).max(100)).max(20).optional().default([]),
  })
  .refine(d => d.goodQty + d.rejectQty > 0, { message: 'Enter at least one good or rejected piece', path: ['goodQty'] })

export const logDowntimeBody = z
  .object({
    machineId: uuid,
    jobCardId: optUuid.optional(),
    operatorId: optUuid.optional(),
    shiftId: optUuid.optional(),
    startTime: reqDate,
    endTime: optDate.optional(),
    reasonCategory: z.enum(downtimeReasonEnum.enumValues),
    description: optText(2000).optional(),
  })
  .refine(d => !d.endTime || d.endTime >= d.startTime, { message: 'End time must be after start time', path: ['endTime'] })

// ── Query ────────────────────────────────────────────────────────────────────
/** my-jobs / my-history: operatorId is only honoured for ADMIN/MANAGER. */
export const operatorQuery = z.object({ operatorId: uuid.optional(), machineId: uuid.optional() })

export const dailyProductionQuery = z.object({
  machineId: uuid.optional(),
  date: reportDate,
})

export const downtimeReportQuery = z.object({
  machineId: uuid.optional(),
  shiftId: uuid.optional(),
  date: reportDate,
})

export type JobActionBody = z.infer<typeof jobActionBody>
export type PauseBody = z.infer<typeof pauseBody>
export type LogPiecesBody = z.infer<typeof logPiecesBody>
export type LogDowntimeBody = z.infer<typeof logDowntimeBody>

// ── Pieces & activity timeline ───────────────────────────────────────────────
export const pieceParams = z.object({ id: uuid, pieceId: uuid })

/** Start an activity timer (ends the running one). Per-piece activities name the piece. */
export const activityBody = z.object({
  operatorId: optUuid.optional(),
  activity: z.enum(activityTypeEnum.enumValues),
  pieceId: optUuid.optional(),
  notes: optText(500).optional(),
})
export const stopActivityBody = z.object({ operatorId: optUuid.optional() })

/** Finish one piece at this operation */
export const pieceResultBody = z.object({
  operatorId: optUuid.optional(),
  result: z.enum(['OK', 'REJECTED', 'REWORK']),
  rejectReason: z.string().trim().max(100).optional().nullable(),
  notes: optText(1000).optional(),
})

export type ActivityBody = z.infer<typeof activityBody>
export type PieceResultBody = z.infer<typeof pieceResultBody>

// ── Shift floor: breaks, handover, urgent stop, P1 pre-empt ──────────────────
const breakTypes = ['LUNCH', 'TEA', 'WASHROOM', 'OTHER'] as const
/** Why the machine stopped during a break (the operator-facing list; Lunch is the default for a lunch break) */
const stopReasons = ['LUNCH_BREAK', 'NO_OPERATOR', 'NO_MATERIAL', 'WAITING_INSPECTION', 'OTHER'] as const
const pastDate = z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.date().optional())

export const startBreakBody = z.object({
  operatorId: optUuid.optional(),
  machineId: optUuid.optional(),
  breakType: z.enum(breakTypes),
  /** true: the machine keeps cycling; false: it is stopped for the break */
  machineRunning: z.boolean(),
  stopReason: z.enum(stopReasons).optional(),
  startedAt: pastDate,
  notes: optText(500).optional(),
}).refine(d => d.machineRunning || d.stopReason !== undefined || d.breakType !== undefined, { message: 'Pick why the machine stopped', path: ['stopReason'] })

export const endBreakBody = z.object({ operatorId: optUuid.optional(), endedAt: pastDate })

export const handoverBody = z.object({
  machineId: uuid,
  taskId: optUuid.optional(),
  /** Leave empty when the first operator of the shift arrived late */
  fromOperatorId: optUuid.optional(),
  toOperatorId: uuid,
  kind: z.enum(['OPERATOR_CHANGE', 'SHIFT_CHANGE']).optional(),
  /** When the outgoing operator really stopped (default now) */
  endedAt: pastDate,
  /** When the incoming operator really started (default now) */
  startedAt: pastDate,
  notes: optText(500).optional(),
})

export const urgentStopBody = z.object({
  operatorId: optUuid.optional(),
  reason: z.string().trim().min(3, 'Say why the machine is being stopped').max(300),
  /** KEEP: the piece stays in the machine and resumes later. REWORK: it goes to rework. */
  piece: z.enum(['KEEP', 'REWORK']).default('KEEP'),
})

export const preemptBody = z.object({
  p1TaskId: uuid,
  notes: optText(300).optional(),
})
