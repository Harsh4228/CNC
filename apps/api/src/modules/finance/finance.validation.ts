// finance request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { invoiceStatusEnum, paymentModeEnum } from '@/db/schema/dispatch.schema'
import { uuid, optText, reqDate, uuidParams, listQueryWith, emptyObject } from '@/utils/validation'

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

export type ArListQuery = z.infer<typeof arListQuery>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type CostReportQuery = z.infer<typeof costReportQuery>
