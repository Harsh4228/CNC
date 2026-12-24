// finance request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { invoiceStatusEnum, paymentModeEnum } from '@/db/schema/dispatch.schema'
import { uuid, optText, reqText, reqDate, uuidParams, idParams, listQueryWith, emptyObject } from '@/utils/validation'
import { SHOP_COST_FREQUENCIES } from '@/services/shopOverhead'

/** Query-string date: blank → undefined, otherwise coerced to Date. */
const queryDate = z.preprocess(v => (v === '' || v === null ? undefined : v), z.coerce.date().optional())

// ── Params ───────────────────────────────────────────────────────────────────
export const soIdParams = uuidParams('soId')

// ── Accounts receivable ──────────────────────────────────────────────────────
export const arListQuery = listQueryWith({
  status: z.enum(invoiceStatusEnum.enumValues).optional(),
  customerId: uuid.optional(),
})

export const recordPaymentSchema = z.object({
  invoiceId: uuid,
  // Kept as a number: the service does balance arithmetic before storing it
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  paymentDate: reqDate,
  paymentMode: z.enum(paymentModeEnum.enumValues),
  referenceNo: optText(100),
  notes: optText(1000),
})

// ── Reports ──────────────────────────────────────────────────────────────────
export const costReportQuery = z.object({
  dateFrom: queryDate,
  dateTo: queryDate,
  customerId: uuid.optional(),
})

const ledgerName = z.string().trim().min(1).max(100)
export const tallyExportSchema = z
  .object({
    fromDate: reqDate,
    toDate: reqDate,
    /** Which vouchers go in the file (left out: sales only, as the first version of this export did) */
    include: z.object({ sales: z.boolean(), creditNotes: z.boolean(), receipts: z.boolean(), debitNotes: z.boolean(), parties: z.boolean() }).optional(),
    /** The ledger names used in the company's Tally (remembered for next time) */
    /** Voucher type names in the company's Tally (remembered with the ledgers) */
    voucherTypes: z.object({ sales: ledgerName, creditNote: ledgerName, debitNote: ledgerName, receipt: ledgerName }).optional(),
    ledgers: z.object({
      sales: ledgerName, outputCgst: ledgerName, outputSgst: ledgerName, outputIgst: ledgerName,
      purchase: ledgerName, inputCgst: ledgerName, inputSgst: ledgerName, inputIgst: ledgerName, bank: ledgerName, cash: ledgerName,
    }).optional(),
  })
  .refine(v => v.fromDate <= v.toDate, { path: ['toDate'], message: '"toDate" must be after "fromDate"' })

export const noQuery = emptyObject

// ── Shop costs (salaries, rent, power… → overhead) ───────────────────────────
// A built-in category (SALARY, RENT…) or the company's own name for one ("Security", "Canteen")
const shopCostCategory = z.string().trim().min(1).max(30)
const shopCostFields = {
  name: reqText(255),
  category: shopCostCategory.default('OTHER'),
  amount: z.coerce.number().min(0).max(1_000_000_000).transform(String),
  frequency: z.enum(SHOP_COST_FREQUENCIES).default('MONTHLY'),
  notes: optText(2000),
  isActive: z.boolean().optional(),
}
export const createShopCostSchema = z.object(shopCostFields)
export const updateShopCostSchema = z.object({
  ...shopCostFields, category: shopCostCategory, frequency: z.enum(SHOP_COST_FREQUENCIES),
}).partial()
export const shopCostIdParams = idParams
export const shopCalendarSchema = z.object({
  shopWorkingDaysPerMonth: z.coerce.number().int().min(1).max(31),
  shopHoursPerDay: z.coerce.number().min(1).max(24),
})

// ── Customer credit (credit notes after payment) ─────────────────────────────
/** Money of a move: more than 0, at most ₹99,99,99,99,999.99 (the column holds 14 digits) */
const moveAmount = z.coerce.number().positive('The amount must be more than 0').max(999_999_999_999)
export const customerIdParams = uuidParams('customerId')
export const creditBatchParams = uuidParams('batchId')
export const applyCreditSchema = z.object({
  customerId: uuid,
  toInvoiceId: uuid,
  amount: moveAmount,
  moveDate: reqDate.optional(),
  notes: optText(1000),
}).strict()
export const refundCreditSchema = z.object({
  customerId: uuid,
  amount: moveAmount,
  moveDate: reqDate,
  paymentMode: z.enum(paymentModeEnum.enumValues),
  referenceNo: optText(100),
  notes: optText(1000),
}).strict()
export const cancelCreditMoveSchema = z.object({ reason: optText(500) }).strict()

export type ArListQuery = z.infer<typeof arListQuery>
export type ApplyCreditInput = z.infer<typeof applyCreditSchema>
export type RefundCreditInput = z.infer<typeof refundCreditSchema>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type CostReportQuery = z.infer<typeof costReportQuery>
export type ShopCostInput = z.infer<typeof createShopCostSchema>
export type ShopCalendarInput = z.infer<typeof shopCalendarSchema>

export type TallyExportInput = z.infer<typeof tallyExportSchema>
