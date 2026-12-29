// Quality Desk (Stock Check and Production Check) request schemas. Wire with validate({ params, query, body }).
import { z } from 'zod'
import { uuid, reqText, optText, idParams, uuidParams } from '@/utils/validation'

export const itemIdParams = uuidParams('itemId')
export { idParams }

export const stockItemsQuery = z.object({ search: z.string().trim().max(100).optional() })

/** Pieces of a stock lot rejected after they were accepted, or put back */
export const lotPiecesBody = z.object({
  pieceIds: z.array(uuid).min(1, 'Pick at least one piece').max(2000),
  reason: reqText(300),
})
export const lotRestoreBody = lotPiecesBody.extend({ as: z.enum(['OK', 'REWORK']).default('OK') })
export const lotReworkBody = lotPiecesBody.extend({ to: z.enum(['REWORK', 'OK']) })
export const lotColumnQuery = z.object({ dimensionId: uuid })
const lotReading = z.object({
  pieceId: uuid, dimensionId: uuid,
  measured: z.coerce.number().finite().nullable().optional(),
  measuredText: z.string().trim().max(50).nullable().optional(),
}).refine((r) => (r.measured !== null && r.measured !== undefined) || !!r.measuredText, { message: 'Enter the reading' })
export const lotReadingsBody = z.object({
  readings: z.array(lotReading).min(1, 'Enter at least one reading').max(5000),
  reason: optText(200),
})
export const lotHoldBody = z.object({ reason: reqText(500) })

export const batchListQuery = z.object({
  itemId: uuid.optional(),
  stockLotId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
  state: z.enum(['open', 'rework', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(300).optional(),
})

export const columnQuery = z.object({ jobCardId: uuid, dimensionId: uuid })

export const setupParams = z.object({ id: uuid, jobCardId: uuid })

const reading = z.object({
  pieceId: uuid, jobCardId: uuid, dimensionId: uuid,
  stage: z.enum(['PROCESS', 'FINAL']),
  measured: z.coerce.number().finite().nullable().optional(),
  measuredText: z.string().trim().max(50).nullable().optional(),
}).refine((r) => (r.measured !== null && r.measured !== undefined) || !!r.measuredText, { message: 'Enter the reading' })

/** Readings at a setup: the operator's corrected, or quality's own. The reason is required when a reading that exists changes. */
export const readingsBody = z.object({
  readings: z.array(reading).min(1, 'Enter at least one reading').max(2000),
  reason: optText(200),
})

export const changeBody = z.object({
  pieceIds: z.array(uuid).min(1, 'Pick at least one piece').max(500),
  action: z.enum(['OK', 'REWORK', 'REWORK_ONE', 'REJECT', 'MOVE']),
  jobCardId: uuid,
  reason: reqText(200),
  notes: optText(1000),
})

export type LotPiecesInput = z.infer<typeof lotPiecesBody>
export type LotReadingsInput = z.infer<typeof lotReadingsBody>
export type ReadingsInput = z.infer<typeof readingsBody>
export type ChangeBodyInput = z.infer<typeof changeBody>
