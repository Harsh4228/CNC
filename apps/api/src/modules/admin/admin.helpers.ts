// Shared helpers for the admin controllers.
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'

export const upsertConfig = async (configKey: string, configValue: string, category: string, updatedBy?: string) => {
  await db
    .insert(systemConfigs)
    .values({ configKey, configValue, category, updatedBy: updatedBy ?? null })
    .onConflictDoUpdate({
      target: systemConfigs.configKey,
      set: { configValue, updatedBy: updatedBy ?? null, updatedAt: new Date() },
    })
}
