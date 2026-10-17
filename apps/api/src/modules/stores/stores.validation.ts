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
export const noQuery = emptyObject

// ── Ledger ───────────────────────────────────────────────────────────────────
export const ledgerQuery = listQueryWith({
  materialId: uuid.optional(),
  txnType: z.enum(stockTxnTypeEnum.enumValues).optional(),
})

// ── Issuance / returns ───────────────────────────────────────────────────────
export const issueListQuery = listQueryWith({ jobCardId: uuid.optional() })

/**
 * Stores page sends { jobCardId, materialId, materialLotId, qtyIssued }.
 * The operator request screen sends { jobCardId, materialId, quantity } without a lot —
 * the service then picks the oldest available lot (FIFO).
 */
export const issueMaterialSchema = z
  .object({
    jobCardId: uuid,
    materialId: uuid,
    materialLotId: optUuid.optional(),
    qtyIssued: optPosQty,
    quantity: optPosQty,
  })
  .refine(v => v.qtyIssued !== undefined || v.quantity !== undefined, { path: ['qtyIssued'], message: 'Quantity is required' })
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
