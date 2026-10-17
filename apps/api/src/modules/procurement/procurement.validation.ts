// procurement request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { poTypeEnum, poStatusEnum } from '@/db/schema/procurement.schema'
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
    description: optText(2000),
    qty: posQty,
    unitPrice,
    taxPct,
    notes: optText(2000),
  })
  .refine(v => !!v.materialId || !!v.description, { path: ['description'], message: 'Select a material or enter a description' })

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
const receiveLine = z
  .object({
    poItemId: uuid,
    qtyReceived: qtyNum,
    qtyAccepted: optQtyNum,
    qtyRejected: optQtyNum,
    rejectionReason: optText(2000),
    supplierLotNo: optText(100),
    expiryDate: optDate,
    storageLocation: optText(255),
  })
  // Server derives the split: accepted defaults to received − rejected
  .transform(l => {
    const qtyRejected = l.qtyRejected ?? 0
    const qtyAccepted = l.qtyAccepted ?? Math.max(l.qtyReceived - qtyRejected, 0)
    return { ...l, qtyAccepted, qtyRejected }
  })
  .refine(l => l.qtyAccepted + l.qtyRejected <= l.qtyReceived + 1e-9, {
    path: ['qtyAccepted'], message: 'Accepted + rejected cannot exceed received',
  })
  // Every received unit is either accepted (to stock) or rejected — else the PO counts it as received while
  // it is neither in stock nor on the rejection record
  .refine(l => l.qtyAccepted + l.qtyRejected >= l.qtyReceived - 1e-9, {
    path: ['qtyAccepted'], message: 'Accepted + rejected must add up to the quantity received',
  })

export const receivePoSchema = z.object({
  vehicleNo: optText(50),
  challanNo: optText(100),
  notes: optText(5000),
  items: z.array(receiveLine).min(1, 'At least one line is required').max(500)
    .refine(items => items.some(i => i.qtyReceived > 0), 'Enter a received quantity for at least one line')
    .refine(items => new Set(items.map(i => i.poItemId)).size === items.length, 'Duplicate PO line in receipt'),
})

export const grnListQuery = listQueryWith({
  vendorId: uuid.optional(),
  poId: uuid.optional(),
})

export type PoListQuery = z.infer<typeof poListQuery>
export type PoItemInput = z.infer<typeof poItemSchema>
export type CreatePoInput = z.infer<typeof createPoSchema>
export type UpdatePoInput = z.infer<typeof updatePoSchema>
export type ReceivePoInput = z.infer<typeof receivePoSchema>
export type GrnListQuery = z.infer<typeof grnListQuery>
