// Which company (tenant) the current request / job belongs to.
//
// Every company has its own Postgres database. The tenant is put in an AsyncLocalStorage at the start of a
// request (platform/tenantMiddleware.ts), when a socket event arrives, or around a background job
// (runInTenant), and everything awaited from there sees it: `db` (config/database.ts) resolves to that
// company's database, uploads go to its folder, live events to its rooms and permission checks use its modules.
import { AsyncLocalStorage } from 'async_hooks'
import { AppError } from '@/middleware/errorHandler'
import { FEATURES } from './features'

export interface TenantContext {
  id: string
  /** Company code, used in URLs, cookies, tokens and the uploads folder */
  slug: string
  name: string
  dbName: string
  /** Module keys this company may use (platform/modules.ts) */
  modules: ReadonlySet<string>
  /** Features switched off inside those modules (platform/features.ts) */
  disabledFeatures: ReadonlySet<string>
  plan: string
  maxUsers: number | null
  /** Most machines the company may have (pricing is per machine); null = no limit */
  maxMachines: number | null
  /** Maximum storage in GB (null = no limit) */
  storageLimitGb: number | null
  /** Running total of uploaded bytes for this company */
  storageUsedBytes: number
  /** Trial / paid period end (null = open-ended) */
  accessEndsAt: Date | null
  /** The period has ended: staff can still sign in and look, but nothing can be changed */
  readOnly: boolean
  /** The company adopted from the single-company install: its old files are directly in UPLOAD_DIR */
  legacyRootUploads: boolean
  /** AI price adjustment for this company in % on top of the price list (0 = as listed; negative = discount) */
  aiAdjustPct?: number
  /** Most the company may spend on AI in a month, in ₹ (null / missing = no limit) */
  aiMonthlyCapInr?: number | null
}

const storage = new AsyncLocalStorage<TenantContext>()

/** The tenant of this request, or null outside one (platform routes, startup). */
export const maybeTenant = (): TenantContext | null => storage.getStore() ?? null

/** The tenant of this request; throws when there is none (a tenant-only code path reached without one). */
export const currentTenant = (): TenantContext => {
  const t = storage.getStore()
  if (!t) throw new AppError('Company not selected — sign in again', 400, 'TENANT_REQUIRED')
  return t
}

/** Runs fn (and everything it awaits) as the given tenant. */
export const runInTenant = <T>(tenant: TenantContext, fn: () => T): T => storage.run(tenant, fn)

/** What the web app is told about the signed-in company (menus, banners, limits). */
export const companyInfo = () => {
  const t = currentTenant()
  return {
    code: t.slug,
    name: t.name,
    plan: t.plan,
    modules: [...t.modules].sort(),
    disabledFeatures: [...t.disabledFeatures].sort(),
    // Screens of switched-off features: the web app hides them from the menu and refuses to open them
    hiddenPaths: FEATURES.filter(f => t.disabledFeatures.has(f.key)).flatMap(f => f.web),
    maxUsers: t.maxUsers,
    maxMachines: t.maxMachines,
    storageLimitGb: t.storageLimitGb,
    storageUsedBytes: t.storageUsedBytes,
    accessEndsAt: t.accessEndsAt?.toISOString() ?? null,
    readOnly: t.readOnly,
  }
}
