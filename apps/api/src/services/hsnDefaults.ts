// HSN / SAC printed on tax invoices and e-invoices. Items no longer have their own HSN field: the company sets one
// HSN for its in-house parts and one SAC for job work (Admin → Company settings). An item saved earlier with its own
// code keeps using it.
import { getTenantSettings } from '@/modules/admin/tenantSettings'

export interface HsnDefaults { goods: string | null; jobWork: string | null }

export const getHsnDefaults = async (): Promise<HsnDefaults> => {
  const s = await getTenantSettings()
  return { goods: s.default_hsn?.trim() || null, jobWork: s.job_work_sac?.trim() || null }
}

/** The code a line prints: the item's own (older items), else the company default for its kind */
export const hsnFor = (item: { hsnCode?: string | null; itemType?: string | null }, d: HsnDefaults): string | null =>
  item.hsnCode?.trim() || (item.itemType === 'JOB_WORK' ? d.jobWork ?? d.goods : d.goods) || null
