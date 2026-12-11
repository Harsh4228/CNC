// Company lookups for every request: slug → its context (database, modules, limits), cached briefly so a
// suspension, module change or new limit reaches running servers within CACHE_MS without a database read per
// request. The first request of a company in this process also loads its roles & permissions (boot).
import { eq } from 'drizzle-orm'
import { platformDb } from './db'
import { tenants, type TenantStatus } from './schema'
import { effectiveModules } from './modules'
import { effectiveDisabled } from './features'
import { runInTenant, type TenantContext } from './context'
import { AppError } from '@/middleware/errorHandler'

const CACHE_MS = 15_000

export const SLUG_RE = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/
/** Never a company code: used by the platform, or misleading */
export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'cdn', 'demo', 'help', 'login', 'mail', 'mes', 'platform', 'portal',
  'public', 'root', 'signup', 'register', 'socket', 'static', 'status', 'super', 'superadmin', 'support', 'system',
  'test', 'uploads', 'www',
])

/** Database name of a company: cnc_<slug> (dashes become underscores; slugs are unique, so names are too). */
export const dbNameFor = (slug: string) => `cnc_${slug.replace(/-/g, '_')}`

interface Entry {
  at: number
  row: { ctx: TenantContext; status: TenantStatus; accessEndsAt: Date | null } | null
}
const cache = new Map<string, Entry>()

export const normalizeSlug = (raw: unknown) => (typeof raw === 'string' ? raw.trim().toLowerCase() : '')

/** A company row as a context (whatever its status) — the platform uses it to look inside a company's database. */
export const toContext = (t: typeof tenants.$inferSelect & { dbName: string }): TenantContext => ({
  id: t.id, slug: t.slug, name: t.name, dbName: t.dbName, plan: t.plan,
  modules: effectiveModules(t.modules), disabledFeatures: effectiveDisabled(t.disabledFeatures),
  maxUsers: t.maxUsers, maxMachines: t.maxMachines,
  storageLimitGb: t.storageLimitGb ?? null, storageUsedBytes: t.storageUsedBytes ?? 0,
  accessEndsAt: t.accessEndsAt, readOnly: false, legacyRootUploads: t.legacyRootUploads,
  aiAdjustPct: Number(t.aiAdjustPct ?? 0), aiMonthlyCapInr: t.aiMonthlyCapInr == null ? null : Number(t.aiMonthlyCapInr),
})

const load = async (slug: string): Promise<Entry['row']> => {
  const [t] = await platformDb.select().from(tenants).where(eq(tenants.slug, slug)).limit(1)
  if (!t || !t.dbName) return null
  return { status: t.status, accessEndsAt: t.accessEndsAt, ctx: toContext({ ...t, dbName: t.dbName }) }
}

/** A company's context, if it exists and has a database (any status). */
export const findTenant = async (slug: string) => {
  if (!SLUG_RE.test(slug)) return null
  const hit = cache.get(slug)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.row
  const row = await load(slug)
  cache.set(slug, { at: Date.now(), row })
  return row
}

/** Changes made by a super admin apply at once on this server (others pick them up within CACHE_MS). */
export const forgetTenant = (slug: string) => { cache.delete(slug); booted.delete(slug) }

/** Codes the web client acts on (signs out and shows the reason) */
export const TENANT_UNKNOWN = 'TENANT_UNKNOWN'
export const TENANT_INACTIVE = 'TENANT_INACTIVE'

/**
 * The context of a company that may be used right now, or an error saying why not. When its trial / paid period
 * has ended it stays usable read-only: staff sign in and look, changes are refused (tenantMiddleware) and the web
 * app shows a banner — like an expired trial elsewhere, nothing disappears.
 */
export const usableTenant = async (slug: string): Promise<TenantContext> => {
  const t = await findTenant(slug)
  if (!t) throw new AppError('Company code not found — check the code your administrator gave you', 404, TENANT_UNKNOWN)
  if (t.status !== 'ACTIVE') {
    throw new AppError(
      t.status === 'SUSPENDED' ? 'This company account is suspended. Contact support.' : 'This company account is not active yet.',
      403, TENANT_INACTIVE,
    )
  }
  await boot(t.ctx)
  const ended = !!t.accessEndsAt && t.accessEndsAt.getTime() < Date.now()
  return ended ? { ...t.ctx, readOnly: true } : t.ctx
}

// ── Per-company start-up in this process ─────────────────────────────────────

type BootFn = () => Promise<void>
const bootSteps: BootFn[] = []
/** Registers work every company needs once per process before its first request (e.g. loading permissions). */
export const onTenantBoot = (fn: BootFn) => { bootSteps.push(fn) }

const booted = new Map<string, Promise<void>>()
const boot = (ctx: TenantContext) => {
  let p = booted.get(ctx.slug)
  if (!p) {
    p = runInTenant(ctx, async () => { for (const step of bootSteps) await step() })
    // A failed boot (database down) is retried by the next request
    p.catch(() => booted.delete(ctx.slug))
    booted.set(ctx.slug, p)
  }
  return p
}

/** Every company that may be used now (background jobs loop over these). */
export const activeTenants = async (): Promise<TenantContext[]> => {
  const rows = await platformDb.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.status, 'ACTIVE'))
  const out: TenantContext[] = []
  for (const r of rows) {
    try {
      const t = await usableTenant(r.slug)
      if (!t.readOnly) out.push(t)
    } catch { /* not ready: skipped */ }
  }
  return out
}
