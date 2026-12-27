// The letterhead of the printed quality forms: company name and its document logo (else the company logo). Served to all
// staff, because the people who print them (quality, supervisors) may not read the company settings.
import { getTenantSettings } from '@/modules/admin/tenantSettings'

export async function qualityLetterhead() {
  const settings = await getTenantSettings()
  return { name: settings.company_name || null, logoUrl: settings.print_logo_url || settings.logo_url || null }
}
