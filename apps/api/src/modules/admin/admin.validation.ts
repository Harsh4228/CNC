// admin request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { z } from 'zod'
import { listQueryWith, idParams, emptyObject } from '@/utils/validation'
import { gstinProblem } from '@/utils/gstin'
import { isTimeZone } from '@/services/companyClock'

export { createUserSchema, nextCodeQuery, checkCodeQuery, updateUserSchema, listUsersQuery } from '@/modules/auth/auth.validation'

export const userIdParams = idParams
export const emptyQuery = emptyObject
export const emptyBody = emptyObject

const blankToUndef = (v: unknown) => (v === '' || v === null ? undefined : v)
const optFilter = (max = 100) => z.preprocess(blankToUndef, z.string().trim().max(max).optional())

// ── Audit logs ────────────────────────────────────────────────────────────────
export const auditLogsQuery = listQueryWith({
  entityType: optFilter(),
  action: optFilter(),
  userId: z.preprocess(blankToUndef, z.string().uuid().optional()),
  from: z.preprocess(blankToUndef, z.coerce.date().optional()),
  to: z.preprocess(blankToUndef, z.coerce.date().optional()),
})

// ── Tenant settings ───────────────────────────────────────────────────────────
// Page field → system_configs.config_key. Only these keys are ever read or written by
// the tenant settings endpoints, so secret configs (SMTP password, API keys…) can never
// be sent to the browser or overwritten from it.
export const TENANT_SETTING_KEYS = {
  company_name: 'COMPANY_NAME',
  gst_number: 'COMPANY_GST',
  address: 'COMPANY_ADDRESS',
  /** City / town and PIN code: the seller's location on e-invoices and e-way bills */
  city: 'COMPANY_CITY',
  pincode: 'COMPANY_PINCODE',
  phone: 'COMPANY_PHONE',
  email: 'COMPANY_EMAIL',
  logo_url: 'COMPANY_LOGO_URL',
  /** The logo printed on documents (challans, POs, receipts…): wide, white margins trimmed; blank = the company logo */
  print_logo_url: 'COMPANY_PRINT_LOGO_URL',
  currency: 'CURRENCY',
  date_format: 'DATE_FORMAT',
  timezone: 'TIMEZONE',
  /** 'true' = an NC simulation PASS must be signed by someone other than the code's author (engineering/ncVerification) */
  nc_sim_second_person: 'NC_SIM_SECOND_PERSON',
  /** 'true' = a batch is released only when every machining step has a released NC program or work instruction (engineering/controlDocuments) */
  release_needs_control_doc: 'RELEASE_NEEDS_CONTROL_DOC',
  /** HSN printed for in-house parts (items have no HSN field of their own any more; an older item's code still wins) */
  default_hsn: 'DEFAULT_HSN',
  /** SAC printed for job work (the shop machines the customer's material: a service), e.g. 998898 */
  job_work_sac: 'JOB_WORK_SAC',
} as const

export type TenantSettingField = keyof typeof TENANT_SETTING_KEYS

const setting = (max = 500) => z.preprocess(v => (v === null ? '' : v), z.string().trim().max(max)).optional()

export const updateTenantSettingsSchema = z.object({
  company_name: z.string().trim().min(1, 'Company name is required').max(255).optional(),
  // Blank allowed (not filled in yet); otherwise a valid GSTIN — its state code decides IGST or CGST + SGST on invoices
  gst_number: z.preprocess(v => (v === null ? '' : typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : v), z.string().max(15).superRefine((v, ctx) => {
    const problem = v ? gstinProblem(v) : null
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })).optional(),
  address: setting(1000),
  city: setting(100),
  pincode: z.union([z.literal(''), z.string().trim().regex(/^[1-9]\d{5}$/, 'PIN code is 6 digits')]).optional(),
  phone: setting(30),
  email: z.union([z.literal(''), z.string().trim().email('Invalid email').max(255)]).optional(),
  logo_url: z.union([z.literal(''), z.string().trim().max(2_000_000)]).optional(),
  print_logo_url: z.union([z.literal(''), z.string().trim().max(2_000_000).refine(v => /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v), 'Upload a PNG, JPG, WebP or SVG image')]).optional(),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP']).optional(),
  date_format: z.enum(['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
  // An IANA zone ("Asia/Kolkata"); every day / shift / month boundary of the company uses it (services/companyClock)
  timezone: z.preprocess(v => (v === null ? '' : v), z.string().trim().max(64)
    .refine(v => !v || isTimeZone(v), 'Pick a time zone from the list (e.g. Asia/Kolkata)')).optional(),
  nc_sim_second_person: z.enum(['true', 'false']).optional(),
  release_needs_control_doc: z.enum(['true', 'false']).optional(),
  default_hsn: z.union([z.literal(''), z.string().trim().regex(/^\d{4,8}$/, 'HSN is 4 to 8 digits')]).optional(),
  job_work_sac: z.union([z.literal(''), z.string().trim().regex(/^\d{4,8}$/, 'SAC is 4 to 8 digits')]).optional(),
})

// ── Module toggles ────────────────────────────────────────────────────────────
export const MODULE_KEYS = [
  'sales', 'engineering', 'ballooning', 'tags', 'cam', 'procurement', 'stores', 'scrap', 'production', 'shopfloor', 'quality',
  'toolroom', 'maintenance', 'dispatch', 'finance', 'hr', 'safety', 'portal', 'reports',
] as const

export const updateModulesSchema = z.object({
  enabled: z.array(z.enum(MODULE_KEYS)).max(MODULE_KEYS.length),
})
