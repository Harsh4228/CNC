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
}

type Split = { qtyReceived: number; qtyAccepted?: number; qtyRejected?: number }
/** Server derives the split: accepted defaults to received − rejected. */
const withSplit = <T extends Split>(l: T) => {
  const qtyRejected = l.qtyRejected ?? 0
  const qtyAccepted = l.qtyAccepted ?? Math.max(l.qtyReceived - qtyRejected, 0)
  return { ...l, qtyAccepted, qtyRejected }
}
const splitChecks = <T extends { qtyReceived: number; qtyAccepted: number; qtyRejected: number }>(l: T, ctx: z.RefinementCtx) => {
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
  challanNo: optText(100),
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
  notes: optText(5000),
  items: z.array(directLine).min(1, 'At least one line is required').max(500)
    .refine(items => items.every(i => i.qtyReceived > 0), 'Every line needs a received quantity')
    .refine(items => new Set(items.map(i => i.materialId ?? i.itemId)).size === items.length, 'Each material or item can appear once — combine the quantities'),
})

export const grnListQuery = listQueryWith({
  vendorId: uuid.optional(),
  poId: uuid.optional(),
  source: z.enum(grnSourceEnum.enumValues).optional(),
})

export type PoListQuery = z.infer<typeof poListQuery>
export type PoItemInput = z.infer<typeof poItemSchema>
export type CreatePoInput = z.infer<typeof createPoSchema>
export type UpdatePoInput = z.infer<typeof updatePoSchema>
export type ReceivePoInput = z.infer<typeof receivePoSchema>
export type ReceiveDirectInput = z.infer<typeof receiveDirectSchema>
export type GrnListQuery = z.infer<typeof grnListQuery>
