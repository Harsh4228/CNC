import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { TENANT_SETTING_KEYS, type TenantSettingField } from '../admin.validation'
import { upsertConfig } from '../admin.helpers'
import { getTenantSettings } from '../tenantSettings'
import { forgetCompanyBrand } from '@/platform/branding'
import { currentTenant } from '@/platform/context'
import { refreshCompanyTimeZone } from '@/services/companyClock'

export const tenantSettingsController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await getTenantSettings()
      const t = currentTenant()
      success(res, {
        ...settings,
        storageLimitGb: t.storageLimitGb,
        storageUsedBytes: t.storageUsedBytes,
      })
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: Partial<Record<TenantSettingField, string>> = req.body
      const updatedBy: string | undefined = req.user?.userId
      const entries = (Object.entries(data) as [TenantSettingField, string | undefined][])
        .filter((e): e is [TenantSettingField, string] => e[1] !== undefined)
      for (const [field, value] of entries) {
        await upsertConfig(TENANT_SETTING_KEYS[field], value, 'COMPANY', updatedBy)
      }
      const settings = await getTenantSettings()
      // The new name / logo show at once on sign-in pages and in every screen of this company
      forgetCompanyBrand(currentTenant().slug)
      // A new time zone applies at once to every date / shift boundary (services/companyClock)
      await refreshCompanyTimeZone()
      success(res, settings, 'Settings updated')
    } catch (err) { next(err) }
  },
}
