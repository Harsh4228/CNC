// finance request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { invoiceStatusEnum, paymentModeEnum } from '@/db/schema/dispatch.schema'
import { uuid, optText, reqText, reqDate, uuidParams, idParams, listQueryWith, emptyObject } from '@/utils/validation'
import { SHOP_COST_CATEGORIES, SHOP_COST_FREQUENCIES } from '@/services/shopOverhead'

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

export const tallyExportSchema = z
  .object({ fromDate: reqDate, toDate: reqDate })
  .refine(v => v.fromDate <= v.toDate, { path: ['toDate'], message: '"toDate" must be after "fromDate"' })

export const noQuery = emptyObject

// ── Shop costs (salaries, rent, power… → overhead) ───────────────────────────
const shopCostFields = {
  name: reqText(255),
  category: z.enum(SHOP_COST_CATEGORIES).default('OTHER'),
  amount: z.coerce.number().min(0).max(1_000_000_000).transform(String),
  frequency: z.enum(SHOP_COST_FREQUENCIES).default('MONTHLY'),
  notes: optText(2000),
  isActive: z.boolean().optional(),
}
export const createShopCostSchema = z.object(shopCostFields)
export const updateShopCostSchema = z.object({
  ...shopCostFields, category: z.enum(SHOP_COST_CATEGORIES), frequency: z.enum(SHOP_COST_FREQUENCIES),
}).partial()
export const shopCostIdParams = idParams
export const shopCalendarSchema = z.object({
  shopWorkingDaysPerMonth: z.coerce.number().int().min(1).max(31),
  shopHoursPerDay: z.coerce.number().min(1).max(24),
})

export type ArListQuery = z.infer<typeof arListQuery>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type CostReportQuery = z.infer<typeof costReportQuery>
export type ShopCostInput = z.infer<typeof createShopCostSchema>
export type ShopCalendarInput = z.infer<typeof shopCalendarSchema>
