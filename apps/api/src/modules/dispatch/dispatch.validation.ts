// dispatch request validation schemas — wired in dispatch.routes.ts via validate({ params, query, body }).
// Customer, item and money totals are derived on the server (from the SO / dispatch note), never taken from the client.
import { z } from 'zod'
import { fgStatusEnum, dnStatusEnum, invoiceStatusEnum, paymentModeEnum } from '@/db/schema/dispatch.schema'
import { uuid, optUuid, optText, optDate, idParams, listQueryWith, emptyObject } from '@/utils/validation'

// ── Local primitives ─────────────────────────────────────────────────────────
const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const qty = z.coerce.number().positive('Must be greater than 0').transform(String)
const optPct = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).max(100).optional())
const optMoney = z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().min(0).optional())
const positiveMoney = z.coerce.number().positive('Must be greater than 0')

export { idParams, emptyObject }

// ── FINISHED GOODS ───────────────────────────────────────────────────────────
export const finishedGoodsListQuery = z.object({
  /** Defaults to AVAILABLE; 'ALL' lists every status. */
  status: z.enum([...fgStatusEnum.enumValues, 'ALL']).optional(),
  itemId: uuid.optional(),
})

export const createFinishedGoodsSchema = z.object({
  woId: uuid,
  jobCardId: optUuid,
  itemId: uuid,
  lotNo: optText(100),
  qty,
  inspectionId: optUuid,
  storageLocation: optText(255),
})

export const holdFinishedGoodSchema = z.object({ reason: optText(1000) })

// ── DISPATCH NOTES ───────────────────────────────────────────────────────────
export const dispatchNoteListQuery = listQueryWith({
  status: z.enum(dnStatusEnum.enumValues).optional(),
  soId: uuid.optional(),
  customerId: uuid.optional(),
})

const dispatchItemFields = z.object({
  soItemId: uuid,
  finishedGoodsId: uuid,
  qty,
})

const dispatchNoteFields = {
  dispatchDate: optDate,
  transporter: optText(255),
  vehicleNo: optText(50),
  lrNo: optText(100),
  ewayBillNo: optText(100),
  notes: optText(5000),
}

export const createDispatchNoteSchema = z.object({
  soId: uuid,
  ...dispatchNoteFields,
  items: z.array(dispatchItemFields).min(1, 'Choose what to dispatch').max(200),
})

// Status moves only through /dispatch and /deliver.
export const updateDispatchNoteSchema = z.object(dispatchNoteFields).partial()

// ── INVOICES ─────────────────────────────────────────────────────────────────
export const invoiceListQuery = listQueryWith({
  status: z.enum(invoiceStatusEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

export const createInvoiceSchema = z.object({
  dnId: uuid,
  invoiceDate: optDate,
  dueDate: optDate,
  taxPct: optPct,
  discountAmount: optMoney,
  notes: optText(5000),
})

// Totals are recomputed server-side when the discount changes (DRAFT only).
export const updateInvoiceSchema = z.object({
  invoiceDate: z.coerce.date(),
  dueDate: optDate,
  discountAmount: optMoney,
  notes: optText(5000),
}).partial()

export const cancelInvoiceSchema = z.object({ reason: optText(1000) })

const paymentFields = {
  amount: positiveMoney,
  paymentMode: z.enum(paymentModeEnum.enumValues),
  paymentDate: optDate,
  referenceNo: optText(100),
  notes: optText(2000),
}
/** POST /invoices/:id/record-payment */
export const recordPaymentSchema = z.object(paymentFields)
/** POST /invoices/payments — invoice id in the body */
export const recordPaymentWithInvoiceSchema = z.object({ invoiceId: uuid, ...paymentFields })

export type FinishedGoodsListQuery = z.infer<typeof finishedGoodsListQuery>
export type CreateFinishedGoods = z.infer<typeof createFinishedGoodsSchema>
export type DispatchNoteListQuery = z.infer<typeof dispatchNoteListQuery>
export type CreateDispatchNote = z.infer<typeof createDispatchNoteSchema>
export type UpdateDispatchNote = z.infer<typeof updateDispatchNoteSchema>
export type InvoiceListQuery = z.infer<typeof invoiceListQuery>
export type CreateInvoice = z.infer<typeof createInvoiceSchema>
export type UpdateInvoice = z.infer<typeof updateInvoiceSchema>
export type RecordPayment = z.infer<typeof recordPaymentSchema>
