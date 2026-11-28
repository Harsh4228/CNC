// Shop-wide quoting / costing defaults, stored in system_configs (category COSTING).
// Missing keys fall back to the defaults below, so the app works before anyone saves settings.
import { inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'

export interface CostingSettings {
  /** Default productive share of available machine hours when a machine has none */
  defaultUtilizationPercent: number
  /** Days a new quotation stays valid */
  quoteValidityDays: number
  /** Expected rejection when the item has no production history */
  defaultScrapPercent: number
  defaultOverheadPercent: number
  defaultMarginPercent: number
  /** Rejection % from history is used once at least this many pieces were produced */
  scrapHistoryMinPieces: number
  /**
   * ₹ per hour for steps done by hand or on equipment without a machine rate (deburring, inspection,
   * assembly…): the operator's loaded wage. 0 = such steps are not costed (flagged on the quote).
   */
  labourRatePerHour: number
  /** Packing & forwarding, % of the ex-works price (added to every quote line by default) */
  packingPercent: number
  /** Freight ₹ per kg of finished weight (0 = ex-works, freight extra). Needs the item weight. */
  freightPerKg: number
  /** Shop calendar for Shop costs: working days a month and hours a working day */
  shopWorkingDaysPerMonth: number
  shopHoursPerDay: number
  /**
   * 1 = Shop costs are part of every machine hour rate (Master → Machines → Apply shop cost): each machine carries
   * the shop's monthly cost per productive machine hour, and quotes add no separate overhead. 0 = quotes add it.
   */
  shopCostInMachineRate: number
}

export const COSTING_DEFAULTS: CostingSettings = {
  defaultUtilizationPercent: 80,
  quoteValidityDays: 30,
  defaultScrapPercent: 2,
  defaultOverheadPercent: 15,
  defaultMarginPercent: 20,
  scrapHistoryMinPieces: 50,
  labourRatePerHour: 250,
  packingPercent: 2,
  freightPerKg: 0,
  shopWorkingDaysPerMonth: 26,
  shopHoursPerDay: 8,
  shopCostInMachineRate: 0,
}

const key = (field: keyof CostingSettings) => `costing.${field}`
const FIELDS = Object.keys(COSTING_DEFAULTS) as (keyof CostingSettings)[]

export const getCostingSettings = async (): Promise<CostingSettings> => {
  const rows = await db
    .select({ configKey: systemConfigs.configKey, configValue: systemConfigs.configValue })
    .from(systemConfigs)
    .where(inArray(systemConfigs.configKey, FIELDS.map(key)))
  const byKey = new Map(rows.map(r => [r.configKey, r.configValue]))
  const settings = Object.fromEntries(FIELDS.map(f => {
    const stored = Number(byKey.get(key(f)))
    return [f, byKey.has(key(f)) && Number.isFinite(stored) ? stored : COSTING_DEFAULTS[f]]
  })) as unknown as CostingSettings
  return settings
}

export const updateCostingSettings = async (data: Partial<CostingSettings>, updatedBy?: string | null) => {
  const entries = FIELDS.filter(f => data[f] !== undefined)
  for (const f of entries) {
    await db.insert(systemConfigs)
      .values({ configKey: key(f), configValue: String(data[f]), category: 'COSTING', updatedBy: updatedBy ?? null })
      .onConflictDoUpdate({
        target: systemConfigs.configKey,
        set: { configValue: String(data[f]), updatedBy: updatedBy ?? null, updatedAt: new Date() },
      })
  }
  return getCostingSettings()
}

// ── Default terms printed on the customer's quotation (each quote can change its own) ──

export interface QuoteTerms {
  paymentTerms: string
  deliveryTerms: string
  freightTerms: string
  /** Anything else: taxes, inspection, packing, validity notes… one per line */
  otherTerms: string
}

export const QUOTE_TERMS_DEFAULTS: QuoteTerms = {
  paymentTerms: '30 days from the date of invoice',
  deliveryTerms: '4–6 weeks from the date of purchase order and approved drawing',
  freightTerms: 'Ex-works. Freight extra at actuals.',
  otherTerms: [
    'GST extra as applicable.',
    'Prices are for the drawing revision stated against each item; any change in drawing or quantity may change the price.',
    'Inspection as per drawing; material test certificates on request.',
  ].join('\n'),
}

const termKey = (field: keyof QuoteTerms) => `quote.${field}`
const TERM_FIELDS = Object.keys(QUOTE_TERMS_DEFAULTS) as (keyof QuoteTerms)[]

export const getQuoteTerms = async (): Promise<QuoteTerms> => {
  const rows = await db
    .select({ configKey: systemConfigs.configKey, configValue: systemConfigs.configValue })
    .from(systemConfigs)
    .where(inArray(systemConfigs.configKey, TERM_FIELDS.map(termKey)))
  const byKey = new Map(rows.map(r => [r.configKey, r.configValue]))
  return Object.fromEntries(TERM_FIELDS.map(f => [f, byKey.get(termKey(f)) ?? QUOTE_TERMS_DEFAULTS[f]])) as unknown as QuoteTerms
}

export const updateQuoteTerms = async (data: Partial<QuoteTerms>, updatedBy?: string | null) => {
  for (const f of TERM_FIELDS.filter(f => data[f] !== undefined)) {
    const value = String(data[f] ?? '')
    await db.insert(systemConfigs)
      .values({ configKey: termKey(f), configValue: value, category: 'COSTING', updatedBy: updatedBy ?? null })
      .onConflictDoUpdate({ target: systemConfigs.configKey, set: { configValue: value, updatedBy: updatedBy ?? null, updatedAt: new Date() } })
  }
  return getQuoteTerms()
}
