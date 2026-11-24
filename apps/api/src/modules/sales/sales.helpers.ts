// Shared helpers for the sales controllers: number formatting, paging, filters, partial updates, refs,
// dates and the cost-field redaction rules.
import { eq, and, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { customers } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { RedactRules } from '@/utils/visibility'
import { companyDay, companyDayStart } from '@/services/companyClock'
import { addDays as addIsoDays } from '@/modules/reports/shiftTime'

export const DEFAULT_TAX_PCT = 18

export const round = (n: number, dp = 2) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
export const num = (v: unknown) => Number(v ?? 0) || 0
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

export const pageOf = (params: { page?: number; pageSize?: number }) => {
  const page = params.page ?? 1
  const pageSize = params.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const whereOf = (conditions: (SQL | undefined)[]) => {
  const list = conditions.filter((c): c is SQL => !!c)
  return list.length ? and(...list) : undefined
}

/** Drizzle throws on an empty SET — turn that into a clear 400. */
export const nonEmpty = <T extends Record<string, unknown>>(values: T) => {
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as T
  if (!Object.keys(clean).length) throw new AppError('Nothing to update', 400)
  return clean
}

export const customerRef = (id: string | null, name: string | null, code: string | null) =>
  name ? { id, name, code } : null

export const itemRef = (name: string | null, code: string | null) => (name ? { name, code } : null)

export const assertActiveCustomer = async (customerId: string) => {
  const [customer] = await db.select({ id: customers.id, isActive: customers.isActive })
    .from(customers).where(eq(customers.id, customerId)).limit(1)
  if (!customer) throw new AppError('Customer not found', 404)
  if (!customer.isActive) throw new AppError('Customer is inactive', 400)
}

/** Drops undefined keys so a spread doesn't wipe the calculated values. */
export const defined = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

/** Midnight of today on the company's clock */
export const startOfToday = () => companyDayStart(companyDay())
export const daysFromNow = (days: number) => companyDayStart(addIsoDays(companyDay(), days))

// ── Redaction ────────────────────────────────────────────────────────────────
// Internal cost build-up and margins on quotations are costing.view only;
// unitPrice / totalPrice / totals are customer-facing and stay visible to sales roles.
const QUOTE_COST_FIELDS = [
  'materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'handlingCost', 'otherCost', 'scrapPct', 'nreCost',
  'overheadPct', 'overheadCost', 'marginPct', 'baseCost', 'scrapAmount', 'overheadAmount', 'nrePerPiece',
  'calculatedUnitPrice', 'marginAmount',
] as const
export const quotationLineRules: RedactRules = { cost: QUOTE_COST_FIELDS, costOnly: ['costBreakdown'] }
export const estimateRules: RedactRules = { costOnly: ['materialCost', 'machineCost', 'toolingCost', 'outsourcingCost', 'handlingCost', 'breakdown'] }
export const quotationRules: RedactRules = { nested: { items: quotationLineRules } }
