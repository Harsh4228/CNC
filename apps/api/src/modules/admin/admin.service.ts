import { and, count, desc, eq, gte, ilike, inArray, lte, or, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { auditLogs, systemConfigs, users } from '@/db/schema'
import { MODULE_KEYS, TENANT_SETTING_KEYS, type TenantSettingField } from './admin.validators'

export interface AuditLogParams {
  page?: number
  pageSize?: number
  search?: string
  entityType?: string
  action?: string
  userId?: string
  from?: Date
  to?: Date
}

const ENABLED_MODULES_KEY = 'ENABLED_MODULES'

const upsertConfig = async (configKey: string, configValue: string, category: string, updatedBy?: string) => {
  await db
    .insert(systemConfigs)
    .values({ configKey, configValue, category, updatedBy: updatedBy ?? null })
    .onConflictDoUpdate({
      target: systemConfigs.configKey,
      set: { configValue, updatedBy: updatedBy ?? null, updatedAt: new Date() },
    })
}

export const adminService = {
  listAuditLogs: async (params: AuditLogParams) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 50

    const conditions: SQL[] = []
    if (params.entityType) conditions.push(eq(auditLogs.entityType, params.entityType))
    if (params.action) conditions.push(eq(auditLogs.action, params.action))
    if (params.userId) conditions.push(eq(auditLogs.userId, params.userId))
    if (params.from) conditions.push(gte(auditLogs.createdAt, params.from))
    if (params.to) conditions.push(lte(auditLogs.createdAt, params.to))
    if (params.search) {
      const term = `%${params.search}%`
      const cond = or(ilike(auditLogs.entityType, term), ilike(auditLogs.action, term), ilike(users.email, term))
      if (cond) conditions.push(cond)
    }
    const where = conditions.length ? and(...conditions) : undefined

    const [items, [{ total }]] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          userId: auditLogs.userId,
          userEmail: users.email,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          oldValuesJson: auditLogs.oldValuesJson,
          newValuesJson: auditLogs.newValuesJson,
          ipAddress: auditLogs.ipAddress,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .where(where)
        .orderBy(desc(auditLogs.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db
        .select({ total: count() })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .where(where),
    ])

    return { items, total: Number(total), page, pageSize }
  },

  /** Returns only the whitelisted tenant profile keys, keyed by page field name. */
  getTenantSettings: async () => {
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
  },

  updateTenantSettings: async (data: Partial<Record<TenantSettingField, string>>, updatedBy?: string) => {
    const entries = (Object.entries(data) as [TenantSettingField, string | undefined][])
      .filter((e): e is [TenantSettingField, string] => e[1] !== undefined)
    for (const [field, value] of entries) {
      await upsertConfig(TENANT_SETTING_KEYS[field], value, 'COMPANY', updatedBy)
    }
    return adminService.getTenantSettings()
  },

  getModules: async () => {
    const [row] = await db
      .select({ configValue: systemConfigs.configValue })
      .from(systemConfigs)
      .where(eq(systemConfigs.configKey, ENABLED_MODULES_KEY))
      .limit(1)
    if (!row?.configValue) return { enabled: [...MODULE_KEYS] as string[] }
    try {
      const parsed = JSON.parse(row.configValue)
      const enabled = Array.isArray(parsed)
        ? parsed.filter((m): m is string => (MODULE_KEYS as readonly string[]).includes(m))
        : [...MODULE_KEYS]
      return { enabled }
    } catch {
      return { enabled: [...MODULE_KEYS] as string[] }
    }
  },

  updateModules: async (enabled: string[], updatedBy?: string) => {
    const unique = [...new Set(enabled)]
    await upsertConfig(ENABLED_MODULES_KEY, JSON.stringify(unique), 'SYSTEM', updatedBy)
    return { enabled: unique }
  },
}
