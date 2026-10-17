// Tenant profile settings read: used by the admin settings controller and by sales.
import { inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'
import { TENANT_SETTING_KEYS, type TenantSettingField } from './admin.validation'

/** Returns only the whitelisted tenant profile keys, keyed by page field name. */
export const getTenantSettings = async () => {
  const dbKeys = Object.values(TENANT_SETTING_KEYS) as string[]
  const rows = await db
    .select({ configKey: systemConfigs.configKey, configValue: systemConfigs.configValue })
    .from(systemConfigs)
    .where(inArray(systemConfigs.configKey, dbKeys))
  const byKey = new Map(rows.map(r => [r.configKey, r.configValue ?? '']))
  return Object.fromEntries(
    (Object.entries(TENANT_SETTING_KEYS) as [TenantSettingField, string][])
      .map(([field, key]) => [field, byKey.get(key) ?? '']),
  ) as Record<TenantSettingField, string>
}
