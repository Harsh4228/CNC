// Company lifecycle, as the super admin runs it:
//
//   sign-up (public) ─► PENDING ──approve──► PROVISIONING ──► ACTIVE ◄──reactivate── SUSPENDED
//                           │                    │ (error)        └──────suspend──────────┘
//                           └──reject──► REJECTED └──► FAILED (approve again retries)
//
// Approving creates the company's own database, runs every migration, fills in the starting data and its first
// admin login (the one entered at sign-up), then e-mails the company how to sign in. It runs in the background:
// the panel shows PROVISIONING and polls. Every action is written to platform_audit.
import { and, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm'
import { platformDb, maintenanceConnection, closeTenantPool } from './db'
import { tenants, platformAudit, type TenantStatus, type PendingAdmin } from './schema'
import { DEFAULT_MODULES, MODULE_KEYS, CORE_MODULES } from './modules'
import { effectiveDisabled } from './features'
import { SLUG_RE, RESERVED_SLUGS, dbNameFor, forgetTenant, toContext, normalizeSlug } from './registry'
import { migrateTenant } from './migrate'
import { runInTenant } from './context'
import { seedTenant } from './seedTenant'
import { sendMail } from './mailer'
import { removeTenantUploads } from './uploads'
import { companyLink } from './urls'
import { AppError } from '@/middleware/errorHandler'
import { hashPassword, readableTempPassword } from '@/utils/password'
import { env } from '@/config/env'
import { db } from '@/config/database'
import { users, machines, employees, userSessions } from '@/db/schema'
import { setInitialPassword } from '@/modules/auth/accounts'
import { resetMfaForUser } from '@/modules/auth/mfa'
import { disconnectTenant } from '@/sockets'
import crypto from 'crypto'

type TenantRow = typeof tenants.$inferSelect

export const DEFAULT_TRIAL_DAYS = 15

const audit = (action: string, opts: { adminId?: string | null; tenantId?: string | null; details?: unknown; ip?: string | null }) =>
  platformDb.insert(platformAudit).values({
    action, adminId: opts.adminId ?? null, tenantId: opts.tenantId ?? null, details: opts.details ?? null, ip: opts.ip ?? null,
  }).catch(err => console.error('[platform] audit failed:', err))

/** What the panel sees of a company — never the pending admin's password hash. */
const publicRow = (t: TenantRow) => {
  const { pendingAdmin, ...rest } = t
  return {
    ...rest,
    pendingAdmin: pendingAdmin ? { name: pendingAdmin.name, email: pendingAdmin.email, phone: pendingAdmin.phone ?? null } : null,
    modules: [...new Set([...CORE_MODULES, ...rest.modules.filter(m => MODULE_KEYS.has(m))])],
  }
}

const getRow = async (id: string) => {
  const [t] = await platformDb.select().from(tenants).where(eq(tenants.id, id)).limit(1)
  if (!t) throw new AppError('Company not found', 404)
  return t
}

const update = async (id: string, set: Partial<typeof tenants.$inferInsert>) => {
  const [t] = await platformDb.update(tenants).set({ ...set, updatedAt: new Date() }).where(eq(tenants.id, id)).returning()
  forgetTenant(t.slug)
  return t
}

const loginUrl = (slug: string) => companyLink(slug, '/login')

// ── Sign-up (public) ─────────────────────────────────────────────────────────

export const codeProblem = async (raw: string): Promise<string | null> => {
  const slug = normalizeSlug(raw)
  if (!SLUG_RE.test(slug)) return 'Use 3–32 lower-case letters, digits or dashes, starting with a letter'
  if (RESERVED_SLUGS.has(slug)) return 'This code is reserved — choose another'
  const [taken] = await platformDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).limit(1)
  return taken ? 'This company code is already taken' : null
}

export interface SignupInput {
  companyName: string; companyCode: string
  contactName: string; email: string; phone: string
  password: string
  gstNumber?: string | null; address?: string | null; city?: string | null; state?: string | null; country?: string | null
  message?: string | null
  modules?: string[]
}

export const signup = async (input: SignupInput, ip: string | null) => {
  const slug = normalizeSlug(input.companyCode)
  const problem = await codeProblem(slug)
  if (problem) throw new AppError(problem, 409)
  const email = input.email.trim().toLowerCase()
  // One open request per e-mail: a double click or a second attempt does not create a second company
  const [open] = await platformDb.select({ id: tenants.id }).from(tenants)
    .where(and(eq(tenants.contactEmail, email), inArray(tenants.status, ['PENDING', 'PROVISIONING']))).limit(1)
  if (open) throw new AppError('A request with this e-mail is already waiting for approval. We will contact you soon.', 409)

  const pendingAdmin: PendingAdmin = {
    name: input.contactName.trim(), email, phone: input.phone.trim(), passwordHash: await hashPassword(input.password),
  }
  let row: TenantRow
  try {
    [row] = await platformDb.insert(tenants).values({
      slug, name: input.companyName.trim(), status: 'PENDING',
      contactName: input.contactName.trim(), contactEmail: email, contactPhone: input.phone.trim(),
      gstNumber: input.gstNumber?.trim() || null, address: input.address?.trim() || null,
      city: input.city?.trim() || null, state: input.state?.trim() || null, country: input.country?.trim() || 'India',
      message: input.message?.trim() || null,
      modules: input.modules?.length ? cleanModules(input.modules) : DEFAULT_MODULES, pendingAdmin, signupIp: ip,
    }).returning()
  } catch (err) {
    // Unique slug raced by another sign-up
    if ((err as { code?: string }).code === '23505') throw new AppError('This company code is already taken', 409)
    throw err
  }
  await audit('TENANT_SIGNUP', { tenantId: row.id, ip, details: { slug, name: row.name, email } })

  void sendMail({
    to: email,
    subject: `We received your request — ${row.name}`,
    lines: [
      `Hello ${pendingAdmin.name},`,
      `Thank you for signing up ${row.name} (company code: ${slug}).`,
      'Our team will review your request and set up your workspace. You will get an e-mail as soon as it is ready — usually within one working day.',
    ],
  })
  if (env.PLATFORM_NOTIFY_EMAIL) {
    void sendMail({
      to: env.PLATFORM_NOTIFY_EMAIL,
      subject: `New company sign-up: ${row.name} (${slug})`,
      lines: [
        `${row.name} — ${slug}`, `Contact: ${row.contactName}, ${email}, ${row.contactPhone ?? ''}`,
        `City: ${row.city ?? '-'}, ${row.state ?? '-'}`, row.message ? `Message: ${row.message}` : '',
        `Review it in the admin panel: ${env.APP_URL.replace(/\/$/, '')}/platform/companies/${row.id}`,
      ].filter(Boolean),
    })
  }
  return { id: row.id, slug, status: row.status }
}

// ── Reading ──────────────────────────────────────────────────────────────────

export const listTenants = async (filter: { status?: TenantStatus; q?: string }) => {
  const where: SQL[] = []
  if (filter.status) where.push(eq(tenants.status, filter.status))
  if (filter.q?.trim()) {
    const q = `%${filter.q.trim()}%`
    where.push(or(ilike(tenants.name, q), ilike(tenants.slug, q), ilike(tenants.contactEmail, q), ilike(tenants.contactName, q))!)
  }
  const rows = await platformDb.select().from(tenants).where(where.length ? and(...where) : undefined)
    .orderBy(desc(tenants.createdAt)).limit(500)
  return rows.map(publicRow)
}

export const stats = async () => {
  const rows = await platformDb.select({ status: tenants.status, n: count() }).from(tenants).groupBy(tenants.status)
  const byStatus = Object.fromEntries(rows.map(r => [r.status, Number(r.n)])) as Partial<Record<TenantStatus, number>>
  const [ending] = await platformDb.select({ n: count() }).from(tenants)
    .where(and(eq(tenants.status, 'ACTIVE'), sql`${tenants.accessEndsAt} is not null and ${tenants.accessEndsAt} < now() + interval '7 days'`))
  return { byStatus, endingWithin7Days: Number(ending.n), total: rows.reduce((s, r) => s + Number(r.n), 0) }
}

/** Usage inside the company database (counts only — the platform never reads business data). */
const usageOf = async (t: TenantRow) => {
  if (!t.dbName || !['ACTIVE', 'SUSPENDED'].includes(t.status)) return null
  try {
    return await runInTenant(toContext({ ...t, dbName: t.dbName }), async () => {
      const [[u], [m], [last]] = await Promise.all([
        db.select({ n: count() }).from(users).where(and(eq(users.isActive, true), sql`${users.role} <> 'CUSTOMER'`)),
        db.select({ n: count() }).from(machines).where(eq(machines.isActive, true)),
        db.select({ at: sql<Date | null>`max(${userSessions.lastSeenAt})`.mapWith(userSessions.lastSeenAt) }).from(userSessions),
      ])
      return { activeUsers: Number(u.n), activeMachines: Number(m.n), lastActivityAt: last?.at ?? null }
    })
  } catch (err) {
    console.error(`[platform] usage of ${t.slug} unavailable:`, err)
    return null
  }
}

export const getTenant = async (id: string) => {
  const t = await getRow(id)
  const [usage, history] = await Promise.all([
    usageOf(t),
    platformDb.select().from(platformAudit).where(eq(platformAudit.tenantId, id)).orderBy(desc(platformAudit.createdAt)).limit(50),
  ])
  return { ...publicRow(t), usage, history }
}

// ── Approve / provision ──────────────────────────────────────────────────────

export interface PlanInput {
  plan?: string
  modules?: string[]
  /** Features switched off inside the modules (platform/features.ts) */
  disabledFeatures?: string[]
  maxUsers?: number | null
  maxMachines?: number | null
  storageLimitGb?: number | null
  accessEndsAt?: Date | null
}

const cleanModules = (m: string[]) => [...new Set([...CORE_MODULES, ...m.filter(k => MODULE_KEYS.has(k))])]
const cleanFeatures = (f: string[]) => [...effectiveDisabled(f)].sort()

export const approve = async (id: string, plan: PlanInput & { trialDays?: number | null }, actor: { adminId: string; ip: string | null }) => {
  const t = await getRow(id)
  if (!['PENDING', 'FAILED'].includes(t.status)) throw new AppError(`A ${t.status.toLowerCase()} company cannot be approved`, 409)
  if (!t.pendingAdmin) throw new AppError('This request has no admin login to create', 409)
  const accessEndsAt = plan.accessEndsAt !== undefined
    ? plan.accessEndsAt
    : plan.trialDays === null ? null : new Date(Date.now() + (plan.trialDays ?? DEFAULT_TRIAL_DAYS) * 86_400_000)
  const row = await update(id, {
    status: 'PROVISIONING', statusReason: null,
    plan: plan.plan ?? t.plan,
    modules: plan.modules ? cleanModules(plan.modules) : t.modules,
    disabledFeatures: plan.disabledFeatures ? cleanFeatures(plan.disabledFeatures) : t.disabledFeatures,
    maxUsers: plan.maxUsers !== undefined ? plan.maxUsers : t.maxUsers,
    maxMachines: plan.maxMachines !== undefined ? plan.maxMachines : t.maxMachines,
    storageLimitGb: plan.storageLimitGb !== undefined ? plan.storageLimitGb : t.storageLimitGb,
    accessEndsAt,
    dbName: t.dbName ?? dbNameFor(t.slug),
    approvedAt: new Date(), approvedBy: actor.adminId,
  })
  await audit('TENANT_APPROVED', { adminId: actor.adminId, tenantId: id, ip: actor.ip, details: { plan: row.plan, modules: row.modules, maxUsers: row.maxUsers, maxMachines: row.maxMachines, accessEndsAt } })
  void provision(row, actor.adminId)
  return publicRow(row)
}

const createDatabase = async (dbName: string) => {
  const sql = await maintenanceConnection()
  try {
    const [exists] = await sql`select 1 from pg_database where datname = ${dbName}`
    // dbName is cnc_<slug>, checked against SLUG_RE: only [a-z0-9_]
    if (!exists) await sql.unsafe(`CREATE DATABASE "${dbName}"`)
  } finally {
    await sql.end({ timeout: 5 }).catch(() => { /* closed */ })
  }
}

/** Database → migrations → starting data → admin login → ACTIVE, or FAILED with the reason. Re-runnable. */
const provision = async (t: TenantRow, adminId: string | null) => {
  const dbName = t.dbName!
  try {
    if (!/^cnc_[a-z0-9_]+$/.test(dbName)) throw new Error(`Unsafe database name ${dbName}`)
    await createDatabase(dbName)
    await migrateTenant(dbName)
    const pending = t.pendingAdmin!
    const { username } = await runInTenant(toContext({ ...t, dbName }), () => seedTenant(
      { name: t.name, gstNumber: t.gstNumber, address: [t.address, t.city, t.state].filter(Boolean).join(', '), phone: t.contactPhone, email: t.contactEmail },
      pending,
    ))
    await update(t.id, { status: 'ACTIVE', pendingAdmin: null, statusReason: null })
    await audit('TENANT_PROVISIONED', { adminId, tenantId: t.id, details: { dbName, adminUsername: username } })
    void sendMail({
      to: pending.email,
      subject: `Your workspace is ready — ${t.name}`,
      lines: [
        `Hello ${pending.name},`,
        `${t.name} is approved and your workspace is ready.`,
        `Sign in: ${loginUrl(t.slug)}`,
        `Company code: ${t.slug}`,
        `Login: ${pending.email} (or your user ID ${username}) with the password you chose at sign-up.`,
        t.accessEndsAt ? `Your plan runs until ${t.accessEndsAt.toDateString()}.` : '',
        'Start with Admin → Company settings, then add your machines, employees and items.',
      ].filter(Boolean),
    })
  } catch (err) {
    console.error(`[platform] provisioning ${t.slug} failed:`, err)
    await update(t.id, { status: 'FAILED', statusReason: err instanceof Error ? err.message.slice(0, 500) : 'Provisioning failed' })
    await audit('TENANT_PROVISION_FAILED', { adminId, tenantId: t.id, details: { error: String(err).slice(0, 500) } })
  }
}

/** Start-up: a company left in PROVISIONING by a restart is marked FAILED, so it can be approved again. */
export const recoverInterruptedProvisioning = async () => {
  const stuck = await platformDb.update(tenants)
    .set({ status: 'FAILED', statusReason: 'Set-up was interrupted by a server restart — approve again to finish it', updatedAt: new Date() })
    .where(eq(tenants.status, 'PROVISIONING')).returning({ slug: tenants.slug })
  for (const s of stuck) console.warn(`[platform] ${s.slug}: set-up was interrupted — marked FAILED`)
}

// ── Other status changes ─────────────────────────────────────────────────────

export const reject = async (id: string, reason: string, actor: { adminId: string; ip: string | null }) => {
  const t = await getRow(id)
  if (!['PENDING', 'FAILED'].includes(t.status)) throw new AppError('Only a waiting request can be rejected', 409)
  const row = await update(id, { status: 'REJECTED', statusReason: reason, pendingAdmin: null })
  await audit('TENANT_REJECTED', { adminId: actor.adminId, tenantId: id, ip: actor.ip, details: { reason } })
  void sendMail({
    to: t.contactEmail,
    subject: `About your sign-up — ${t.name}`,
    lines: [`Hello ${t.contactName},`, `We could not approve the workspace for ${t.name}.`, reason ? `Reason: ${reason}` : '', 'Reply to this e-mail if you have questions.'].filter(Boolean),
  })
  return publicRow(row)
}

export const suspend = async (id: string, reason: string, actor: { adminId: string; ip: string | null }) => {
  const t = await getRow(id)
  if (t.status !== 'ACTIVE') throw new AppError('Only an active company can be suspended', 409)
  const row = await update(id, { status: 'SUSPENDED', statusReason: reason })
  await disconnectTenant(t.slug)
  await audit('TENANT_SUSPENDED', { adminId: actor.adminId, tenantId: id, ip: actor.ip, details: { reason } })
  return publicRow(row)
}

export const reactivate = async (id: string, actor: { adminId: string; ip: string | null }) => {
  const t = await getRow(id)
  if (t.status !== 'SUSPENDED') throw new AppError('Only a suspended company can be re-activated', 409)
  const row = await update(id, { status: 'ACTIVE', statusReason: null })
  await audit('TENANT_REACTIVATED', { adminId: actor.adminId, tenantId: id, ip: actor.ip })
  return publicRow(row)
}

export interface TenantEdit extends PlanInput {
  name?: string; contactName?: string; contactEmail?: string; contactPhone?: string | null
  gstNumber?: string | null; address?: string | null; city?: string | null; state?: string | null; notes?: string | null
}

export const editTenant = async (id: string, input: TenantEdit, actor: { adminId: string; ip: string | null }) => {
  const before = await getRow(id)
  const set: Partial<typeof tenants.$inferInsert> = {}
  for (const k of ['name', 'contactName', 'contactPhone', 'gstNumber', 'address', 'city', 'state', 'notes', 'plan', 'maxUsers', 'maxMachines', 'storageLimitGb', 'accessEndsAt'] as const) {
    if (input[k] !== undefined) (set as Record<string, unknown>)[k] = input[k]
  }
  if (input.contactEmail !== undefined) set.contactEmail = input.contactEmail.trim().toLowerCase()
  if (input.modules) set.modules = cleanModules(input.modules)
  if (input.disabledFeatures) set.disabledFeatures = cleanFeatures(input.disabledFeatures)
  const row = await update(id, set)
  const changed = Object.fromEntries(Object.keys(set).map(k => [k, { from: (before as Record<string, unknown>)[k], to: (row as Record<string, unknown>)[k] }]))
  await audit('TENANT_UPDATED', { adminId: actor.adminId, tenantId: id, ip: actor.ip, details: changed })
  return publicRow(row)
}

// ── Help a company's admin ───────────────────────────────────────────────────

const activeContext = async (id: string) => {
  const t = await getRow(id)
  if (!t.dbName || !['ACTIVE', 'SUSPENDED'].includes(t.status)) throw new AppError('This company has no workspace yet', 409)
  return { t, ctx: toContext({ ...t, dbName: t.dbName }) }
}

/** The company's Admin logins (to pick whose password to reset). */
export const listCompanyAdmins = async (id: string) => {
  const { ctx } = await activeContext(id)
  return runInTenant(ctx, () => db.select({
    id: users.id, username: users.username, email: users.email, isActive: users.isActive, name: employees.name,
    mfaEnabledAt: users.mfaEnabledAt,
  }).from(users).leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.role, 'ADMIN')))
}

/** A company Admin lost the phone with their authenticator app: two-step sign-in off, sessions ended. */
export const resetCompanyAdminMfa = async (id: string, userId: string, actor: { adminId: string; ip: string | null }) => {
  const { t, ctx } = await activeContext(id)
  await runInTenant(ctx, async () => {
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1)
    if (!u || u.role !== 'ADMIN') throw new AppError('Only an Admin login of this company can be reset here', 400)
    await resetMfaForUser(userId, null, actor.ip)
  })
  await audit('TENANT_ADMIN_MFA_RESET', { adminId: actor.adminId, tenantId: t.id, ip: actor.ip, details: { userId } })
}

/** A one-time password for a company Admin who is locked out (must be changed at next sign-in). */
export const resetCompanyAdminPassword = async (id: string, userId: string, actor: { adminId: string; ip: string | null }) => {
  const { t, ctx } = await activeContext(id)
  const temporary = readableTempPassword()
  await runInTenant(ctx, async () => {
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1)
    if (!u || u.role !== 'ADMIN') throw new AppError('Only an Admin login of this company can be reset here', 400)
    await db.transaction(tx => setInitialPassword(tx, userId, temporary))
  })
  await audit('TENANT_ADMIN_PASSWORD_RESET', { adminId: actor.adminId, tenantId: t.id, ip: actor.ip, details: { userId } })
  return { temporaryPassword: temporary }
}

// ── Delete ───────────────────────────────────────────────────────────────────

/**
 * Removes a company for good: its database, its files and its row. Only a company that is not active (suspend
 * first), and only with its code typed again. The audit history is kept.
 */
export const deleteTenant = async (id: string, confirmCode: string, actor: { adminId: string; ip: string | null }) => {
  const t = await getRow(id)
  if (t.status === 'ACTIVE' || t.status === 'PROVISIONING') throw new AppError('Suspend the company before deleting it', 409)
  if (normalizeSlug(confirmCode) !== t.slug) throw new AppError('Type the company code to confirm', 400)
  if (t.dbName) {
    // An adopted company keeps its original database name: it is never dropped from here
    if (!/^cnc_[a-z0-9_]+$/.test(t.dbName)) {
      throw new AppError(`Database ${t.dbName} was not created by the platform — back it up and drop it by hand first`, 409)
    }
    await disconnectTenant(t.slug)
    await closeTenantPool(t.dbName)
    const sql = await maintenanceConnection()
    try {
      await sql.unsafe(`DROP DATABASE IF EXISTS "${t.dbName}" WITH (FORCE)`)
    } finally {
      await sql.end({ timeout: 5 }).catch(() => { /* closed */ })
    }
  }
  await removeTenantUploads(t.slug)
  await platformDb.delete(tenants).where(eq(tenants.id, id))
  forgetTenant(t.slug)
  await audit('TENANT_DELETED', { adminId: actor.adminId, tenantId: id, ip: actor.ip, details: { slug: t.slug, name: t.name, dbName: t.dbName } })
}
