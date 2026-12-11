// /api/v1/platform — outside every company.
//   /public/*  company sign-up, code check, company name for the sign-in page, TLS check for Caddy (no auth)
//   /auth/*    super admin sign-in
//   the rest   super admin panel (requirePlatformAdmin)
import { Router, type Request, type Response } from 'express'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { z } from 'zod'
import { optGstin } from '@/utils/gstin'
import { desc, eq, sql } from 'drizzle-orm'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { comparePassword, hashPassword } from '@/utils/password'
import { platformDb } from './db'
import { platformAdmins, platformAudit, tenants, TENANT_STATUSES } from './schema'
import { MODULES } from './modules'
import { FEATURES } from './features'
import { publicCompanyBrand, getCompanyBrand, sendLogo, publicPlatformBrand, getPlatformBrand, savePlatformBrand } from './branding'
import { normalizeSlug, findTenant, SLUG_RE } from './registry'
import { requirePlatformAdmin, setPlatformCookie, clearPlatformCookie } from './adminAuth'
import platformDefaultsRoutes from './platformDefaults'
import aiBillingRoutes from './aiBilling'

import { getHelpVideos, saveHelpVideos, VIDEO_KEYS } from '@/modules/admin/firstWeek'
import { subdomainTenant } from './tenantMiddleware'
import * as svc from './tenants.service'
import { recountTenantStorage } from './storage'
import { passwordProblem, assertPasswordAllowed } from '@/utils/passwordPolicy'
import {
  issueAdminMfaToken, readAdminMfaToken, checkAdminSecondFactor, adminMfaStatus, startAdminMfaSetup, enableAdminMfa,
  disableAdminMfa, regenerateAdminRecoveryCodes, resetAdminMfa,
} from './adminMfa'
import { requestAdminReset, checkAdminResetToken, resetAdminPassword, ADMIN_RESET_MESSAGE } from './adminPasswordReset'

const router = Router()
const ip = (req: Request) => req.ip ?? null
const actor = (req: Request) => ({ adminId: req.platformAdmin!.id, ip: ip(req) })

// Strong enough for an account that owns a whole company's data
// Same rule as company passwords (utils/passwordPolicy.ts — NIST 800-63B: length + not common, no composition rules)
const password = z.string().max(256).superRefine((p, ctx) => {
  const problem = passwordProblem(p)
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem })
})
const resetToken = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/, 'This link is not valid')
const text = (max: number) => z.string().trim().max(max)
const optText = (max: number) => z.string().trim().max(max).nullish().transform(v => v || null)
const idParams = z.object({ id: z.string().uuid() })

// ── Public ───────────────────────────────────────────────────────────────────

const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  message: { success: false, message: 'Too many sign-ups from this network — try again in an hour' },
})
const lookupLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  message: { success: false, message: 'Too many requests — wait a minute' },
})

const signupSchema = z.object({
  companyName: text(200).min(2, 'Enter the company name'),
  companyCode: z.string().trim().toLowerCase().regex(SLUG_RE, 'Use 3–32 lower-case letters, digits or dashes, starting with a letter'),
  contactName: text(150).min(2, 'Enter your name'),
  email: z.string().trim().toLowerCase().email('Enter a valid e-mail').max(200),
  phone: text(30).min(6, 'Enter a phone number'),
  password,
  gstNumber: optGstin, address: optText(1000), city: optText(100), state: optText(100), country: optText(100),
  message: optText(2000),
  /** Modules they want (the super admin sees them preselected at approval and decides) */
  modules: z.array(z.string().max(40)).max(50).optional(),
  /** Honeypot: hidden on the form, filled only by bots */
  website: z.string().max(0).optional(),
})

router.post('/public/signup', signupLimiter, validate({ body: signupSchema }), async (req, res, next) => {
  try {
    assertPasswordAllowed(req.body.password, { email: req.body.email, name: req.body.contactName, company: req.body.companyName })
    const result = await svc.signup(req.body, ip(req))
    success(res, result, 'Request received — we will e-mail you when your workspace is ready', 201)
  } catch (err) { next(err) }
})

router.get('/public/check-code', lookupLimiter, validate({ query: z.object({ code: z.string().max(64) }) }), async (req, res, next) => {
  try {
    const problem = await svc.codeProblem(String(req.query.code))
    success(res, { available: !problem, message: problem })
  } catch (err) { next(err) }
})

/** The sign-in page shows "Signing in to <company>" — only for a company that is in use. */
router.get('/public/company', lookupLimiter, async (req, res, next) => {
  try {
    const slug = normalizeSlug(req.query.code) || subdomainTenant(req.hostname)
    const t = slug ? await findTenant(slug) : null
    if (!t || t.status !== 'ACTIVE') throw new AppError('Company code not found', 404, 'TENANT_UNKNOWN')
    success(res, await publicCompanyBrand(t.ctx))
  } catch (err) { next(err) }
})

/** A company's logo (its sign-in page, tablet, portal and screens show it — before and after sign-in). */
router.get('/public/company/logo', async (req, res, next) => {
  try {
    const slug = normalizeSlug(req.query.code) || subdomainTenant(req.hostname)
    const t = slug ? await findTenant(slug) : null
    if (!t || !['ACTIVE', 'SUSPENDED'].includes(t.status)) { res.status(404).end(); return }
    sendLogo(res, (await getCompanyBrand(t.ctx)).logo, !!req.query.v)
  } catch (err) { next(err) }
})

/** The product's own name and logo (home page, sign-up, super admin panel, main sign-in). */
router.get('/public/branding', async (_req, res, next) => {
  try { success(res, await publicPlatformBrand()) } catch (err) { next(err) }
})
router.get('/public/branding/logo', async (req, res, next) => {
  try { sendLogo(res, (await getPlatformBrand()).logo, !!req.query.v) } catch (err) { next(err) }
})

/**
 * Caddy on-demand TLS asks here before getting a certificate for a new subdomain: only real companies get one,
 * so nobody can make the server request certificates for random names.
 */
router.get('/public/tls-check', async (req, res) => {
  const slug = subdomainTenant(String(req.query.domain ?? ''))
  const t = slug ? await findTenant(slug).catch(() => null) : null
  res.status(t && ['ACTIVE', 'SUSPENDED'].includes(t.status) ? 200 : 404).end()
})

router.get('/public/modules', (_req, res) => success(res, MODULES))

// ── Super admin sign-in ──────────────────────────────────────────────────────

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').toLowerCase()}`,
  message: { success: false, message: 'Too many failed sign-ins — try again in 15 minutes' },
})
const DUMMY_HASH = '$2a$12$XD.vMCyATUywp8hsEz9wnunTJhRpWEJ5hiDMpiw5dp7Gu/Jgt94Du'

router.post('/auth/login', adminLoginLimiter,
  validate({ body: z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }) }),
  async (req, res, next) => {
    try {
      const [admin] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.email, req.body.email)).limit(1)
      const ok = await comparePassword(req.body.password, admin?.passwordHash ?? DUMMY_HASH)
      if (!admin || !ok || !admin.isActive) {
        await platformDb.insert(platformAudit).values({ action: 'ADMIN_LOGIN_FAILED', ip: ip(req), details: { email: req.body.email } })
        throw new AppError('Wrong e-mail or password', 401)
      }
      // Two-step sign-in on: no session until the code is right
      if (admin.mfaEnabledAt) {
        success(res, { mfaRequired: true, mfaToken: issueAdminMfaToken(admin.id) }, 'Enter the code from your authenticator app')
        return
      }
      await finishAdminLogin(res, admin, ip(req))
    } catch (err) { next(err) }
  })

const finishAdminLogin = async (res: Response, admin: typeof platformAdmins.$inferSelect, from: string | null) => {
  await platformDb.update(platformAdmins).set({ lastLoginAt: new Date() }).where(eq(platformAdmins.id, admin.id))
  await platformDb.insert(platformAudit).values({ action: 'ADMIN_LOGIN', adminId: admin.id, ip: from })
  setPlatformCookie(res, admin)
  success(res, { id: admin.id, email: admin.email, name: admin.name })
}

const mfaCode = z.string().trim().min(6, 'Enter the code').max(20)
const mfaStepLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  message: { success: false, message: 'Too many wrong codes — wait 15 minutes and sign in again' },
})

router.post('/auth/login/mfa', mfaStepLimiter, validate({ body: z.object({ mfaToken: z.string().min(20).max(2048), code: mfaCode }) }),
  async (req, res, next) => {
    try {
      const adminId = readAdminMfaToken(req.body.mfaToken)
      const [admin] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.id, adminId)).limit(1)
      if (!admin || !admin.isActive) throw new AppError('Wrong e-mail or password', 401)
      if (!(await checkAdminSecondFactor(admin.id, req.body.code, ip(req)))) {
        await platformDb.insert(platformAudit).values({ action: 'ADMIN_LOGIN_FAILED', adminId: admin.id, ip: ip(req), details: { reason: 'WRONG_CODE' } })
        throw new AppError('That code is not right — use the newest code from your app, or a recovery code', 401, 'MFA_INVALID')
      }
      await finishAdminLogin(res, admin, ip(req))
    } catch (err) { next(err) }
  })

const adminResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').toLowerCase()}`,
  message: { success: false, message: 'Too many requests — wait 15 minutes and try again' },
})

router.post('/auth/forgot-password', adminResetLimiter, validate({ body: z.object({ email: z.string().trim().max(200) }) }),
  async (req, res, next) => {
    try {
      await requestAdminReset(req.body.email, ip(req))
      success(res, null, ADMIN_RESET_MESSAGE)
    } catch (err) { next(err) }
  })
router.get('/auth/reset-password', lookupLimiter, validate({ query: z.object({ token: resetToken }) }), async (req, res, next) => {
  try { success(res, { valid: await checkAdminResetToken(String(req.query.token)) }) } catch (err) { next(err) }
})
router.post('/auth/reset-password', adminLoginLimiter, validate({ body: z.object({ token: resetToken, newPassword: password }) }),
  async (req, res, next) => {
    try {
      await resetAdminPassword(req.body.token, req.body.newPassword, ip(req))
      success(res, null, 'Password set — sign in with your new password')
    } catch (err) { next(err) }
  })

router.post('/auth/logout', (_req, res) => {
  clearPlatformCookie(res)
  success(res, null, 'Signed out')
})

// Everything below: signed-in super admins only
router.use(requirePlatformAdmin)

router.get('/auth/me', (req, res) => success(res, req.platformAdmin))

// Two-step sign-in of the signed-in super admin
router.get('/auth/mfa', async (req, res, next) => { try { success(res, await adminMfaStatus(req.platformAdmin!.id)) } catch (err) { next(err) } })
router.post('/auth/mfa/setup', async (req, res, next) => { try { success(res, await startAdminMfaSetup(req.platformAdmin!.id)) } catch (err) { next(err) } })
router.post('/auth/mfa/enable', mfaStepLimiter, validate({ body: z.object({ code: mfaCode }) }), async (req, res, next) => {
  try { success(res, await enableAdminMfa(req.platformAdmin!.id, req.body.code, ip(req)), 'Two-step sign-in is on') } catch (err) { next(err) }
})
router.post('/auth/mfa/disable', validate({ body: z.object({ password: z.string().min(1).max(200) }) }), async (req, res, next) => {
  try { await disableAdminMfa(req.platformAdmin!.id, req.body.password, ip(req)); success(res, null, 'Two-step sign-in is off') } catch (err) { next(err) }
})
router.post('/auth/mfa/recovery-codes', validate({ body: z.object({ password: z.string().min(1).max(200) }) }), async (req, res, next) => {
  try { success(res, await regenerateAdminRecoveryCodes(req.platformAdmin!.id, req.body.password, ip(req)), 'New recovery codes') } catch (err) { next(err) }
})

router.post('/auth/change-password',
  validate({ body: z.object({ currentPassword: z.string().max(200), newPassword: password }) }),
  async (req, res, next) => {
    try {
      const [admin] = await platformDb.select().from(platformAdmins).where(eq(platformAdmins.id, req.platformAdmin!.id)).limit(1)
      if (!(await comparePassword(req.body.currentPassword, admin.passwordHash))) throw new AppError('Current password is wrong', 400)
      if (req.body.currentPassword === req.body.newPassword) throw new AppError('Choose a password different from the current one', 400)
      assertPasswordAllowed(req.body.newPassword, { email: admin.email, name: admin.name })
      const [updated] = await platformDb.update(platformAdmins)
        .set({ passwordHash: await hashPassword(req.body.newPassword), tokenVersion: admin.tokenVersion + 1 })
        .where(eq(platformAdmins.id, admin.id)).returning()
      await platformDb.insert(platformAudit).values({ action: 'ADMIN_PASSWORD_CHANGED', adminId: admin.id, ip: ip(req) })
      // Other browsers are signed out (tokenVersion); this one continues
      setPlatformCookie(res, updated)
      success(res, null, 'Password changed')
    } catch (err) { next(err) }
  })

// ── Companies ────────────────────────────────────────────────────────────────

router.get('/modules', (_req, res) => success(res, MODULES))

// Defaults for every company and the shared WhatsApp sender (Super admin → Platform settings)
router.use('/settings', platformDefaultsRoutes)

// AI billing: the price list, the ₹ rate, each company's adjustment and monthly budget, and the month's usage and income
router.use('/ai', aiBillingRoutes)

// The product's brand (Super admins → Branding)
router.put('/branding', validate({ body: z.object({
  name: text(80).min(2, 'Enter the product name'),
  tagline: optText(160).optional(),
  /** data:image/...;base64 — null removes the logo, absent keeps it */
  logo: z.string().max(1_500_000).nullable().optional(),
}) }), async (req, res, next) => {
  try {
    const brand = await savePlatformBrand(req.body)
    await platformDb.insert(platformAudit).values({ action: 'PLATFORM_BRANDING_CHANGED', adminId: req.platformAdmin!.id, ip: ip(req), details: { name: brand.name, logo: !!brand.logoUrl } })
    success(res, brand, 'Branding saved')
  } catch (err) { next(err) }
})
// Help videos on the onboarding checklists (Super admin → Branding): one https link per step, same for every company
router.get('/help-videos', async (_req, res, next) => {
  try { success(res, { videos: await getHelpVideos(), keys: VIDEO_KEYS }) } catch (err) { next(err) }
})
router.put('/help-videos', validate({ body: z.object({
  videos: z.record(z.enum(VIDEO_KEYS), z.string().trim().max(500).url('Enter a full link, e.g. https://youtu.be/…').refine(u => u.startsWith('https://'), 'Use an https:// link').or(z.literal(''))),
}) }), async (req, res, next) => {
  try {
    const clean = Object.fromEntries(Object.entries(req.body.videos as Record<string, string>).filter(([, v]) => v))
    const saved = await saveHelpVideos(clean)
    await platformDb.insert(platformAudit).values({ action: 'PLATFORM_HELP_VIDEOS_CHANGED', adminId: req.platformAdmin!.id, ip: ip(req), details: { steps: Object.keys(clean) } })
    success(res, { videos: saved, keys: VIDEO_KEYS }, 'Help videos saved')
  } catch (err) { next(err) }
})
/** Features inside modules, grouped by module, for the company page (paths are internal — not sent) */
router.get('/features', (_req, res) => success(res, FEATURES.map(({ key, module, label, required }) => ({ key, module, label, required: !!required }))))
router.get('/stats', async (_req, res, next) => { try { success(res, await svc.stats()) } catch (err) { next(err) } })

router.get('/tenants',
  validate({ query: z.object({ status: z.enum(TENANT_STATUSES).optional(), q: z.string().max(100).optional() }) }),
  async (req, res, next) => {
    try { success(res, await svc.listTenants(req.query as { status?: typeof TENANT_STATUSES[number]; q?: string })) } catch (err) { next(err) }
  })

router.get('/tenants/:id', validate({ params: idParams }), async (req, res, next) => {
  try { success(res, await svc.getTenant(req.params.id)) } catch (err) { next(err) }
})

const limit = z.number().int().min(1).max(100_000).nullable()
const planFields = {
  plan: text(50).min(1).optional(),
  modules: z.array(z.string().max(40)).max(50).optional(),
  disabledFeatures: z.array(z.string().max(60)).max(200).optional(),
  maxUsers: limit.optional(),
  maxMachines: limit.optional(),
  storageLimitGb: limit.optional(),
  accessEndsAt: z.coerce.date().nullable().optional(),
}

router.post('/tenants/:id/approve',
  validate({ params: idParams, body: z.object({ ...planFields, trialDays: z.number().int().min(1).max(3650).nullable().optional() }) }),
  async (req, res, next) => {
    try { success(res, await svc.approve(req.params.id, req.body, actor(req)), 'Approved — setting up the workspace', 202) } catch (err) { next(err) }
  })

router.post('/tenants/:id/reject', validate({ params: idParams, body: z.object({ reason: text(1000) }) }), async (req, res, next) => {
  try { success(res, await svc.reject(req.params.id, req.body.reason, actor(req)), 'Request rejected') } catch (err) { next(err) }
})

router.post('/tenants/:id/suspend', validate({ params: idParams, body: z.object({ reason: text(1000).min(1, 'Give a reason') }) }), async (req, res, next) => {
  try { success(res, await svc.suspend(req.params.id, req.body.reason, actor(req)), 'Company suspended') } catch (err) { next(err) }
})

router.post('/tenants/:id/reactivate', validate({ params: idParams }), async (req, res, next) => {
  try { success(res, await svc.reactivate(req.params.id, actor(req)), 'Company re-activated') } catch (err) { next(err) }
})

router.patch('/tenants/:id', validate({
  params: idParams,
  body: z.object({
    ...planFields,
    name: text(200).min(2).optional(), contactName: text(150).min(2).optional(),
    contactEmail: z.string().trim().email().max(200).optional(), contactPhone: optText(30).optional(),
    gstNumber: optGstin.optional(), address: optText(1000).optional(), city: optText(100).optional(),
    state: optText(100).optional(), notes: optText(5000).optional(),
  }),
}), async (req, res, next) => {
  try { success(res, await svc.editTenant(req.params.id, req.body, actor(req)), 'Saved') } catch (err) { next(err) }
})

/** Recount the company's stored files from disk (older files, files changed outside the app) */
router.post('/tenants/:id/recount-storage', validate({ params: idParams }), async (req, res, next) => {
  try {
    const bytes = await recountTenantStorage(req.params.id)
    if (bytes == null) throw new AppError('Company not found', 404)
    success(res, { storageUsedBytes: bytes }, 'Storage recounted')
  } catch (err) { next(err) }
})

router.get('/tenants/:id/admins', validate({ params: idParams }), async (req, res, next) => {
  try { success(res, await svc.listCompanyAdmins(req.params.id)) } catch (err) { next(err) }
})

router.post('/tenants/:id/admins/mfa-reset',
  validate({ params: idParams, body: z.object({ userId: z.string().uuid() }) }),
  async (req, res, next) => {
    try { await svc.resetCompanyAdminMfa(req.params.id, req.body.userId, actor(req)); success(res, null, 'Two-step sign-in reset') } catch (err) { next(err) }
  })

router.post('/tenants/:id/admins/reset-password',
  validate({ params: idParams, body: z.object({ userId: z.string().uuid() }) }),
  async (req, res, next) => {
    try { success(res, await svc.resetCompanyAdminPassword(req.params.id, req.body.userId, actor(req)), 'Temporary password created') } catch (err) { next(err) }
  })

router.delete('/tenants/:id', validate({ params: idParams, body: z.object({ confirmCode: z.string().max(64) }) }), async (req, res, next) => {
  try {
    await svc.deleteTenant(req.params.id, req.body.confirmCode, actor(req))
    success(res, null, 'Company deleted')
  } catch (err) { next(err) }
})

router.get('/audit', validate({ query: z.object({ tenantId: z.string().uuid().optional() }) }), async (req, res, next) => {
  try {
    const rows = await platformDb.select({
      id: platformAudit.id, action: platformAudit.action, details: platformAudit.details, ip: platformAudit.ip,
      createdAt: platformAudit.createdAt, tenantId: platformAudit.tenantId, tenantName: tenants.name,
      adminName: platformAdmins.name,
    }).from(platformAudit)
      .leftJoin(tenants, eq(platformAudit.tenantId, tenants.id))
      .leftJoin(platformAdmins, eq(platformAudit.adminId, platformAdmins.id))
      .where(req.query.tenantId ? eq(platformAudit.tenantId, String(req.query.tenantId)) : undefined)
      .orderBy(desc(platformAudit.createdAt)).limit(300)
    success(res, rows)
  } catch (err) { next(err) }
})

// ── Super admins ─────────────────────────────────────────────────────────────

router.get('/admins', async (_req, res, next) => {
  try {
    success(res, await platformDb.select({
      id: platformAdmins.id, email: platformAdmins.email, name: platformAdmins.name, isActive: platformAdmins.isActive,
      lastLoginAt: platformAdmins.lastLoginAt, createdAt: platformAdmins.createdAt, mfaEnabledAt: platformAdmins.mfaEnabledAt,
    }).from(platformAdmins).orderBy(platformAdmins.name))
  } catch (err) { next(err) }
})

router.post('/admins', validate({ body: z.object({ email: z.string().trim().toLowerCase().email().max(200), name: text(150).min(2), password }) }),
  async (req, res, next) => {
    try {
      const [exists] = await platformDb.select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, req.body.email)).limit(1)
      if (exists) throw new AppError('A super admin with this e-mail exists', 409)
      const [a] = await platformDb.insert(platformAdmins)
        .values({ email: req.body.email, name: req.body.name, passwordHash: await hashPassword(req.body.password) })
        .returning({ id: platformAdmins.id, email: platformAdmins.email, name: platformAdmins.name })
      await platformDb.insert(platformAudit).values({ action: 'ADMIN_CREATED', adminId: req.platformAdmin!.id, ip: ip(req), details: { email: a.email } })
      success(res, a, 'Super admin added', 201)
    } catch (err) { next(err) }
  })

router.post('/admins/:id/mfa-reset', validate({ params: idParams }), async (req, res, next) => {
  try { await resetAdminMfa(req.params.id, req.platformAdmin!.id, ip(req)); success(res, null, 'Two-step sign-in reset — they set it up again at their next sign-in') } catch (err) { next(err) }
})

router.patch('/admins/:id', validate({ params: idParams, body: z.object({ isActive: z.boolean() }) }), async (req, res, next) => {
  try {
    // You stay active yourself, so there is always at least one super admin
    if (req.params.id === req.platformAdmin!.id) throw new AppError('You cannot deactivate yourself', 400)
    const [a] = await platformDb.update(platformAdmins)
      .set({ isActive: req.body.isActive, ...(req.body.isActive ? {} : { tokenVersion: sql`${platformAdmins.tokenVersion} + 1` }) })
      .where(eq(platformAdmins.id, req.params.id)).returning({ id: platformAdmins.id })
    if (!a) throw new AppError('Super admin not found', 404)
    await platformDb.insert(platformAudit).values({ action: req.body.isActive ? 'ADMIN_ACTIVATED' : 'ADMIN_DEACTIVATED', adminId: req.platformAdmin!.id, ip: ip(req), details: { id: a.id } })
    success(res, null, 'Saved')
  } catch (err) { next(err) }
})

export default router
