// finance request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { invoiceStatusEnum, paymentModeEnum } from '@/db/schema/dispatch.schema'
import { uuid, optUuid, optText, reqText, reqDate, optDate, uuidParams, idParams, listQueryWith, emptyObject } from '@/utils/validation'
import { vendorBillStatusEnum } from '@/db/schema/billing.schema'
import { MAX_ROUND_OFF } from './vendorBillMaths'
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
    include: z.object({
      sales: z.boolean(), creditNotes: z.boolean(), receipts: z.boolean(), debitNotes: z.boolean(), parties: z.boolean(),
      /** Vendor bills (Finance → Payables) */
      purchases: z.boolean().default(false),
      /** Payments to vendors, credit refunded to customers, and money vendors paid back */
      payments: z.boolean().default(false),
    }).optional(),
    /** Voucher type names in the company's Tally (remembered with the ledgers) */
    voucherTypes: z.object({
      sales: ledgerName, creditNote: ledgerName, debitNote: ledgerName, receipt: ledgerName,
      purchase: ledgerName.optional(), payment: ledgerName.optional(),
    }).optional(),
    /** The ledger names used in the company's Tally (remembered for next time) */
    ledgers: z.object({
      sales: ledgerName, outputCgst: ledgerName, outputSgst: ledgerName, outputIgst: ledgerName,
      purchase: ledgerName, inputCgst: ledgerName, inputSgst: ledgerName, inputIgst: ledgerName, bank: ledgerName, cash: ledgerName,
      roundOff: ledgerName.optional(),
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

// ── Accounts payable: vendor bills, payments to vendors, vendor credit ──────
export const apListQuery = listQueryWith({
  status: z.enum(vendorBillStatusEnum.enumValues).optional(),
  vendorId: uuid.optional(),
})
export const apGrnsQuery = z.object({ vendorId: uuid }).strict()
export const apGrnLinesQuery = z.object({ grId: uuid }).strict()
const hsn = z.preprocess(v => (v === '' || v === undefined ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable())
export const createVendorBillSchema = z.object({
  vendorId: uuid,
  vendorBillNo: reqText(100),
  billDate: reqDate,
  dueDate: optDate.optional(),
  grId: optUuid.optional(),
  poId: optUuid.optional(),
  roundOff: z.coerce.number().min(-MAX_ROUND_OFF, `Round off is at most ₹${MAX_ROUND_OFF}`).max(MAX_ROUND_OFF, `Round off is at most ₹${MAX_ROUND_OFF}`).default(0),
  notes: optText(2000),
  lines: z.array(z.object({
    grItemId: optUuid.optional(),
    poItemId: optUuid.optional(),
    materialId: optUuid.optional(),
    itemId: optUuid.optional(),
    description: z.string().trim().min(1, 'Describe the line').max(500),
    hsnCode: hsn.optional(),
    unit: optText(20),
    qty: z.coerce.number().positive('Quantity must be more than 0').max(1e9),
    unitPrice: z.coerce.number().positive('Rate must be more than 0').max(1e9),
    taxPct: z.coerce.number().min(0).max(100).default(18),
  }).strict()).min(1, 'Add at least one line').max(200, 'At most 200 lines'),
}).strict()
export const vendorPaymentSchema = z.object({
  amount: z.coerce.number().positive('The amount must be more than 0').max(999_999_999_999),
  paymentDate: reqDate,
  paymentMode: z.enum(paymentModeEnum.enumValues),
  referenceNo: optText(100),
  notes: optText(1000),
}).strict()
export const cancelVendorBillSchema = z.object({ reason: optText(500) }).strict()
export const vendorIdParams = uuidParams('vendorId')
export const applyVendorCreditSchema = z.object({
  vendorId: uuid,
  toBillId: uuid,
  amount: z.coerce.number().positive('The amount must be more than 0').max(999_999_999_999),
  moveDate: reqDate.optional(),
  notes: optText(1000),
}).strict()
export const refundVendorCreditSchema = z.object({
  vendorId: uuid,
  amount: z.coerce.number().positive('The amount must be more than 0').max(999_999_999_999),
  moveDate: reqDate,
  paymentMode: z.enum(paymentModeEnum.enumValues),
  referenceNo: optText(100),
  notes: optText(1000),
}).strict()

export type ArListQuery = z.infer<typeof arListQuery>
export type ApListQuery = z.infer<typeof apListQuery>
export type CreateVendorBillInput = z.infer<typeof createVendorBillSchema>
export type VendorPaymentInput = z.infer<typeof vendorPaymentSchema>
export type ApplyVendorCreditInput = z.infer<typeof applyVendorCreditSchema>
export type RefundVendorCreditInput = z.infer<typeof refundVendorCreditSchema>
export type ApplyCreditInput = z.infer<typeof applyCreditSchema>
export type RefundCreditInput = z.infer<typeof refundCreditSchema>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type CostReportQuery = z.infer<typeof costReportQuery>
export type ShopCostInput = z.infer<typeof createShopCostSchema>
export type ShopCalendarInput = z.infer<typeof shopCalendarSchema>

export type TallyExportInput = z.infer<typeof tallyExportSchema>
