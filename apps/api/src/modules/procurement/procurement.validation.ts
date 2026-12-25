// procurement request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { poTypeEnum, poStatusEnum, grnSourceEnum } from '@/db/schema/procurement.schema'
import { uuid, optUuid, optText, optDate, idParams, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null

/** Quantity > 0, stored as a numeric string. */
const posQty = z.coerce.number().positive('Must be greater than 0').transform(String)
/** Quantity ≥ 0 (blank → 0), returned as a number for arithmetic. */
const qtyNum = z.preprocess(v => (isBlank(v) ? 0 : v), z.coerce.number().min(0))
const optQtyNum = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).optional())
const unitPrice = z.coerce.number().min(0, 'Price cannot be negative').transform(String)
/** Tax % 0–100, blank → default 18. */
const taxPct = z.preprocess(v => (isBlank(v) ? 18 : v), z.coerce.number().min(0).max(100).transform(String))

// ── Params ───────────────────────────────────────────────────────────────────
export { idParams }
export const poItemParams = uuidParams('id', 'itemId')

// ── Purchase orders ──────────────────────────────────────────────────────────
export const poListQuery = listQueryWith({
  vendorId: uuid.optional(),
  status: z.enum(poStatusEnum.enumValues).optional(),
  poType: z.enum(poTypeEnum.enumValues).optional(),
})

export const poItemSchema = z
  .object({
    materialId: optUuid,
    itemId: optUuid,
    description: optText(2000),
    qty: posQty,
    unitPrice,
    taxPct,
    notes: optText(2000),
  })
  .refine(v => !!v.materialId || !!v.itemId || !!v.description, { path: ['description'], message: 'Select a material or an item, or enter a description' })
  .refine(v => !(v.materialId && v.itemId), { path: ['itemId'], message: 'A line is either a material or an item' })

export const createPoSchema = z.object({
  vendorId: uuid,
  poType: z.enum(poTypeEnum.enumValues),
  expectedDelivery: optDate,
  notes: optText(5000),
  items: z.array(poItemSchema).max(500).optional(),
})

// Status changes go through /send, /cancel, /close, /receive — never through PUT.
export const updatePoSchema = z.object({
  expectedDelivery: optDate,
  notes: optText(5000),
}).partial()

export const emptyBody = emptyObject

// ── Goods receipt ────────────────────────────────────────────────────────────
/** Fields every receipt line carries, against a PO line or direct on a challan. */
const lineFields = {
  qtyReceived: qtyNum,
  qtyAccepted: optQtyNum,
  qtyRejected: optQtyNum,
  rejectionReason: optText(2000),
  supplierLotNo: optText(100),
  expiryDate: optDate,
  storageLocation: optText(255),
  // Bar stock: how many accepted bars and how long each is (the lot is then kept as bars, cut in Stores → Cut bars)
  bars: z.preprocess(v => (v === '' || v === undefined || v === null ? undefined : Number(v)), z.number().int('Whole bars only').min(1).max(100000).optional()),
  barLengthMm: z.preprocess(v => (v === '' || v === undefined || v === null ? undefined : Number(v)), z.number().positive().max(100000).optional()),
}

type Split = { qtyReceived: number; qtyAccepted?: number; qtyRejected?: number }
/** Server derives the split: accepted defaults to received − rejected. */
const withSplit = <T extends Split>(l: T) => {
  const qtyRejected = l.qtyRejected ?? 0
  const qtyAccepted = l.qtyAccepted ?? Math.max(l.qtyReceived - qtyRejected, 0)
  return { ...l, qtyAccepted, qtyRejected }
}
const splitChecks = <T extends { qtyReceived: number; qtyAccepted: number; qtyRejected: number; bars?: number; barLengthMm?: number }>(l: T, ctx: z.RefinementCtx) => {
  if ((l.bars === undefined) !== (l.barLengthMm === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['barLengthMm'], message: 'Give both the number of bars and the length of each bar' })
  }
  if (l.qtyAccepted + l.qtyRejected > l.qtyReceived + 1e-9) {
    ctx.addIssue({ code: 'custom', path: ['qtyAccepted'], message: 'Accepted + rejected cannot exceed received' })
  }
  // Every received unit is either accepted (to stock) or rejected — else it is neither in stock nor on the rejection record
  if (l.qtyAccepted + l.qtyRejected < l.qtyReceived - 1e-9) {
    ctx.addIssue({ code: 'custom', path: ['qtyAccepted'], message: 'Accepted + rejected must add up to the quantity received' })
  }
}

const receiveLine = z.object({ poItemId: uuid, ...lineFields }).transform(withSplit).superRefine(splitChecks)

export const receivePoSchema = z.object({
  vehicleNo: optText(50),
  // Printed on the receipt note: transport name, transporter, loading name, arrival time ("03:00")
  transportName: optText(100),
  transporter: optText(100),
  loadingName: optText(100),
  arrivalTime: optText(10),
  // Required: it names the lots (L<vendor prefix><challan>-001-<qty>)
  challanNo: z.string().trim().min(1, 'Challan number is required').max(100),
  challanDate: optDate,
  /** Accept more than is pending above the tolerance (purchase approvers only) */
  acceptExcess: z.boolean().optional(),
  /** More than pending came: ACCEPT = keep the PO, record the extra; AMEND = raise the PO line to what came (Rev n) */
  excess: z.enum(['ACCEPT', 'AMEND']).optional(),
  /** Less came and the rest will not come: close these lines short after this receipt (purchase approvers only) */
  closeRest: z.object({
    poItemIds: z.array(uuid).min(1).max(500),
    reason: z.string().trim().min(3, 'Say why the rest will not come').max(500),
  }).optional(),
  notes: optText(5000),
  items: z.array(receiveLine).min(1, 'At least one line is required').max(500)
    .refine(items => items.some(i => i.qtyReceived > 0), 'Enter a received quantity for at least one line')
    .refine(items => new Set(items.map(i => i.poItemId)).size === items.length, 'Duplicate PO line in receipt'),
})

// A receipt on the vendor's challan with no PO: each line names its material, or a bought item (into Item Stock)
const directLine = z.object({ materialId: optUuid.optional(), itemId: optUuid.optional(), ...lineFields })
  .refine(l => !!l.materialId !== !!l.itemId, { path: ['materialId'], message: 'Select a material or an item' })
  .transform(withSplit).superRefine(splitChecks)

export const receiveDirectSchema = z.object({
  vendorId: uuid,
  challanNo: z.string().trim().min(1, 'Challan number is required').max(100),
  challanDate: optDate.refine(d => !!d, 'Challan date is required'),
  vehicleNo: optText(50),
  // Printed on the receipt note: transport name, transporter, loading name, arrival time ("03:00")
  transportName: optText(100),
  transporter: optText(100),
  loadingName: optText(100),
  arrivalTime: optText(10),
  notes: optText(5000),
  items: z.array(directLine).min(1, 'At least one line is required').max(500)
    .refine(items => items.every(i => i.qtyReceived > 0), 'Every line needs a received quantity')
    .refine(items => new Set(items.map(i => i.materialId ?? i.itemId)).size === items.length, 'Each material or item can appear once — combine the quantities'),
})

const blankOr = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), t.optional())
export const grnListQuery = listQueryWith({
  vendorId: blankOr(uuid),
  poId: blankOr(uuid),
  source: blankOr(z.enum(grnSourceEnum.enumValues)),
  /** Received on or after / on or before (dates, whole days) */
  from: blankOr(z.coerce.date()),
  to: blankOr(z.coerce.date()),
  /** A line's item belongs to this customer */
  customerId: blankOr(uuid),
  /** A line's customer part code, item / material code or name, drawing no. or lot no. contains this */
  part: blankOr(z.string().trim().max(100)),
})

export type PoListQuery = z.infer<typeof poListQuery>
export type PoItemInput = z.infer<typeof poItemSchema>
export type CreatePoInput = z.infer<typeof createPoSchema>
export type UpdatePoInput = z.infer<typeof updatePoSchema>
export type ReceivePoInput = z.infer<typeof receivePoSchema>
export type ReceiveDirectInput = z.infer<typeof receiveDirectSchema>
export type GrnListQuery = z.infer<typeof grnListQuery>

// ── Debit notes (to vendors) ─────────────────────────────────────────────────
export const debitNoteListQuery = listQueryWith({
  status: z.enum(['DRAFT', 'ISSUED', 'CANCELLED']).optional(),
  vendorId: uuid.optional(),
})
export const debitNoteGrnQuery = z.object({ grId: uuid })
/** Case 1: debit note for rejected goods kept as our scrap */
export const noteFromRejectQuery = z.object({ kind: z.enum(['MATERIAL', 'ITEM']), lineId: uuid, qty: z.coerce.number().positive().max(1e9) }).strict()
export const noteFromReturnQuery = z.object({ returnId: uuid }).strict()
export const debitNoteVendorBillsQuery = z.object({ vendorId: uuid }).strict()
export const createDebitNoteSchema = z.object({
  vendorId: uuid,
  grId: optUuid.optional(),
  vendorBillNo: optText(100),
  /** The vendor bill (Finance → Payables) this note lowers once issued */
  vendorBillId: optUuid.optional(),
  /** Made from our return challan to this vendor: the note can never debit more pieces than went back */
  materialReturnId: optUuid.optional(),
  noteDate: optDate,
  reason: z.enum(['GOODS_RETURNED', 'QUALITY_REJECTION', 'RATE_DIFFERENCE', 'SHORT_SUPPLY', 'OTHER']),
  notes: optText(2000),
  lines: z.array(z.object({
    grItemId: optUuid.optional(),
    materialId: optUuid.optional(),
    itemId: optUuid.optional(),
    description: z.string().trim().min(1, 'Describe the line').max(500),
    hsnCode: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable()).optional(),
    unit: optText(20),
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    unitPrice: z.coerce.number().positive('Rate must be more than 0').max(1e9),
    taxPct: z.coerce.number().min(0).max(100).default(18),
  })).min(1, 'Add at least one line').max(200),
})
export const cancelDebitNoteSchema = z.object({ reason: optText(1000) })

export type DebitNoteListQuery = z.infer<typeof debitNoteListQuery>
export type CreateDebitNote = z.infer<typeof createDebitNoteSchema>

// ── Form previews: the number a save will get, and a receipt's lot numbers ──
export const nextNumberQuery = z.object({ doc: z.enum(['PURCHASE_ORDER', 'GRN', 'PURCHASE_RFQ', 'DEBIT_NOTE']) }).strict()
export const lotPreviewQuery = z.object({
  vendorId: uuid,
  challanNo: z.string().trim().min(1).max(100),
  /** Accepted quantity of each line that makes a lot, comma separated: "100,40" */
  qtys: z.string().trim().max(5000).transform(s => s.split(',').map(Number).filter(n => Number.isFinite(n) && n > 0).slice(0, 500)),
}).strict()

// ── Purchase RFQs ────────────────────────────────────────────────────────────
export const purchaseRfqListQuery = listQueryWith({ status: z.enum(['OPEN', 'AWARDED', 'CANCELLED']).optional() })
export const createPurchaseRfqSchema = z.object({
  title: z.string().trim().min(1, 'Give the RFQ a title').max(255),
  replyBy: optDate,
  notes: optText(2000),
  lines: z.array(z.object({
    materialId: optUuid.optional(),
    itemId: optUuid.optional(),
    description: optText(2000),
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    unit: optText(20),
    neededBy: optDate,
  }).refine(v => !!v.materialId || !!v.itemId || !!v.description, { path: ['description'], message: 'Pick a material or an item, or describe the line' })
    .refine(v => !(v.materialId && v.itemId), { path: ['itemId'], message: 'A line is either a material or an item' }))
    .min(1, 'Add at least one line').max(200),
  vendorIds: z.array(uuid).min(1, 'Pick at least one vendor').max(50).refine(v => new Set(v).size === v.length, 'A vendor appears twice'),
})
export const addRfqVendorSchema = z.object({ vendorId: uuid })
export const saveRfqQuotesSchema = z.object({
  vendorId: uuid,
  quoteRef: optText(100),
  lines: z.array(z.object({
    rfqLineId: uuid,
    unitPrice: z.coerce.number().positive('Rate must be more than 0').max(1e9),
    taxPct: z.coerce.number().min(0).max(100).default(18),
    leadDays: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(0).max(365).nullable()).optional(),
    notes: optText(255),
  })).max(200).refine(l => new Set(l.map(x => x.rfqLineId)).size === l.length, 'A line appears twice'),
})
export const awardRfqSchema = z.object({
  poType: z.enum(poTypeEnum.enumValues).default('MATERIAL'),
  awards: z.array(z.object({ rfqLineId: uuid, vendorId: uuid })).min(1, 'Choose a vendor for at least one line').max(200)
    .refine(a => new Set(a.map(x => x.rfqLineId)).size === a.length, 'A line is given twice'),
})
export type PurchaseRfqListQuery = z.infer<typeof purchaseRfqListQuery>
export type CreatePurchaseRfq = z.infer<typeof createPurchaseRfqSchema>
export type SaveRfqQuotes = z.infer<typeof saveRfqQuotesSchema>
export type AwardRfq = z.infer<typeof awardRfqSchema>
