// sales request validation schemas — wired in sales.routes.ts via validate({ params, query, body }).
// Totals / prices derived from costs are always recomputed on the server; clients can't send them.
import { z } from 'zod'
import { soStatusEnum, rfqStatusEnum, quotationStatusEnum, complaintSeverityEnum, complaintStatusEnum } from '@/db/schema/sales.schema'
import { uuid, optUuid, optText, amount, optDate, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
const isBlank = (v: unknown) => v === '' || v === undefined || v === null
/** Quantity > 0, sent to the DB as a numeric string. */
const qty = z.coerce.number().positive('Must be greater than 0').transform(String)
/** Percentage 0–100 (blank → undefined so the column default applies). */
const optPct = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).max(100).optional())
/** Cost / money input as a plain number (blank → undefined). */
const optMoney = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).optional())

export { idParams, emptyObject }
export const rfqItemParams = uuidParams('id', 'itemId')
export const rfqIdParams = uuidParams('rfqId')

// ── RFQ ──────────────────────────────────────────────────────────────────────
export const rfqListQuery = listQueryWith({
  status: z.enum(rfqStatusEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

const rfqItemFields = z.object({
  itemId: uuid,
  qty,
  drawingNo: optText(100),
  notes: optText(2000),
})

export const createRfqSchema = z.object({
  customerId: uuid,
  receivedDate: optDate,
  requiredBy: optDate,
  notes: optText(5000),
  rfqItems: z.array(rfqItemFields).max(200).optional(),
})

export const updateRfqSchema = z.object({
  customerId: uuid,
  receivedDate: optDate,
  requiredBy: optDate,
  status: z.enum(rfqStatusEnum.enumValues),
  notes: optText(5000),
}).partial()

/** The web client posts an array; a single object is accepted too. */
export const addRfqItemsSchema = z.union([
  z.array(rfqItemFields).min(1).max(200),
  rfqItemFields.transform(i => [i]),
])

// ── QUOTATIONS ───────────────────────────────────────────────────────────────
export const quotationListQuery = listQueryWith({
  status: z.enum(quotationStatusEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

export const createQuotationSchema = z.object({
  customerId: uuid,
  rfqId: optUuid,
  validUntil: optDate,
  discountPct: optPct,
  taxPct: optPct,
  notes: optText(5000),
})

// Status moves only through send / accept / reject; totalAmount is server-computed.
export const updateQuotationSchema = createQuotationSchema.omit({ customerId: true, rfqId: true }).partial()

/** Cost inputs for one quotation line — also the body of POST /quotations/calculate. */
const quotationCostFields = {
  qty: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().positive('Must be greater than 0')),
  materialCost: optMoney,
  machineCost: optMoney,
  toolingCost: optMoney,
  overheadPct: optPct,
  marginPct: optPct,
  /** Optional override of the computed unit price */
  unitPrice: optMoney,
}

export const calculateQuotationItemSchema = z.object(quotationCostFields)
export const createQuotationItemSchema = z.object({ itemId: uuid, ...quotationCostFields })
export const updateQuotationItemSchema = createQuotationItemSchema.partial()
export const quotationItemParams = uuidParams('id', 'itemId')

// ── SALES ORDERS ─────────────────────────────────────────────────────────────
export const salesOrderListQuery = listQueryWith({
  status: z.enum(soStatusEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

const soItemFields = z.object({
  itemId: uuid,
  qty,
  unitPrice: amount,
  drawingRev: optText(20),
  deliveryDate: optDate,
})

export const createSalesOrderSchema = z.object({
  customerId: uuid,
  quotationId: optUuid,
  customerPoNo: optText(100),
  soDate: optDate,
  deliveryDate: optDate,
  notes: optText(5000),
  items: z.array(soItemFields).max(200).optional(),
})

// Status moves only through cancel / close (and production / dispatch flows).
export const updateSalesOrderSchema = createSalesOrderSchema.omit({ customerId: true, items: true }).partial()

export const addSoItemSchema = soItemFields
export const soItemParams = uuidParams('id', 'itemId')

// ── COMPLAINTS ───────────────────────────────────────────────────────────────
export const complaintListQuery = listQueryWith({
  status: z.enum(complaintStatusEnum.enumValues).optional(),
  severity: z.enum(complaintSeverityEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

export const createComplaintSchema = z.object({
  customerId: uuid,
  soId: optUuid,
  dispatchNoteId: optUuid,
  complaintDate: optDate,
  description: z.string().trim().min(1, 'Required').max(5000),
  severity: z.enum(complaintSeverityEnum.enumValues).optional(),
})

// closedAt is set by /close; status CLOSED only through /close as well.
export const updateComplaintSchema = z.object({
  description: z.string().trim().min(1, 'Required').max(5000),
  severity: z.enum(complaintSeverityEnum.enumValues),
  status: z.enum(['OPEN', 'IN_PROGRESS'] as const),
  rootCause: optText(5000),
  correctiveAction: optText(5000),
  soId: optUuid,
  dispatchNoteId: optUuid,
}).partial()

export type CreateRfq = z.infer<typeof createRfqSchema>
export type UpdateRfq = z.infer<typeof updateRfqSchema>
export type RfqItemInput = z.infer<typeof rfqItemFields>
export type CreateQuotation = z.infer<typeof createQuotationSchema>
export type UpdateQuotation = z.infer<typeof updateQuotationSchema>
export type QuotationCostInput = z.infer<typeof calculateQuotationItemSchema>
export type CreateQuotationItem = z.infer<typeof createQuotationItemSchema>
export type UpdateQuotationItem = z.infer<typeof updateQuotationItemSchema>
export type CreateSalesOrder = z.infer<typeof createSalesOrderSchema>
export type UpdateSalesOrder = z.infer<typeof updateSalesOrderSchema>
export type SoItemInput = z.infer<typeof soItemFields>
export type CreateComplaint = z.infer<typeof createComplaintSchema>
export type UpdateComplaint = z.infer<typeof updateComplaintSchema>
export type ListParams = { page?: number; pageSize?: number; search?: string; status?: string; customerId?: string; severity?: string }
