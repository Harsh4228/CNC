import { Request, Response, NextFunction } from 'express'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'
import { success } from '@/utils/response'
import { MODULE_KEYS } from '../admin.validation'
import { upsertConfig } from '../admin.helpers'
import { ENABLED_MODULES_KEY } from '../admin.types'

const loadModules = async () => {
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
}

export const moduleController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await loadModules())
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const enabled: string[] = req.body.enabled
      const updatedBy: string | undefined = req.user?.userId
      const unique = [...new Set(enabled)]
      await upsertConfig(ENABLED_MODULES_KEY, JSON.stringify(unique), 'SYSTEM', updatedBy)
      const result = { enabled: unique }
      success(res, result, 'Module toggles updated')
    } catch (err) { next(err) }
  },
}
