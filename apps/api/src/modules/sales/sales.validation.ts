// sales request validation schemas — wired in sales.routes.ts via validate({ params, query, body }).
// Totals / prices derived from costs are always recomputed on the server; clients can't send them.
import { z } from 'zod'
import { soStatusEnum, rfqStatusEnum, quotationStatusEnum, complaintSeverityEnum, complaintStatusEnum } from '@/db/schema/sales.schema'
import { uuid, optUuid, optText, amount, optDate, bool, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
const isBlank = (v: unknown) => v === '' || v === undefined || v === null
/** Quantity > 0, sent to the DB as a numeric string. */
const qty = z.coerce.number().positive('Must be greater than 0').transform(String)
/** Percentage 0–100 (blank → undefined so the column default applies). */
const optPct = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).max(100).optional())
/** Cost / money input as a plain number (blank → undefined). */
const optMoney = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).optional())
/** Pieces per setup (blank → undefined: the line qty is used). */
const optLotSize = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(1).optional())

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
  // Pieces per setup when quoted (default = qty)
  lotSize: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(1).nullable()).optional(),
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
  // Printed on the customer's quotation; new quotes start from Quote settings
  paymentTerms: optText(1000),
  deliveryTerms: optText(1000),
  freightTerms: optText(1000),
  otherTerms: optText(5000),
})

// Status moves only through send / accept / reject; totalAmount is server-computed.
export const updateQuotationSchema = createQuotationSchema.omit({ customerId: true, rfqId: true }).partial()

/** Cost inputs for one quotation line — also the body of POST /quotations/calculate. */
const quotationCostFields = {
  qty: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().positive('Must be greater than 0')),
  materialCost: optMoney,
  machineCost: optMoney,
  toolingCost: optMoney,
  outsourcingCost: optMoney,
  /** Job-work items: handling charge per piece, in place of material */
  handlingCost: optMoney,
  /** Packing, freight, inspection certificates… per piece */
  otherCost: optMoney,
  /** Expected rejection %; the price is grossed up so the good pieces carry the scrap */
  scrapPct: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).max(50).optional()),
  /** One-time cost (fixtures, programming, first article) spread over the line qty */
  nreCost: optMoney,
  /** Packing & forwarding, % of the ex-works price (default from Quote settings) */
  packingPct: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).max(50).optional()),
  /** Freight ₹ per piece, passed on at cost */
  freightCost: optMoney,
  overheadPct: optPct,
  /** Overhead ₹ per piece (from Shop costs); null = use overheadPct */
  overheadCost: z.preprocess(v => (v === '' ? null : v), z.coerce.number().min(0).nullable().optional()),
  marginPct: optPct,
  /** Optional override of the computed unit price */
  unitPrice: optMoney,
}

export const calculateQuotationItemSchema = z.object(quotationCostFields)
/**
 * New line. By default costs come from the item's routing (quoteCosting.ts) and any cost sent here overrides
 * the calculated one; autoCost: false keeps only what is sent (manual line).
 */
export const createQuotationItemSchema = z.object({ itemId: uuid, lotSize: optLotSize, autoCost: bool.optional(), ...quotationCostFields })
/** recost: true re-reads material / machining / tooling / outsourcing from the item's current routing. */
export const updateQuotationItemSchema = createQuotationItemSchema.omit({ autoCost: true }).partial()
  .extend({ recost: bool.optional() })
export const quotationItemParams = uuidParams('id', 'itemId')

export const LOST_REASONS = ['PRICE', 'DELIVERY', 'TECHNICAL', 'NO_RESPONSE', 'OTHER'] as const
export const rejectQuotationSchema = z.object({
  reason: z.enum(LOST_REASONS, { errorMap: () => ({ message: 'Pick why the quote was lost' }) }),
  note: optText(2000),
  competitorPrice: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().min(0).nullable()).optional(),
}).refine(d => d.reason !== 'OTHER' || !!d.note, { message: 'Add a note for "Other"', path: ['note'] })

// ── COSTING SETTINGS (shop defaults used by quotes) ──────────────────────────
const settingNum = (min: number, max: number) =>
  z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(min).max(max).optional())
export const updateCostingSettingsSchema = z.object({
  defaultUtilizationPercent: settingNum(1, 100),
  quoteValidityDays: settingNum(1, 365),
  defaultScrapPercent: settingNum(0, 50),
  defaultOverheadPercent: settingNum(0, 100),
  defaultMarginPercent: settingNum(0, 100),
  scrapHistoryMinPieces: settingNum(1, 1_000_000),
  labourRatePerHour: settingNum(0, 100_000),
  packingPercent: settingNum(0, 50),
  freightPerKg: settingNum(0, 100_000),
})

/** Default terms printed on new quotations */
export const quoteTermsSchema = z.object({
  paymentTerms: z.string().max(1000).optional(),
  deliveryTerms: z.string().max(1000).optional(),
  freightTerms: z.string().max(1000).optional(),
  otherTerms: z.string().max(5000).optional(),
})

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
export type RejectQuotation = z.infer<typeof rejectQuotationSchema>
export type UpdateCostingSettings = z.infer<typeof updateCostingSettingsSchema>
export type CreateSalesOrder = z.infer<typeof createSalesOrderSchema>
export type UpdateSalesOrder = z.infer<typeof updateSalesOrderSchema>
export type SoItemInput = z.infer<typeof soItemFields>
export type CreateComplaint = z.infer<typeof createComplaintSchema>
export type UpdateComplaint = z.infer<typeof updateComplaintSchema>
export type ListParams = { page?: number; pageSize?: number; search?: string; status?: string; customerId?: string; severity?: string }

/** GET /master/items/:id/cost — piece cost for a qty / lot size */
export const pieceCostQuery = z.object({
  qty: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().positive()),
  lotSize: optLotSize,
  /** A drawing revision: cost of the routing kept for it (blank = the current one) */
  revisionId: z.preprocess(v => (isBlank(v) ? undefined : v), z.string().uuid().optional()),
})

/** GET /quotations/estimate — cost build-up of one item for a qty / lot size. */
export const estimateQuerySchema = z.object({
  itemId: uuid,
  qty: z.preprocess(v => (isBlank(v) ? 1 : v), z.coerce.number().positive()),
  lotSize: optLotSize,
})

// ── Delivery schedules ───────────────────────────────────────────────────────
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-15').refine(v => !Number.isNaN(Date.parse(v)), 'Not a real date')
export const saveScheduleSchema = z.object({
  lines: z.array(z.object({
    dueDate: isoDay,
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    notes: z.preprocess(v => (v === '' ? null : v), z.string().trim().max(255).nullable()).optional(),
  })).max(366),
})
export const scheduleReportQuery = z.object({
  to: isoDay.optional(),
  state: z.enum(['SHORT', 'OVERDUE', 'DUE']).optional(),
})
export type SaveSchedule = z.infer<typeof saveScheduleSchema>
export type ScheduleReportQuery = z.infer<typeof scheduleReportQuery>

// ── Quote items (rough quotations for leads) ────────────────────────────────
const optMin = z.preprocess(v => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(0).max(100_000).nullable())
const optRs = z.preprocess(v => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(0).max(100_000_000).nullable())
export const quickQuoteSchema = z.object({
  leadName: z.string().trim().min(1, 'Who is it for?').max(255),
  customerId: optUuid,
  contactName: optText(255), contactPhone: optText(50), contactEmail: optText(255), leadAddress: optText(2000),
  itemName: z.string().trim().min(1, 'Name the part').max(255),
  partNo: optText(100), drawingNo: optText(100), material: optText(255),
  qty: z.coerce.number().int().min(1).max(10_000_000),
  materialCostPerPiece: optRs, otherCostPerPiece: optRs, otherCostNote: optText(255),
  perPieceCharges: z.array(z.object({ name: z.string().trim().max(255), amount: z.coerce.number().min(0).max(100_000_000) })).max(50).optional(),
  oneTimeCharges: z.array(z.object({ name: z.string().trim().max(255), amount: z.coerce.number().min(0).max(1_000_000_000) })).max(50).optional(),
  marginPct: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(0).max(1000).optional()),
  validityDays: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(1).max(365).optional()),
  gstPct: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(0).max(100).optional()),
  notes: optText(5000),
  status: z.enum(['DRAFT', 'SENT', 'WON', 'LOST']).optional(),
  steps: z.array(z.object({
    name: z.string().trim().max(255), machineId: optUuid, setupMin: optMin, cycleMin: optMin, loadMin: optMin, unloadMin: optMin,
    otherCost: optRs, otherCostNote: optText(255), machinePrice: optRs,
  })).max(50),
})
export const quickQuoteListQuery = z.object({ search: optText(100), page: z.coerce.number().int().min(1).max(10000).optional(), pageSize: z.coerce.number().int().min(1).max(100).optional() })
export const convertQuickQuoteSchema = z.object({ itemType: z.enum(['JOB_WORK', 'IN_HOUSE']), customerId: optUuid, newCustomer: z.boolean().optional() })
