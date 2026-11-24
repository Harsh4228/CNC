// production request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { woPriorityEnum, woStatusEnum, jcStatusEnum } from '@/db/schema'
import { uuid, optUuid, optText, reqText, optNum, optDate, bool, idParams, listQueryWith, emptyObject } from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
/** Planned quantity: must be > 0, stored in a numeric column (string). */
const positiveQty = z.coerce.number().positive('Quantity must be greater than 0').max(10_000_000).transform(String)

// ── Params ───────────────────────────────────────────────────────────────────
export const workOrderParams = idParams
export const jobCardParams = idParams

// ── Work orders ──────────────────────────────────────────────────────────────
const workOrderShape = {
  itemId: uuid,
  soId: optUuid.optional(),
  qty: positiveQty,
  startDate: optDate.optional(),
  dueDate: optDate.optional(),
  priority: z.enum(woPriorityEnum.enumValues).optional(),
  notes: optText(5000).optional(),
  /** The production lot number for this work order (unique); blank = generated at release */
  lotNo: z.preprocess(v => (typeof v === 'string' && !v.trim() ? null : v),
    z.string().trim().max(50).regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/, 'Letters, digits and - / _ . only').nullable()).optional(),
}

const datesInOrder = (d: { startDate?: Date | null; dueDate?: Date | null }) =>
  !d.startDate || !d.dueDate || d.dueDate >= d.startDate
const datesMessage = { message: 'Due date must be on or after the start date', path: ['dueDate'] }

/** One operation row supplied by the manager at work order creation time. */
const woOperationRow = z.object({
  /** The routing operation id (null if manually added outside the routing). */
  routingOperationId: optUuid.optional(),
  /** The master operation id (required). */
  operationId: uuid,
  /** Display order — manager can re-sequence freely. */
  sequence: z.coerce.number().int().min(1),
  isExternal: z.boolean().optional(),
  vendorId: optUuid.optional(),
  firstOffQty: z.coerce.number().int().min(1).optional(),
  settingApprovalRequired: z.boolean().optional(),
})

/** From a Sales Order line (`soItemId`) item, SO, qty and due date default from the line. */
export const createWorkOrderBody = z
  .object({
    ...workOrderShape,
    itemId: uuid.optional(),
    qty: positiveQty.optional(),
    soItemId: optUuid.optional(),
    /** Make work order from Item Stock: issue the quantity from this item lot at once */
    fromItemLotId: optUuid.optional(),
    /** Operations the manager selected (pre-loaded from routing, editable). If provided, job cards are created immediately. */
    operations: z.array(woOperationRow).min(1).optional(),
  })
  .refine(datesInOrder, datesMessage)
  .refine(d => !!d.itemId || !!d.soItemId, { message: 'Pick the item (or the Sales Order line)', path: ['itemId'] })
  .refine(d => !!d.qty || !!d.soItemId, { message: 'Enter the quantity', path: ['qty'] })
// Status is changed only through release / hold / cancel
export const updateWorkOrderBody = z.object(workOrderShape).partial().refine(datesInOrder, datesMessage)

export const cancelWorkOrderBody = z.object({ reason: optText(1000).optional() })

// ── Changing a released work order's route (this order only; the item's routing stays) ──
export const jobCardParams2 = z.object({ id: uuid, jobCardId: uuid })
/** Skip operations: why is required (it is shown on the board and the job card) */
export const skipOperationsBody = z.object({ jobCardIds: z.array(uuid).min(1).max(100), reason: reqText(500) })
/** Finish the work order after this operation: every later operation is skipped */
export const finishAfterBody = z.object({ jobCardId: uuid, reason: reqText(500) })
export const addOperationBody = z.object({
  operationId: uuid,
  /** After this operation; null = first */
  afterJobCardId: uuid.nullable(),
  workType: z.enum(['MACHINE', 'MANUAL', 'OUTSIDE']).optional(),
  vendorId: optUuid,
  notes: optText(1000).optional(),
})
export const holdOperationBody = z.object({ reason: optText(500).optional() })

export const listWorkOrdersQuery = listQueryWith({
  status: z.enum(woStatusEnum.enumValues).optional(),
  itemId: uuid.optional(),
  soId: uuid.optional(),
  soItemId: uuid.optional(),
})

export const stockToPlanQuery = z.object({ itemId: uuid, soId: optUuid.optional() })

// ── Job cards ────────────────────────────────────────────────────────────────
export const listJobCardsQuery = listQueryWith({
  status: z.enum(jcStatusEnum.enumValues).optional(),
  machineId: uuid.optional(),
  operatorId: uuid.optional(),
  woId: uuid.optional(),
})

export const assignJobCardBody = z.object({
  machineId: uuid,
  operatorId: uuid,
})

// Planning fields only — status and piece counts are owned by the shopfloor flow
export const updateJobCardBody = z.object({
  machineId: optUuid.optional(),
  operatorId: optUuid.optional(),
  plannedQty: positiveQty.optional(),
  setupTimeActualMin: optNum.optional(),
  materialLotId: optUuid.optional(),
  isExternal: bool.optional(),
  vendorId: optUuid.optional(),
  sendDate: optDate.optional(),
  expectedReturn: optDate.optional(),
})

// ── Scheduling ───────────────────────────────────────────────────────────────
export const schedulingQuery = emptyObject

/**
 * Quality report of a work order: setting approval of a setup (first 1–50 pieces), in-process of a setup (all pieces)
 * or the final inspection (all pieces, every drawing dimension). The setup is a job card, or a routing step before release.
 */
export const inspectionSheetQuery = z.object({
  jobCardId: optUuid,
  routingOperationId: optUuid,
  pieces: z.union([z.literal('all'), z.literal('final'), z.coerce.number().int().min(1).max(50)]),
}).refine((q) => q.pieces === 'final' || !!q.jobCardId || !!q.routingOperationId, { message: 'Pick the setup', path: ['jobCardId'] })

export type CreateWorkOrderBody = z.infer<typeof createWorkOrderBody>
export type UpdateWorkOrderBody = z.infer<typeof updateWorkOrderBody>
export type UpdateJobCardBody = z.infer<typeof updateJobCardBody>
export type ListWorkOrdersQuery = z.infer<typeof listWorkOrdersQuery>
export type ListJobCardsQuery = z.infer<typeof listJobCardsQuery>

// Production lots: pieces numbered 1…n (serial = lot no. + piece no.). Planners, and operators at the machine.
export const createLotBody = z.object({
  qty: z.coerce.number().int().min(1).max(5000),
  materialLotId: optUuid.optional(),
  notes: optText(1000).optional(),
  /** More pieces than the work order (planners only) */
  allowExcess: z.boolean().optional(),
})

// ── Job work (challans of outsourced steps, ITC-04) ──────────────────────────
export const jobWorkListQuery = listQueryWith({
  status: z.enum(['OPEN', 'CLOSED']).optional(),
  vendorId: uuid.optional(),
})
export const updateChallanBody = z.object({
  valuePerPiece: z.coerce.number().min(0, 'Value cannot be negative').max(1e9).optional(),
  taxPct: z.coerce.number().min(0).max(100).optional(),
  hsnCode: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable()).optional(),
  vehicleNo: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(50).nullable()).optional(),
  notes: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(2000).nullable()).optional(),
})
export const itc04Query = z.object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine(v => v.from <= v.to, { path: ['to'], message: 'The end date is before the start date' })
  .refine(v => v.to.getTime() - v.from.getTime() <= 366 * 86_400_000, { path: ['to'], message: 'Choose at most one year' })
export type JobWorkListQuery = z.infer<typeof jobWorkListQuery>
export type UpdateChallan = z.infer<typeof updateChallanBody>
export type Itc04Query = z.infer<typeof itc04Query>

/** A challan typed in by hand (opening balance: goods already at a vendor; or sent outside a work order) */
export const manualChallanBody = z.object({
  vendorId: uuid,
  itemId: uuid,
  challanNo: z.string().trim().min(1, 'Enter the challan no.').max(100),
  challanDate: z.coerce.date(),
  qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
  valuePerPiece: z.coerce.number().min(0).max(1e9).default(0),
  taxPct: z.coerce.number().min(0).max(100).default(18),
  process: optText(255),
  hsnCode: z.preprocess(v => (v === '' ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable()).optional(),
  expectedReturn: optDate,
  notes: optText(2000),
})
export const manualReceiptBody = z.object({
  okQty: z.coerce.number().min(0).max(1e9).default(0),
  rejectedQty: z.coerce.number().min(0).max(1e9).default(0),
  receivedAt: z.coerce.date().default(() => new Date()),
  vendorChallanNo: optText(100),
  notes: optText(2000),
}).refine(v => v.okQty + v.rejectedQty > 0, { message: 'Enter how many came back', path: ['okQty'] })
export type ManualChallan = z.infer<typeof manualChallanBody>
export type ManualReceipt = z.infer<typeof manualReceiptBody>
