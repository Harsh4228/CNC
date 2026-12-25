// Item inward (vendor or customer challan), item stock and issue to a batch.
import { z } from 'zod'
import { itemReceiptSourceEnum, itemTxnTypeEnum } from '@/db/schema/itemStock.schema'
import { uuid, optUuid, optText, optDate, listQueryWith } from '@/utils/validation'
import { reqText } from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const qtyNum = z.preprocess(v => (isBlank(v) ? 0 : v), z.coerce.number().min(0))
const optQtyNum = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).optional())
const posQty = z.coerce.number().positive('Must be greater than 0')

const receiptLine = z
  .object({
    itemId: uuid,
    qtyReceived: qtyNum,
    qtyAccepted: optQtyNum,
    qtyRejected: optQtyNum,
    rejectionReason: optText(2000),
    /** What the sender's challan says, when it differs from what arrived (short / excess) */
    qtyOnChallan: z.preprocess(v => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().min(0).max(10_000_000).optional()),
    storageLocation: optText(255),
    supplierLotNo: optText(100),
  })
  // Accepted defaults to received − rejected
  .transform(l => {
    const qtyRejected = l.qtyRejected ?? 0
    const qtyAccepted = l.qtyAccepted ?? Math.max(l.qtyReceived - qtyRejected, 0)
    return { ...l, qtyAccepted, qtyRejected }
  })
  .superRefine((l, ctx) => {
    if (l.qtyAccepted + l.qtyRejected > l.qtyReceived + 1e-9) {
      ctx.addIssue({ code: 'custom', path: ['qtyAccepted'], message: 'Accepted + rejected cannot exceed received' })
    }
    if (l.qtyAccepted + l.qtyRejected < l.qtyReceived - 1e-9) {
      ctx.addIssue({ code: 'custom', path: ['qtyAccepted'], message: 'Accepted + rejected must add up to the quantity received' })
    }
    if (l.qtyRejected > 0 && !(l.rejectionReason ?? '').trim()) {
      ctx.addIssue({ code: 'custom', path: ['rejectionReason'], message: 'Say why it was rejected' })
    }
  })

/** Items arriving on a challan: from a vendor (the shop's stock) or from a customer (job work, the customer's stock). */
export const receiveItemsSchema = z.object({
  source: z.enum(itemReceiptSourceEnum.enumValues),
  vendorId: z.preprocess(v => (isBlank(v) ? undefined : v), uuid.optional()),
  customerId: z.preprocess(v => (isBlank(v) ? undefined : v), uuid.optional()),
  challanNo: z.string().trim().min(1, 'Challan number is required').max(100),
  challanDate: optDate.refine(d => !!d, 'Challan date is required'),
  vehicleNo: optText(50),
  /** Customer's pieces sent to make up for ones we returned (our return challan): links the two, the lot stays its own */
  replacementForReturnId: optUuid.optional(),
  notes: optText(5000),
  items: z.array(receiptLine).min(1, 'At least one line is required').max(500)
    .refine(items => items.every(i => i.qtyReceived > 0), 'Every line needs a received quantity')
    .refine(items => new Set(items.map(i => i.itemId)).size === items.length, 'Each item can appear once — combine the quantities'),
}).superRefine((v, ctx) => {
  if (v.source === 'VENDOR' && !v.vendorId) ctx.addIssue({ code: 'custom', path: ['vendorId'], message: 'Select the vendor' })
  if (v.source === 'CUSTOMER' && !v.customerId) ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'Select the customer' })
})

export const issueItemSchema = z.object({
  lotId: uuid,
  woId: uuid,
  qty: posQty,
})

/** Back to the shelf: only from a batch that has not started */
export const returnItemSchema = z.object({ lotId: uuid, woId: uuid, qty: posQty, reason: reqText(500) })
/** Hold a lot (nothing is issued from it) — always with a reason; release takes none */
export const holdItemLotSchema = z.object({ reason: reqText(500) })
/** A counted correction of one lot; never without a reason */
export const adjustItemLotSchema = z.object({
  delta: z.coerce.number().refine(v => v !== 0, 'Must not be zero'),
  reason: reqText(500),
})

export const itemLotListQuery = listQueryWith({
  itemId: uuid.optional(),
  customerId: uuid.optional(),
  owner: z.enum(['OWN', 'CUSTOMER']).optional(),
  woId: uuid.optional(),
  /** open = lots with stock (default on screens), closed = used up / returned, all */
  stock: z.enum(['open', 'closed', 'all']).optional(),
})

export const itemReceiptListQuery = listQueryWith({
  source: z.enum(itemReceiptSourceEnum.enumValues).optional(),
  customerId: uuid.optional(),
  vendorId: uuid.optional(),
})

export const itemLedgerQuery = listQueryWith({
  itemId: uuid.optional(),
  customerId: uuid.optional(),
  owner: z.enum(['OWN', 'CUSTOMER']).optional(),
  txnType: z.enum(itemTxnTypeEnum.enumValues).optional(),
})

export type ReceiveItemsInput = z.infer<typeof receiveItemsSchema>
export type IssueItemInput = z.infer<typeof issueItemSchema>
export type ReturnItemInput = z.infer<typeof returnItemSchema>
export type AdjustItemLotInput = z.infer<typeof adjustItemLotSchema>
export type ItemLotListQuery = z.infer<typeof itemLotListQuery>
export type ItemLedgerQuery = z.infer<typeof itemLedgerQuery>
export type ItemReceiptListQuery = z.infer<typeof itemReceiptListQuery>
