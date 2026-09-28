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
}

export const COSTING_DEFAULTS: CostingSettings = {
  defaultUtilizationPercent: 80,
  quoteValidityDays: 30,
  defaultScrapPercent: 2,
  defaultOverheadPercent: 15,
  defaultMarginPercent: 20,
  scrapHistoryMinPieces: 50,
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
