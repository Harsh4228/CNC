// engineering request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
// Upload routes are multipart: every body field arrives as a string, so run validate() after multer.
import { z } from 'zod'
import { ppapStatusEnum, drawingTypeEnum } from '@/db/schema'
import { uuid, reqText, optText, optDate, bool, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

const blankToUndef = (v: unknown) => (v === '' || v === null || v === 'ALL' ? undefined : v)
const optQueryUuid = z.preprocess(blankToUndef, uuid.optional())
const ppapStatus = z.enum(ppapStatusEnum.enumValues)

export const emptyQuery = emptyObject
export const emptyBody = emptyObject

// ── Drawings ──────────────────────────────────────────────────────────────────
const optQueryBool = z.preprocess(blankToUndef, bool.optional())
export const listDrawingsQuery = listQueryWith({ itemId: optQueryUuid, unassigned: optQueryBool })
export const drawingIdParams = idParams
export const revisionIdParams = uuidParams('revId')

// '' / null clear the field (null); omitted = leave unchanged
const optBodyUuid = z.preprocess(v => (v === '' ? null : v), uuid.nullable().optional())
const drawingType = z.enum(drawingTypeEnum.enumValues)

/**
 * Single drawing upload (multipart; the file itself is checked in the service).
 * - New drawing: drawingNo required; itemId optional (blank = Unassigned until an item is created for it).
 * - Revision (isRevision=true): drawingId required; itemId, when sent, must be the drawing's item.
 */
export const uploadDrawingSchema = z.object({
  isRevision: bool.optional(),
  drawingId: optBodyUuid,
  drawingNo: optText(100),
  title: optText(255),
  drawingType: z.preprocess(v => (v === '' ? undefined : v), drawingType.optional()),
  itemId: optBodyUuid,
  isPrimary: bool.optional(),
  revision: reqText(20),
  changeNotes: optText(5000),
  receivedDate: optDate,
  customerRef: optText(100),
}).superRefine((d, ctx) => {
  if (d.isRevision && !d.drawingId) ctx.addIssue({ code: 'custom', path: ['drawingId'], message: 'Select the drawing to revise' })
  if (!d.isRevision && !d.drawingNo) ctx.addIssue({ code: 'custom', path: ['drawingNo'], message: 'Drawing no is required' })
})

/** Edit drawing details / item link (JSON). itemId null = back to Unassigned. Revisions are not edited here. */
export const updateDrawingSchema = z.object({
  drawingNo: reqText(100).optional(),
  title: optText(255).optional(),
  drawingType: drawingType.optional(),
  itemId: optBodyUuid,
  isPrimary: bool.optional(),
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
export const routingOpIdParams = uuidParams('opId')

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
