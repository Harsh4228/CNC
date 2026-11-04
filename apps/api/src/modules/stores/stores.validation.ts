// stores request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { lotStatusEnum, pieceStatusEnum, stockTxnTypeEnum } from '@/db/schema/stores.schema'
import { uuid, optUuid, reqText, idParams, uuidParams, listQuery, listQueryWith, emptyObject } from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
/** Quantity > 0, kept as a number (the service does stock arithmetic). */
const posQty = z.coerce.number().positive('Must be greater than 0')
const optPosQty = z.preprocess(v => (isBlank(v) ? undefined : v), posQty.optional())

// ── Params ───────────────────────────────────────────────────────────────────
export { idParams }
export const materialIdParams = uuidParams('materialId')
export const jobCardIdParams = uuidParams('jobCardId')

// ── Stock / lots ─────────────────────────────────────────────────────────────
export const stockQuery = listQuery

export const lotListQuery = listQueryWith({
  materialId: uuid.optional(),
  status: z.enum(lotStatusEnum.enumValues).optional(),
})

export const lotStatusSchema = z.object({ status: z.enum(lotStatusEnum.enumValues) })

export const adjustStockSchema = z.object({
  qty: z.coerce.number().refine(n => n !== 0, 'Adjustment cannot be zero'),
  notes: reqText(1000),
})

export const lotPiecesQuery = listQueryWith({
  status: z.enum(pieceStatusEnum.enumValues).optional(),
  jobCardId: uuid.optional(),
})

export const emptyBody = emptyObject

// ── Ledger ───────────────────────────────────────────────────────────────────
export const ledgerQuery = listQueryWith({
  materialId: uuid.optional(),
  txnType: z.enum(stockTxnTypeEnum.enumValues).optional(),
})

// ── Issuance / returns ───────────────────────────────────────────────────────
export const issueListQuery = listQueryWith({ jobCardId: uuid.optional(), woId: uuid.optional() })

/**
 * Stores page sends { jobCardId, materialId, materialLotId, qtyIssued }.
 * The operator request screen sends { jobCardId, materialId, quantity } without a lot —
 * the service then picks the oldest available lot (FIFO).
 */
export const issueMaterialSchema = z
  .object({
    jobCardId: uuid.optional(),
    woId: uuid.optional(),
    materialId: uuid,
    materialLotId: optUuid.optional(),
    qtyIssued: optPosQty,
    quantity: optPosQty,
  })
  .refine(v => v.qtyIssued !== undefined || v.quantity !== undefined, { path: ['qtyIssued'], message: 'Quantity is required' })
  .refine(v => !!v.jobCardId !== !!v.woId, { path: ['jobCardId'], message: 'Choose the job card or the work order' })
  .transform(({ quantity, qtyIssued, materialLotId, ...v }) => ({
    ...v,
    materialLotId: materialLotId ?? null,
    qtyIssued: (qtyIssued ?? quantity)!,
  }))

export const returnMaterialSchema = z.object({
  materialLotId: uuid,
  materialId: uuid,
  qtyReturned: posQty,
  jobCardId: optUuid.optional(),
  notes: reqText(1000),
})

export type StockQuery = z.infer<typeof stockQuery>
export type LotListQuery = z.infer<typeof lotListQuery>
export type LotPiecesQuery = z.infer<typeof lotPiecesQuery>
export type LedgerQuery = z.infer<typeof ledgerQuery>
export type IssueListQuery = z.infer<typeof issueListQuery>
export type IssueMaterialInput = z.infer<typeof issueMaterialSchema>
export type ReturnMaterialInput = z.infer<typeof returnMaterialSchema>

// ── Material requests (shop floor asks, stores issues / rejects) ─────────────
export const MATERIAL_REQUEST_REASONS = ['SHORTAGE', 'NEW_JOB', 'EXTRA', 'BREAKAGE', 'OTHER'] as const

export const materialRequestListQuery = listQueryWith({
  status: z.enum(['PENDING', 'ISSUED', 'REJECTED', 'CANCELLED']).optional(),
  /** Only the caller's own requests (the operator screen) */
  mine: z.preprocess(v => v === 'true' || v === true, z.boolean()).optional(),
})

export const requestSummaryQuery = z.object({ mine: z.enum(['true', 'false']).optional() })

export const requestMaterialsQuery = z.object({
  taskId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
})

export const createMaterialRequestSchema = z.object({
  taskId: uuid,
  materialId: uuid,
  qty: posQty,
  reason: z.enum(MATERIAL_REQUEST_REASONS),
  notes: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().max(1000).nullable()).optional(),
})

export const issueMaterialRequestSchema = z.object({
  /** Stores may issue an equivalent material instead of the one asked for */
  materialId: uuid.optional(),
  qty: posQty,
  /** Blank = oldest lot that covers the quantity (FIFO) */
  materialLotId: optUuid.optional(),
  note: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().max(1000).nullable()).optional(),
})

export const rejectMaterialRequestSchema = z.object({ note: reqText(1000) })

export type MaterialRequestListQuery = z.infer<typeof materialRequestListQuery>
export type CreateMaterialRequestInput = z.infer<typeof createMaterialRequestSchema>
export type IssueMaterialRequestInput = z.infer<typeof issueMaterialRequestSchema>
