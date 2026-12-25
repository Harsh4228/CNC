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
  ewayBillDate: optDate,
  ewayBillValidUntil: optDate,
  distanceKm: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(0).max(4000).nullable()).optional(),
  transporterId: z.preprocess(v => (isBlank(v) ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[0-9A-Z]{15}$/, 'Transporter ID is the 15-character GSTIN / TRANSIN').nullable()).optional(),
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

// ── CREDIT NOTES ─────────────────────────────────────────────────────────────
export const creditNoteListQuery = listQueryWith({
  status: z.enum(['DRAFT', 'ISSUED', 'CANCELLED']).optional(),
  invoiceId: uuid.optional(),
  customerId: uuid.optional(),
})
export const creditNoteInvoiceQuery = z.object({ invoiceId: uuid })

export const createCreditNoteSchema = z.object({
  invoiceId: uuid,
  customerReturnId: optUuid.optional(),
  /** Made from our return challan of a batch (their material sent back): within what went back */
  materialReturnId: optUuid.optional(),
  /** MATERIAL_LOSS (case 3): the batch whose pieces of the customer's material we spoilt */
  lossForWoId: optUuid.optional(),
  noteDate: optDate,
  reason: z.enum(['GOODS_RETURNED', 'QUALITY_REJECTION', 'RATE_DIFFERENCE', 'DISCOUNT', 'SHORT_SUPPLY', 'OTHER', 'MATERIAL_LOSS']),
  notes: optText(2000),
  lines: z.array(z.object({
    invoiceItemId: uuid,
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    /** Credit per unit (₹): the invoice rate for goods, the reduction for a rate difference */
    unitPrice: z.coerce.number().positive('Credit per piece must be more than 0').max(1e9),
  })).min(1, 'Pick at least one invoice line').max(200)
    .refine(l => new Set(l.map(x => x.invoiceItemId)).size === l.length, 'An invoice line appears twice'),
}).refine(d => (d.reason === 'MATERIAL_LOSS') === !!d.lossForWoId, { message: 'Paying back spoilt customer material needs the batch it happened in (and only that reason names a batch)' })
export const creditNoteFromLossQuery = z.object({ woId: uuid }).strict()
export const lossBatchesQuery = z.object({ customerId: uuid.optional() }).strict()
export const creditNoteFromReturnQuery = z.object({ returnId: uuid }).strict()
export const cancelNoteSchema = z.object({ reason: optText(1000) })

export type CreditNoteListQuery = z.infer<typeof creditNoteListQuery>
export type CreateCreditNote = z.infer<typeof createCreditNoteSchema>

// ── CUSTOMER RETURNS ─────────────────────────────────────────────────────────
export const customerReturnListQuery = listQueryWith({
  status: z.enum(['OPEN', 'CLOSED']).optional(),
  customerId: uuid.optional(),
})
export const returnDispatchQuery = z.object({ dnId: uuid })
const pieces = z.coerce.number().min(0, 'Cannot be negative').max(1e9)
export const createCustomerReturnSchema = z.object({
  dnId: uuid,
  complaintId: optUuid.optional(),
  receivedAt: optDate,
  customerRef: optText(100),
  vehicleNo: optText(50),
  notes: optText(2000),
  lines: z.array(z.object({
    dispatchItemId: uuid,
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    reason: optText(1000),
  })).min(1, 'Enter what came back').max(200)
    .refine(l => new Set(l.map(x => x.dispatchItemId)).size === l.length, 'A line appears twice'),
})
export const decideCustomerReturnSchema = z.object({
  lines: z.array(z.object({ id: uuid, okQty: pieces, reworkQty: pieces, scrapQty: pieces, replaceQty: pieces }))
    .min(1, 'Decide at least one line').max(200)
    .refine(l => new Set(l.map(x => x.id)).size === l.length, 'A line appears twice'),
})
export type CustomerReturnListQuery = z.infer<typeof customerReturnListQuery>
export type CreateCustomerReturn = z.infer<typeof createCustomerReturnSchema>
export type DecideCustomerReturn = z.infer<typeof decideCustomerReturnSchema>

// ── E-INVOICE / E-WAY BILL ───────────────────────────────────────────────────
/** The portal's answer pasted whole (preferred), or the IRN and the rest typed in */
export const saveIrnSchema = z.object({
  response: z.string().trim().max(50_000).optional(),
  irn: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, 'The IRN is 64 letters and digits').optional(),
  ackNo: optText(20),
  ackDate: optDate,
  signedQrCode: z.string().trim().max(10_000).optional(),
  ewbNo: optText(20),
  ewbDate: optDate,
  ewbValidUntil: optDate,
}).refine(v => !!v.response || !!v.irn, { message: 'Paste the portal answer or enter the IRN', path: ['response'] })
export type SaveIrn = z.infer<typeof saveIrnSchema>

// ── Job work without a sales order / billing pieces returned part-way ───────────
export const jobWorkReadyQuery = z.object({ customerId: uuid })
export const createJobWorkOrderSchema = z.object({
  customerId: uuid,
  customerPoNo: optText(100),
  lines: z.array(z.object({
    itemId: uuid,
    qty: z.coerce.number().positive().max(10_000_000),
    unitPrice: z.coerce.number().min(0).max(100_000_000),
  })).min(1).max(200).refine(l => new Set(l.map(x => x.itemId)).size === l.length, 'Each item once'),
})
export const billReturnSchema = z.object({
  rates: z.array(z.object({ stage: z.string().min(1).max(255), unitPrice: z.coerce.number().min(0).max(100_000_000) })).min(1).max(50),
  taxPct: optPct,
  invoiceDate: optDate,
  notes: optText(5000),
})

// ── Customer-first dispatch ──────────────────────────────────────────────────
export const readyGoodsQuery = z.object({ customerId: uuid, includeStock: z.enum(['true', 'false']).optional() })
export const quickDispatchSchema = z.object({
  customerId: uuid,
  lines: z.array(z.object({ finishedGoodsId: uuid, qty: z.coerce.number().min(0).max(10_000_000) })).min(1).max(500),
  against: z.array(z.object({ itemId: uuid, soItemId: optUuid, unitPrice: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().min(0).max(100_000_000).optional()) })).max(200),
  customerPoNo: optText(100),
  dispatchNow: z.boolean().optional(),
  dispatchDate: optDate,
  vehicleNo: optText(50), transporter: optText(255), transporterId: optText(15), lrNo: optText(100), ewayBillNo: optText(100),
  distanceKm: z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0).max(4000).optional()),
  notes: optText(5000), transportName: optText(100), loadingName: optText(100), loadingTime: optText(10),
})
