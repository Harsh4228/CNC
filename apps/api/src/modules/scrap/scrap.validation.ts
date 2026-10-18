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
  isActive: bool.optional(),
}
export const createScrapTypeSchema = z.object(scrapTypeFields)
export const updateScrapTypeSchema = z.object(scrapTypeFields).partial()

// ── Sale: to a customer, or to anyone who turns up (name is enough) ──
export const createScrapSaleSchema = z.object({
  scrapTypeId: uuid,
  customerId: optUuid,
  buyerName: z.string().trim().max(255).optional(),
  buyerPhone: optText(20),
  buyerAddress: optText(500),
  vehicleNo: optText(50),
  qtyKg: posNum,
  ratePerKg: z.coerce.number().min(0, 'Price cannot be negative'),
  saleDate: z.preprocess(v => (isBlank(v) ? undefined : v), z.coerce.date().optional()),
  notes: optText(2000),
}).superRefine((v, ctx) => {
  if (!v.customerId && !(v.buyerName ?? '').trim()) {
    ctx.addIssue({ code: 'custom', path: ['buyerName'], message: 'Enter who is buying (or pick a customer)' })
  }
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

export type CreateScrapSale = z.infer<typeof createScrapSaleSchema>
export type AdjustScrap = z.infer<typeof adjustScrapSchema>
export type ScrapLedgerQuery = z.infer<typeof scrapLedgerQuery>
export type ScrapSalesQuery = z.infer<typeof scrapSalesQuery>
export type ScrapOrdersQuery = z.infer<typeof scrapOrdersQuery>
