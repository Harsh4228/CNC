import { z } from 'zod'
import { scrapTxnTypeEnum } from '@/db/schema/scrap.schema'
import { uuid, optUuid, reqText, optText, optNum, bool, idParams, listQueryWith } from '@/utils/validation'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null
const posNum = z.coerce.number().positive('Must be greater than 0')

export { idParams }

// ── Scrap types ──────────────────────────────────────────────
const scrapTypeFields = {
  name: reqText(100),
  ratePerKg: optNum,
  /** Printed on the invoice of a sale; blank = the company's default HSN / GST rate */
  hsnCode: z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits').nullable()).optional(),
  gstRate: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().min(0, 'GST cannot be negative').max(40, 'GST cannot be more than 40 %').nullable()).optional(),
  isActive: bool.optional(),
}
export const createScrapTypeSchema = z.object(scrapTypeFields)
export const updateScrapTypeSchema = z.object(scrapTypeFields).partial()

// ── Sale: scrap goes out on a tax invoice, to a customer (add the buyer as a customer first) ──
const saleLine = z.object({
  scrapTypeId: uuid,
  qtyKg: posNum.max(1e7, 'Too heavy to be right'),
  ratePerKg: z.coerce.number().min(0, 'Price cannot be negative').max(1e6, 'Price per kg is too high'),
})
/** One type per line, in one sale: the invoice has one line per type */
const sale = z.object({
  customerId: z.string({ required_error: 'Pick the buyer (a customer: add the buyer as a customer first)' }).uuid('Pick the buyer (a customer: add the buyer as a customer first)'),
  saleDate: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional()),
  vehicleNo: optText(50),
  transporter: optText(255),
  transporterId: optText(15),
  lrNo: optText(100),
  distanceKm: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.number().int().min(0).max(4000).optional()),
  notes: optText(2000),
  lines: z.array(saleLine).min(1, 'Add at least one scrap type to sell').max(20)
    .refine(l => new Set(l.map(x => x.scrapTypeId)).size === l.length, 'A scrap type appears twice: put its weight on one line'),
})
/** A screen opened before the update still sends one type at the top level: it is read as a sale of one line */
const oldShape = (v: unknown) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || 'lines' in v || !('scrapTypeId' in v)) return v
  const { scrapTypeId, qtyKg, ratePerKg, ...rest } = v as Record<string, unknown>
  return { ...rest, lines: [{ scrapTypeId, qtyKg, ratePerKg }] }
}
export const createScrapSaleSchema = z.preprocess(oldShape, sale)

/** The load of a sale: vehicle, transporter and the e-way bill, filled in (or corrected) after the sale */
export const scrapLoadSchema = z.object({
  vehicleNo: optText(50),
  transporter: optText(255),
  transporterId: optText(15),
  lrNo: optText(100),
  distanceKm: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(0).max(4000).nullable()).optional(),
  ewayBillNo: optText(100),
  ewayBillDate: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.date().nullable()).optional(),
  ewayBillValidUntil: z.preprocess(v => (isBlank(v) ? null : v), z.coerce.date().nullable()).optional(),
})

// ── Reads ────────────────────────────────────────────────────
export const scrapLedgerQuery = listQueryWith({
  scrapTypeId: uuid.optional(),
  txnType: z.enum(scrapTxnTypeEnum.enumValues).optional(),
  woId: uuid.optional(),
  soId: uuid.optional(),
})
export const scrapSalesQuery = listQueryWith({ scrapTypeId: uuid.optional() })
export const scrapOrdersQuery = listQueryWith({ status: z.enum(['NOT_STARTED', 'PARTIAL', 'COMPLETE', 'OVER']).optional() })

/** An adjustment (count correction): needs a reason; the sign says whether stock goes up or down. */
export const adjustScrapSchema = z.object({
  scrapTypeId: uuid,
  qtyKg: z.coerce.number().refine(n => n !== 0, 'Adjustment cannot be zero'),
  notes: reqText(1000),
})

export type CreateScrapSale = z.infer<typeof sale>
export type ScrapLoad = z.infer<typeof scrapLoadSchema>
export type AdjustScrap = z.infer<typeof adjustScrapSchema>
export type ScrapLedgerQuery = z.infer<typeof scrapLedgerQuery>
export type ScrapSalesQuery = z.infer<typeof scrapSalesQuery>
export type ScrapOrdersQuery = z.infer<typeof scrapOrdersQuery>
