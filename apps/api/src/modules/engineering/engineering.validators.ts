// engineering request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
// Upload routes are multipart: every body field arrives as a string, so run validate() after multer.
import { z } from 'zod'
import { ppapStatusEnum } from '@/db/schema'
import { uuid, reqText, optText, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optQueryUuid = z.preprocess(blankToUndef, uuid.optional())
const ppapStatus = z.enum(ppapStatusEnum.enumValues)

export const emptyQuery = emptyObject
export const emptyBody = emptyObject

// ── Drawings ──────────────────────────────────────────────────────────────────
export const listDrawingsQuery = listQueryWith({ itemId: optQueryUuid })
export const drawingIdParams = idParams
export const revisionIdParams = uuidParams('revId')

export const uploadDrawingRevisionSchema = z.object({
  itemId: uuid,
  revision: reqText(20),
  changeNotes: optText(5000),
})

// ── NC programs ───────────────────────────────────────────────────────────────
export const listNcProgramsQuery = listQueryWith({ itemId: optQueryUuid, machineId: optQueryUuid })
export const ncProgramIdParams = idParams
export const ncVersionParams = uuidParams('id', 'vId')

export const uploadNcProgramSchema = z.object({
  itemId: uuid,
  machineId: uuid,
  programNo: reqText(100),
  description: optText(5000),
  notes: optText(5000),
})

// ── PPAP ──────────────────────────────────────────────────────────────────────
export const listPpapQuery = listQueryWith({
  itemId: optQueryUuid,
  customerId: optQueryUuid,
  status: z.preprocess(blankToUndef, ppapStatus.optional()),
})
export const ppapIdParams = idParams

const ppapFields = {
  itemId: uuid,
  customerId: uuid,
  docType: reqText(100),
  status: ppapStatus.default('PENDING'),
  notes: optText(5000),
}

export const createPpapSchema = z.object(ppapFields)
// Partial without the create-time default, so a file-only re-upload doesn't reset status
export const updatePpapSchema = z.object({ ...ppapFields, status: ppapStatus }).partial()

// ── Drawing Dimensions ────────────────────────────────────────────────────────
export const dimIdParams = uuidParams('dimId')

const DIMENSION_TYPES = ['DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER'] as const
const dimType = z.enum(DIMENSION_TYPES)
const blankNull = (v: unknown) => (v === '' ? null : v)
const optNullText = (max: number) => z.preprocess(blankNull, z.string().max(max).nullable().optional())
const optNullUuid = z.preprocess(blankNull, uuid.nullable().optional())

const dimensionFields = {
  balloonNo: optNullText(10),
  dimensionName: reqText(100),
  dimensionType: dimType,
  isParametric: z.boolean().optional(),
  sizeVariant: optNullText(50),
  sapCode: optNullText(100),
  nominalValue: optNullText(100),
  tolerancePlus: optNullText(50),
  toleranceMinus: optNullText(50),
  unit: z.string().max(20).optional(),
  gdtSymbol: optNullText(20),
  datumReference: optNullText(20),
  isCritical: z.boolean().optional(),
  standardReference: optNullText(200),
  notes: optNullText(2000),
  routingOperationId: optNullUuid,
}

export const createDimensionSchema = z.object(dimensionFields)
export const updateDimensionSchema = z.object(dimensionFields).partial()
