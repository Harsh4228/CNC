// Run: bun test tests/auth-audit.test.ts   (from apps/api)
//
// Pure unit tests from the auth / security audit. NO database, NO network, NO server:
// `@/config/database` is replaced by an in-memory fake whose every query resolves to `fake.rows`.
// Tests named "BUG:" encode the behaviour the code SHOULD have; they fail on purpose until the defect is fixed.
import { test as bunTest, expect, describe, mock, beforeEach as bunBeforeEach, afterAll, spyOn } from 'bun:test'
import jwt from 'jsonwebtoken'

// ── Fake DB (must be registered before any module that imports it) ──────────────
const fake: { rows: unknown[] } = { rows: [] }
const chain: any = new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === 'then') return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(fake.rows).then(res, rej)
    return () => chain
  },
  apply() { return chain },
})
mock.module('../src/config/database.ts', () => ({ db: chain }))

const silence = spyOn(console, 'error').mockImplementation(() => {})
const silenceLog = spyOn(console, 'log').mockImplementation(() => {})
afterAll(() => { silence.mockRestore(); silenceLog.mockRestore() })

const { env } = await import('../src/config/env')
const validators = await import('../src/modules/auth/auth.validation')
const { validate } = await import('../src/middleware/validate')
const { errorHandler, AppError } = await import('../src/middleware/errorHandler')
const { durationMs, tokenExpiresAt, generateAccessToken, verifyAccessToken } = await import('../src/utils/jwt')
const { readSessionCookie } = await import('../src/modules/auth/sessionCookie')
const { sessionIdOf, forgetUser } = await import('../src/modules/auth/session')
const { authenticate, PASSWORD_CHANGE_REQUIRED } = await import('../src/middleware/auth')
const { requirePermission, requireInternal } = await import('../src/middleware/rbac')
const access = await import('../src/modules/access/rolePermissions')
const { PRIVILEGED_PERMISSIONS, ALL_PERMISSIONS, PERMISSION_KEYS } = await import('../src/modules/access/permissions')
const { upload, NC_EXTENSIONS } = await import('../src/middleware/upload')
const { startAiJob, getAiJob, resetAiJobsForTests, userFacingAiError } = await import('../src/services/aiJobs')
const { hashPassword, comparePassword } = await import('../src/utils/password')
const portalService = await import('../src/modules/portal/portalAccess')
const { resolveActor } = await import('../src/modules/shopfloor/actor')
const multer = (await import('multer')).default
const { runInTenant } = await import('../src/platform/context')
const { claimPiece, releasePieces, assertPiecesFree } = await import('../src/modules/shopfloor/pieceClaims')
const { MODULES } = await import('../src/platform/modules')

// Every test runs as one company that has every module (the code under test reads the company from context)
const TEST_TENANT = {
  id: '00000000-0000-4000-8000-000000000000', slug: 'test', name: 'Test Co', dbName: 'cnc_test', plan: 'TEST',
  modules: new Set(MODULES.map(m => m.key)), disabledFeatures: new Set<string>(), maxUsers: null, maxMachines: null, accessEndsAt: null, readOnly: false,
  legacyRootUploads: false,
}
const test = (name: string, fn: () => unknown) => bunTest(name, () => runInTenant(TEST_TENANT, fn) as any)
const beforeEach = (fn: () => unknown) => bunBeforeEach(() => runInTenant(TEST_TENANT, fn) as any)

// ── Helpers ─────────────────────────────────────────────────────────────────────
type MockRes = { statusCode: number; body: any; status: (c: number) => MockRes; json: (b: unknown) => MockRes }
const mockRes = (): MockRes => {
  const r: MockRes = {
    statusCode: 200, body: undefined,
    status(c) { r.statusCode = c; return r },
    json(b) { r.body = b; return r },
  }
  return r
}
const req = (over: Record<string, unknown> = {}) => ({ headers: {}, originalUrl: '/api/v1/master/customers', body: {}, query: {}, params: {}, ...over }) as any

/** Runs a middleware; resolves with whether next() was called (and with what). */
const run = async (mw: any, rq: any) => {
  const res = mockRes()
  let nextCalled = false
  let nextArg: unknown
  await mw(rq, res, (arg?: unknown) => { nextCalled = true; nextArg = arg })
  return { res, nextCalled, nextArg }
}

const sign = (payload: object, opts: jwt.SignOptions = {}) => jwt.sign({ tid: 'test', ...payload }, env.JWT_SECRET, { expiresIn: '5m', audience: 'tenant', ...opts })
const uuidA = '11111111-1111-4111-8111-111111111111'
const uuidB = '22222222-2222-4222-8222-222222222222'

beforeEach(() => { fake.rows = [] })

// ═════════════════════════════════════════════════════════════════════════════
describe('auth validators', () => {
  test('loginSchema: username or legacy email required, trimmed, mapped to `login`', () => {
    expect(validators.loginSchema.safeParse({ password: 'x' }).success).toBe(false)
    expect(validators.loginSchema.safeParse({ username: '   ', password: 'x' }).success).toBe(false)
    const a = validators.loginSchema.parse({ username: '  opi123456 ', password: 'pw' })
    expect(a).toEqual({ login: 'opi123456', password: 'pw', sharedDevice: undefined })
    const b = validators.loginSchema.parse({ email: 'a@b.co', password: 'pw', sharedDevice: true })
    expect(b.login).toBe('a@b.co')
    expect(b.sharedDevice).toBe(true)
    // password must be a non-empty string ≤ 128
    expect(validators.loginSchema.safeParse({ username: 'u', password: '' }).success).toBe(false)
    expect(validators.loginSchema.safeParse({ username: 'u', password: 'x'.repeat(129) }).success).toBe(false)
    expect(validators.loginSchema.safeParse({ username: ['u'], password: 'x' }).success).toBe(false)
  })

  test('password rules: min 8, max 128; change must differ', () => {
    expect(validators.newPasswordRule.safeParse('1234567').success).toBe(false)
    expect(validators.newPasswordRule.safeParse('lathe runs').success).toBe(true)
    // Common passwords and keyboard runs are refused even at the right length (utils/passwordPolicy.ts)
    expect(validators.newPasswordRule.safeParse('12345678').success).toBe(false)
    expect(validators.newPasswordRule.safeParse('Admin@123').success).toBe(false)
    expect(validators.newPasswordRule.safeParse('x'.repeat(129)).success).toBe(false)
    expect(validators.changePasswordSchema.safeParse({ currentPassword: 'mill shift 7', newPassword: 'mill shift 7' }).success).toBe(false)
    expect(validators.changePasswordSchema.safeParse({ currentPassword: 'mill shift 7', newPassword: 'mill shift 8' }).success).toBe(true)
    expect(validators.setInitialPasswordSchema.safeParse({ newPassword: 'short' }).success).toBe(false)
  })

  test('user create / update schemas strip mass-assignment fields', () => {
    const c = validators.createUserSchema.parse({
      newEmployee: { name: 'Asha Patel', phone: '98765 43210' }, email: ' A@B.CO ', password: 'mill shift 7', role: 'QUALITY',
      passwordHash: 'x', isActive: false, mustChangePassword: false,
    })
    expect(c).toMatchObject({ newEmployee: { name: 'Asha Patel', phone: '9876543210' }, email: 'a@b.co', password: 'mill shift 7', role: 'QUALITY' })
    for (const k of ['passwordHash', 'isActive', 'mustChangePassword']) expect(c).not.toHaveProperty(k)
    // the person must be named: a login for nobody is refused
    expect(validators.createUserSchema.safeParse({ email: 'a@b.co', password: 'mill shift 7', role: 'QUALITY' }).success).toBe(false)
    const u = validators.updateUserSchema.parse({ role: 'ADMIN', email: 'evil@x.co', passwordHash: 'x', mustChangePassword: false, isActive: 'false' })
    expect(u).toEqual({ role: 'ADMIN', isActive: false })
    expect(validators.userIdParams.safeParse({ id: 'not-a-uuid' }).success).toBe(false)
    expect(validators.sessionBodySchema.parse({ refreshToken: 'ignored', other: 1 })).toEqual({ refreshToken: 'ignored' })
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('validate middleware', () => {
  test('replaces request parts with parsed data (unknown keys stripped) and answers 422 on failure', async () => {
    const mw = validate({ params: validators.userIdParams, body: validators.updateUserSchema })
    const ok = await run(mw, req({ params: { id: uuidA }, body: { role: 'QUALITY', passwordHash: 'x' } }))
    expect(ok.nextCalled).toBe(true)
    const bad = await run(mw, req({ params: { id: '1 OR 1=1' }, body: {} }))
    expect(bad.nextCalled).toBe(false)
    expect(bad.res.statusCode).toBe(422)
    expect(bad.res.body.message).toBe('Invalid path parameters')
    expect(bad.res.body.errors[0].field).toBe('id')
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('token helpers', () => {
  test('durationMs parses the env duration formats and falls back on garbage', () => {
    expect(durationMs('15m', 1)).toBe(15 * 60_000)
    expect(durationMs('7d', 1)).toBe(7 * 86_400_000)
    expect(durationMs('12h', 1)).toBe(12 * 3_600_000)
    expect(durationMs('45', 1)).toBe(45_000)
    expect(durationMs(' 500ms ', 1)).toBe(500)
    expect(durationMs('1w', 42)).toBe(42)
    expect(durationMs('', 42)).toBe(42)
  })

  test('access token round-trip; expiry reported in ms', () => {
    const t = generateAccessToken({ userId: uuidA, email: null, role: 'OPERATOR', sid: uuidB })
    const p = verifyAccessToken(t)
    expect(p.userId).toBe(uuidA)
    expect(p.sid).toBe(uuidB)
    expect(Math.abs(tokenExpiresAt(t) - (Date.now() + durationMs(env.JWT_EXPIRES_IN, 0)))).toBeLessThan(5_000)
    expect(tokenExpiresAt('garbage')).toBe(0)
    // alg "none" / wrong secret are rejected
    const none = jwt.sign({ userId: uuidA, role: 'ADMIN' }, '', { algorithm: 'none' } as jwt.SignOptions)
    expect(() => verifyAccessToken(none)).toThrow()
    expect(() => verifyAccessToken(jwt.sign({ userId: uuidA, role: 'ADMIN' }, 'x'.repeat(40)))).toThrow()
  })

  test('readSessionCookie finds the session cookie among others, decodes it, tolerates junk', () => {
    expect(readSessionCookie(req({ headers: {} }))).toBeNull()
    expect(readSessionCookie(req({ headers: { cookie: 'a=1; cnc_session=test%3Aabc%2Edef; b=2' } }))).toBe('abc.def')
    // Another company's session cookie (or one from before companies) is not this company's session
    expect(readSessionCookie(req({ headers: { cookie: 'cnc_session=other%3Aabc.def' } }))).toBeNull()
    expect(readSessionCookie(req({ headers: { cookie: 'cnc_session=abc.def' } }))).toBeNull()
    expect(readSessionCookie(req({ headers: { cookie: 'xcnc_session=nope' } }))).toBeNull()
    expect(readSessionCookie(req({ headers: { cookie: 'cnc_session=%E0%A4%A' } }))).toBeNull()
  })

  test('sessionIdOf only accepts "<uuid>.<secret>"', () => {
    expect(sessionIdOf(`${uuidA}.secret`)).toBe(uuidA)
    expect(sessionIdOf(`${uuidA}`)).toBe(uuidA) // id without secret: hash comparison then fails (REUSE path)
    expect(sessionIdOf('not-a-uuid.secret')).toBeNull()
    expect(sessionIdOf("' OR 1=1 --.x")).toBeNull()
    expect(sessionIdOf(null)).toBeNull()
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('authenticate middleware (session checks served by the fake DB)', () => {
  const liveRow = (over: Record<string, unknown> = {}) => ({
    userId: uuidA, revokedAt: null, revokedReason: null, expiresAt: new Date(Date.now() + 86_400_000),
    isActive: true, role: 'OPERATOR', mustChangePassword: false, ...over,
  })
  const bearer = (t: string, url = '/api/v1/master/customers') => req({ headers: { authorization: `Bearer ${t}` }, originalUrl: url })
  beforeEach(() => forgetUser(uuidA))

  test('missing / malformed / expired tokens → 401 with the code the web client acts on', async () => {
    let r = await run(authenticate, req())
    expect([r.res.statusCode, r.res.body.code]).toEqual([401, 'TOKEN_MISSING'])
    r = await run(authenticate, req({ headers: { authorization: 'Basic abc' } }))
    expect(r.res.body.code).toBe('TOKEN_MISSING')
    r = await run(authenticate, bearer('abc.def.ghi'))
    expect(r.res.body.code).toBe('TOKEN_INVALID')
    r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: uuidB }, { expiresIn: -10 })))
    expect(r.res.body.code).toBe('TOKEN_EXPIRED')
  })

  test('staff token without a session id is refused', async () => {
    const r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'ADMIN' })))
    expect([r.res.statusCode, r.res.body.code, r.nextCalled]).toEqual([401, 'TOKEN_INVALID', false])
  })

  test('live session with matching role → next(); role changed → TOKEN_STALE; revoked → SESSION_REVOKED; timed out → SESSION_EXPIRED', async () => {
    const sid1 = crypto.randomUUID(), sid2 = crypto.randomUUID(), sid3 = crypto.randomUUID(), sid4 = crypto.randomUUID()
    fake.rows = [liveRow()]
    let r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: sid1 })))
    expect(r.nextCalled).toBe(true)

    fake.rows = [liveRow({ role: 'MANAGER' })]
    r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: sid2 })))
    expect([r.res.statusCode, r.res.body.code]).toEqual([401, 'TOKEN_STALE'])

    fake.rows = [liveRow({ revokedAt: new Date(), revokedReason: 'DEACTIVATED', isActive: false })]
    r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: sid3 })))
    expect(r.res.body.code).toBe('SESSION_REVOKED')

    fake.rows = [liveRow({ revokedAt: new Date(), revokedReason: 'IDLE' })]
    r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: sid4 })))
    expect(r.res.body.code).toBe('SESSION_EXPIRED')

    fake.rows = [] // unknown session
    r = await run(authenticate, bearer(sign({ userId: uuidA, role: 'OPERATOR', sid: crypto.randomUUID() })))
    expect(r.res.body.code).toBe('SESSION_REVOKED')
  })

  test('initial password: only /auth/me, change-password, set-initial-password, logout pass', async () => {
    fake.rows = [liveRow({ role: 'MANAGER', mustChangePassword: true })]
    const t = sign({ userId: uuidA, role: 'MANAGER', sid: crypto.randomUUID(), mustChangePassword: true })
    let r = await run(authenticate, bearer(t, '/api/v1/master/customers'))
    expect([r.res.statusCode, r.res.body.message]).toEqual([403, PASSWORD_CHANGE_REQUIRED])
    r = await run(authenticate, bearer(t, '/api/v1/auth/me?x=1'))
    expect(r.nextCalled).toBe(true)
    r = await run(authenticate, bearer(t, '/api/v1/auth/set-initial-password'))
    expect(r.nextCalled).toBe(true)
    r = await run(authenticate, bearer(t, '/api/v1/auth/sessions'))
    expect(r.res.statusCode).toBe(403)
  })

  // Operators sign in on the tablet with a PIN and never use a password: HR's "change at first login" flag must
  // not lock them out of the shop floor
  test('an operator flagged for a password change is not blocked', async () => {
    fake.rows = [liveRow({ role: 'OPERATOR', mustChangePassword: true })]
    const t = sign({ userId: uuidA, role: 'OPERATOR', sid: crypto.randomUUID(), mustChangePassword: false })
    const r = await run(authenticate, bearer(t, '/api/v1/shopfloor/my-tasks'))
    expect(r.nextCalled).toBe(true)
  })

  // Audit finding: `portal: true` skips EVERY session check (revocation, deactivation, role-stale) whatever the
  // role claim says. Only /portal/auth issues such tokens and always with role CUSTOMER, so a token carrying
  // portal:true with a staff role can only be forged — but then it is a non-revocable ADMIN token (8 h+).
  test('BUG: a portal-flagged token must not carry a staff role past authenticate()', async () => {
    const forged = sign({ userId: uuidA, role: 'ADMIN', portal: true })
    const r = await run(authenticate, bearer(forged, '/api/v1/admin/users'))
    expect(r.nextCalled).toBe(false)
    expect(r.res.body.code).toBe('TOKEN_INVALID')
  })

  test('portal (CUSTOMER) token: accepted while its portal access exists, refused once it is gone / expired', async () => {
    const live = crypto.randomUUID(), gone = crypto.randomUUID(), expired = crypto.randomUUID()
    fake.rows = [{ customerId: uuidB, expiresAt: new Date(Date.now() + 86_400_000) }]
    let r = await run(authenticate, bearer(sign({ userId: live, role: 'CUSTOMER', customerId: uuidB, portal: true }), '/api/v1/portal/orders'))
    expect(r.nextCalled).toBe(true)
    fake.rows = []
    r = await run(authenticate, bearer(sign({ userId: gone, role: 'CUSTOMER', customerId: uuidB, portal: true }), '/api/v1/portal/orders'))
    expect([r.res.statusCode, r.res.body.code]).toEqual([401, 'SESSION_REVOKED'])
    fake.rows = [{ customerId: uuidB, expiresAt: new Date(Date.now() - 1000) }]
    r = await run(authenticate, bearer(sign({ userId: expired, role: 'CUSTOMER', customerId: uuidB, portal: true }), '/api/v1/portal/orders'))
    expect(r.nextCalled).toBe(false)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('RBAC / role guard rails (grants loaded from the fake DB)', () => {
  const grants = [
    { roleCode: 'OPERATOR', permission: 'shopfloor.operate' },
    { roleCode: 'OPERATOR', permission: 'shopfloor.view' },
    { roleCode: 'HR', permission: 'hr.employees' },
    { roleCode: 'HR', permission: 'hr.view' },
    { roleCode: 'MANAGER', permission: 'production.edit' },
    { roleCode: 'SETTINGS_ONLY', permission: 'admin.settings' },
    { roleCode: 'CUSTOMER', permission: 'sales.view' }, // should never matter: CUSTOMER is blocked by requireInternal
  ]
  beforeEach(async () => { fake.rows = grants; await access.loadPermissions() })

  test('hasPermission / permissionsOf', () => {
    expect(access.hasPermission('ADMIN', 'anything.at.all')).toBe(true)
    expect(access.hasPermission('OPERATOR', 'shopfloor.operate')).toBe(true)
    expect(access.hasPermission('OPERATOR', 'production.edit')).toBe(false)
    expect(access.hasPermission(undefined, 'shopfloor.view')).toBe(false)
    expect(access.hasPermission('UNKNOWN', 'shopfloor.view')).toBe(false)
    expect(access.permissionsOf('ADMIN').length).toBe(ALL_PERMISSIONS.length)
    expect(access.permissionsOf('OPERATOR')).toEqual(['shopfloor.operate', 'shopfloor.view'])
  })

  test('privileged roles = ADMIN or any of admin.users / access.manage / hr.employees', () => {
    expect([...PRIVILEGED_PERMISSIONS].every(p => PERMISSION_KEYS.has(p))).toBe(true)
    expect(access.isPrivilegedRole('ADMIN')).toBe(true)
    expect(access.isPrivilegedRole('HR')).toBe(true)
    expect(access.isPrivilegedRole('OPERATOR')).toBe(false)
    expect(access.isPrivilegedRole('SETTINGS_ONLY')).toBe(false)
  })

  test('requirePermission / requireInternal', async () => {
    const mw = requirePermission('production.edit', 'hr.employees')
    expect((await run(mw, req({ user: { role: 'HR' } }))).nextCalled).toBe(true)
    const op = await run(mw, req({ user: { role: 'OPERATOR' } }))
    expect([op.nextCalled, op.res.statusCode]).toEqual([false, 403])
    expect((await run(mw, req())).res.statusCode).toBe(401)
    expect((await run(requireInternal, req({ user: { role: 'CUSTOMER' } }))).res.statusCode).toBe(403)
    expect((await run(requireInternal, req({ user: { role: 'BRAND_NEW_ROLE' } }))).nextCalled).toBe(true)
  })

  test('shopfloor resolveActor: operators always act as themselves, supervisors may act on behalf', async () => {
    fake.rows = [{ employeeId: 'own-employee' }]
    const op = await resolveActor(req({ user: { userId: uuidA, role: 'OPERATOR' } }), uuidB)
    expect(op).toEqual({ operatorId: 'own-employee', enforceOwner: true })
    // (resolveEmployeeId reads the fake rows; reload grants are untouched — MANAGER holds production.edit)
    const sup = await resolveActor(req({ user: { userId: uuidA, role: 'MANAGER' } }), uuidB)
    expect(sup).toEqual({ operatorId: uuidB, enforceOwner: false })
    fake.rows = []
    await expect(resolveActor(req({ user: { userId: uuidA, role: 'OPERATOR' } }), uuidB)).rejects.toThrow(/not linked to an employee/)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('customer portal: customer is resolved from the signed token', () => {
  test('ADMIN preview needs an explicit customerId; staff roles refused; anonymous refused', async () => {
    expect(await portalService.resolveCustomerId({ userId: uuidA, email: null, role: 'ADMIN' }, uuidB)).toBe(uuidB)
    await expect(portalService.resolveCustomerId({ userId: uuidA, email: null, role: 'ADMIN' })).rejects.toThrow(/customerId is required/)
    await expect(portalService.resolveCustomerId({ userId: uuidA, email: null, role: 'MANAGER' }, uuidB)).rejects.toThrow(/Insufficient/)
    await expect(portalService.resolveCustomerId(undefined, uuidB)).rejects.toThrow(/Authentication required/)
  })

  test('CUSTOMER token: an inactive / missing customer is refused (query param ignored)', async () => {
    fake.rows = [{ id: uuidA, isActive: false }]
    await expect(portalService.resolveCustomerId({ userId: 'x', email: 'c@x.co', role: 'CUSTOMER', customerId: uuidA } as any, uuidB))
      .rejects.toThrow(/inactive/)
    fake.rows = [{ id: uuidA, isActive: true }]
    expect(await portalService.resolveCustomerId({ userId: 'x', email: 'c@x.co', role: 'CUSTOMER', customerId: uuidA } as any, uuidB)).toBe(uuidA)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('AI jobs are per user and capped', () => {
  test('another user cannot read a job; 6th concurrent job → 429', () => {
    const never = () => new Promise(() => {})
    const { jobId } = startAiJob('analyze', 'user-a', never)
    expect(getAiJob(jobId, 'user-a').status).toBe('running')
    expect(() => getAiJob(jobId, 'user-b')).toThrow(/not found/)
    for (let i = 0; i < 4; i++) startAiJob('analyze', 'user-a', never)
    try { startAiJob('analyze', 'user-a', never); throw new Error('no limit') } catch (e) {
      expect((e as InstanceType<typeof AppError>).statusCode).toBe(429)
    }
  })

  test('a failing provider error becomes a readable job error (no stack, no key)', async () => {
    const { jobId } = startAiJob('plan', 'user-c', async () => { throw new AppError('AI is not configured. Add ANTHROPIC_API_KEY…', 503) })
    await new Promise(r => setTimeout(r, 10))
    const s = getAiJob(jobId, 'user-c')
    expect(s.status).toBe('failed')
    expect(s.errorCode).toBe(503)
    // Server set-up details (setting names, providers) never reach the company user
    expect(s.error).not.toMatch(/ANTHROPIC|API_KEY|\.env/)
    expect(s.error).toMatch(/AI service is not available/)
    const { jobId: j2 } = startAiJob('plan', 'user-c', async () => { throw new Error('socket hang up at /secret/path') })
    await new Promise(r => setTimeout(r, 10))
    expect(getAiJob(j2, 'user-c').error).toBe('The AI task failed unexpectedly. Please retry.')
  })

  test('AI error messages: file problems stay readable, set-up / provider details are hidden', () => {
    expect(userFacingAiError(new AppError('This file type cannot be read. Upload a PDF.', 400)).message).toBe('This file type cannot be read. Upload a PDF.')
    const needsModel = 'This item has no 3D model yet. Upload its 3D model (STEP, Parasolid, or the NX / SolidWorks / Solid Edge part file) in CAM.'
    expect(userFacingAiError(new AppError(needsModel, 422)).message).toBe(needsModel)
    expect(userFacingAiError(new AppError('Check AZURE_AI_KEY in apps/api/.env.', 502)).message).toMatch(/not available right now/)
    expect(userFacingAiError(new AppError('The Anthropic account has no credits left.', 402))).toEqual({ message: expect.stringMatching(/not available right now/), statusCode: 503 })
    expect(userFacingAiError(new AppError('Claude could not process the request: prompt too long', 400)).message).not.toMatch(/Claude/)
    expect(userFacingAiError(new AppError('Lower LLM_RENDER_DPI.', 413)).message).toMatch(/too large/)
    expect(userFacingAiError(new Error('ECONNRESET 10.0.0.5')).message).toBe('The AI task failed unexpectedly. Please retry.')
  })

  test('a job of one company cannot be read from another company with the same user id', () => {
    const { jobId } = startAiJob('nc', 'shared-id', async () => 'secret G-code')
    const other = { ...TEST_TENANT, slug: 'other', id: '00000000-0000-4000-8000-000000000001' }
    expect(() => runInTenant(other, () => getAiJob(jobId, 'shared-id'))).toThrow(/not found/)
  })

  test('a piece claimed in one company does not block the same piece id in another company', () => {
    // Same ids exist in two databases when a company is restored from a backup as another company
    const other = { ...TEST_TENANT, slug: 'other', id: '00000000-0000-4000-8000-000000000001' }
    expect(claimPiece('task-1', 'piece-1', { userId: 'op-a', name: 'Operator A' }).ok).toBe(true)
    expect(() => assertPiecesFree(['piece-1'], 'op-b')).toThrow(/Operator A/)
    runInTenant(other, () => {
      expect(() => assertPiecesFree(['piece-1'], 'op-b')).not.toThrow()
      expect(claimPiece('task-1', 'piece-1', { userId: 'op-b', name: 'Operator B' }).ok).toBe(true)
      releasePieces('task-1', 'op-b')
    })
    releasePieces('task-1', 'op-a')
    expect(() => assertPiecesFree(['piece-1'], 'op-b')).not.toThrow()
  })

  test('hourly limit per person and daily limit per company → 429 AI_QUOTA', async () => {
    resetAiJobsForTests()
    process.env.AI_MAX_PER_USER_HOUR = '3'
    process.env.AI_MAX_PER_COMPANY_DAY = '5'
    try {
      const done = async () => 'ok'
      for (let i = 0; i < 3; i++) startAiJob('extract', 'quota-a', done)
      await new Promise(r => setTimeout(r, 5))
      try { startAiJob('extract', 'quota-a', done); throw new Error('no hourly limit') } catch (e) {
        expect((e as InstanceType<typeof AppError>).statusCode).toBe(429)
        expect((e as InstanceType<typeof AppError>).code).toBe('AI_QUOTA')
      }
      startAiJob('extract', 'quota-b', done)
      startAiJob('extract', 'quota-b', done)
      try { startAiJob('extract', 'quota-c', done); throw new Error('no company limit') } catch (e) {
        expect((e as Error).message).toMatch(/company has used today's AI limit/)
      }
      // Another company has its own allowance
      const other = { ...TEST_TENANT, slug: 'other2', id: '00000000-0000-4000-8000-000000000002' }
      expect(runInTenant(other, () => startAiJob('extract', 'quota-c', done)).status).toBe('running')
    } finally {
      delete process.env.AI_MAX_PER_USER_HOUR
      delete process.env.AI_MAX_PER_COMPANY_DAY
      resetAiJobsForTests()
    }
  })

  test('AI routes need the company AI module and engineering.edit, checked before upload', async () => {
    const { default: engineeringRoutes } = await import('../src/modules/engineering/engineering.routes')
    const aiPaths = ['/drawings/analyze', '/drawings/read-casting', '/drawings/revisions/:revId/read-casting',
      '/drawings/revisions/:revId/extract', '/drawings/revisions/:revId/plan-process', '/routing-operations/:opId/generate-nc-code']
    const stack = (engineeringRoutes as any).stack as { route?: { path: string; stack: { handle: Function }[] } }[]
    for (const p of aiPaths) {
      const layer = stack.find(l => l.route?.path === p)
      expect(layer).toBeDefined()
      const handles = layer!.route!.stack.map(s => s.handle)
      const noAi = { ...TEST_TENANT, modules: new Set([...TEST_TENANT.modules].filter(m => m !== 'ai')) }
      // The module guard is the second handler (after the permission check) and refuses a company without AI
      const err = await new Promise<any>(resolve => runInTenant(noAi, () => handles[1]({}, {}, resolve)))
      expect(err?.statusCode).toBe(403)
      const ok = await new Promise<any>(resolve => handles[1]({}, {}, resolve))
      expect(ok).toBeUndefined()
    }
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('upload filter (middleware/upload.ts)', () => {
  const filter = (upload as any).fileFilter as (r: unknown, f: Partial<Express.Multer.File>, cb: (e: Error | null, ok?: boolean) => void) => void
  const accepts = (originalname: string, mimetype: string) => new Promise<boolean>((resolve) => {
    filter({}, { originalname, mimetype }, (e, ok) => resolve(!e && !!ok))
  })

  test('normal engineering files pass; html / svg with their real type are refused', async () => {
    expect(await accepts('drawing.pdf', 'application/pdf')).toBe(true)
    expect(await accepts('part.png', 'image/png')).toBe(true)
    expect(await accepts('O1234.nc', '')).toBe(true)
    expect(NC_EXTENSIONS).toContain('.nc')
    expect(await accepts('x.html', 'text/html')).toBe(false)
    expect(await accepts('x.svg', 'image/svg+xml')).toBe(false)
  })

  // Audit finding: the client-declared type `application/octet-stream` is accepted for ANY extension, the original
  // extension is kept (`${uuid}${ext}`), and /uploads is served by express.static from the API origin without auth
  // → an uploaded .html/.svg/.js is served as text/html / image/svg+xml / javascript (stored XSS on the API origin).
  test('BUG: html / svg / js disguised as application/octet-stream must be refused', async () => {
    expect(await accepts('report.html', 'application/octet-stream')).toBe(false)
    expect(await accepts('logo.svg', 'application/octet-stream')).toBe(false)
    expect(await accepts('x.js', 'application/octet-stream')).toBe(false)
    expect(await accepts('noext', 'application/octet-stream')).toBe(false)
    expect(await accepts('photo.png', 'text/html')).toBe(false) // declared type must fit the extension
  })

  test('every type accepted before the fix for the web upload dialogs still passes', async () => {
    for (const [name, type] of [
      ['d.PDF', 'application/pdf'], ['d.dxf', ''], ['d.dwg', 'application/octet-stream'], ['p.jpg', 'image/jpeg'],
      ['p.webp', 'image/webp'], ['m.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ['m.xls', 'application/vnd.ms-excel'], ['m.csv', 'text/csv'], ['m.csv', 'application/vnd.ms-excel'],
      ['n.txt', 'text/plain'], ['O1.h', 'text/x-chdr'], ['O1.mpf', 'application/octet-stream'],
      ['ppap.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ] as const) expect(await accepts(name, type)).toBe(true)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('errorHandler', () => {
  const handle = (err: Error) => { const res = mockRes(); errorHandler(err, req({ method: 'POST', path: '/x' }), res as any, () => {}); return res }

  test('AppError keeps status + code; Postgres unique / FK mapped; JWT errors → 401', () => {
    let r = handle(new AppError('nope', 409, 'SOME_CODE'))
    expect([r.statusCode, r.body.message, r.body.code]).toEqual([409, 'nope', 'SOME_CODE'])
    r = handle(Object.assign(new Error('dup key value violates unique constraint "users_email_key"'), { code: '23505' }))
    expect([r.statusCode, r.body.message]).toEqual([409, 'This already exists — use a different name or code'])
    r = handle(Object.assign(new Error('x'), { code: '23503' }))
    expect(r.statusCode).toBe(400)
    r = handle(Object.assign(new Error('jwt malformed'), { name: 'JsonWebTokenError' }))
    expect([r.statusCode, r.body.code]).toEqual([401, 'TOKEN_INVALID'])
  })

  test('unknown errors: no stack / message in production', () => {
    const prev = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      const r = handle(new Error('relation "users" does not exist at /srv/app/x.ts'))
      expect(r.statusCode).toBe(500)
      expect(r.body.message).toBe('Something went wrong on our side — please try again. If it keeps happening, tell your admin.')
      expect(r.body.stack).toBeUndefined()
    } finally { process.env.NODE_ENV = prev }
  })

  // Fixed: the stack is never sent (only logged); the raw message of an unexpected error only when NODE_ENV is
  // explicitly "development" — unset / test / staging get the generic message.
  test('unknown errors: never a stack; the raw message only with NODE_ENV=development', () => {
    const prev = process.env.NODE_ENV
    try {
      delete process.env.NODE_ENV
      let r = handle(new Error('select * from users where …'))
      expect(r.body.stack).toBeUndefined()
      expect(r.body.message).toBe('Something went wrong on our side — please try again. If it keeps happening, tell your admin.')
      process.env.NODE_ENV = 'development'
      r = handle(new Error('select * from users where …'))
      expect(r.body.stack).toBeUndefined()
      expect(r.body.message).toBe('select * from users where …')
    } finally { process.env.NODE_ENV = prev }
  })

  // Audit finding: multer's own errors carry no statusCode → a too-big upload / refused file type answers 500
  // ("Internal server error" in production) instead of 413 / 415 with a readable message.
  test('BUG: too-large upload must answer 413, refused file type 415 — not 500', () => {
    const tooBig = handle(new multer.MulterError('LIMIT_FILE_SIZE', 'file'))
    expect(tooBig.statusCode).toBe(413)
    const other = handle(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'photo'))
    expect(other.statusCode).toBe(400)
    // The refusal the upload filter really produces (an AppError since the fix) goes through the handler as 415
    const filter = (upload as any).fileFilter as (r: unknown, f: Partial<Express.Multer.File>, cb: (e: Error | null, ok?: boolean) => void) => void
    let refusal: Error | null = null
    filter({}, { originalname: 'x.html', mimetype: 'text/html' }, (e) => { refusal = e })
    expect(refusal).not.toBeNull()
    const badType = handle(refusal!)
    expect(badType.statusCode).toBe(415)
    expect(badType.body.message).toMatch(/cannot be uploaded/)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
describe('password hashing', () => {
  test('hash / compare round-trip', async () => {
    const h = await hashPassword('Correct-Horse-1')
    expect(await comparePassword('Correct-Horse-1', h)).toBe(true)
    expect(await comparePassword('correct-horse-1', h)).toBe(false)
  }, 20_000)

  // Audit finding: bcrypt only uses the first 72 BYTES, so everything after byte 72 is ignored (also made
  // set-initial-password's "must differ" check reject passwords that do differ). Existing hashes cannot be redone
  // (the plain passwords are unknown), so the fix is at the source: a NEW password longer than 72 bytes is refused.
  // The login schema still accepts up to 128 characters so accounts with such passwords keep signing in.
  test('new passwords over 72 bytes are refused (bcrypt would ignore the rest); login still accepts them', () => {
    const base = 'lathe-'.repeat(12)   // 72 bytes, not a common password or a short repeat
    expect(validators.newPasswordRule.safeParse(base).success).toBe(true)
    expect(validators.newPasswordRule.safeParse(`${base}A`).success).toBe(false)
    // bytes, not characters: 25 × "é" (2 bytes) + 25 × "€" (3 bytes) = 50 characters but 125 bytes
    expect(validators.newPasswordRule.safeParse('é'.repeat(25) + '€'.repeat(25)).success).toBe(false)
    expect(validators.setInitialPasswordSchema.safeParse({ newPassword: `${base}AAAA` }).success).toBe(false)
    expect(validators.changePasswordSchema.safeParse({ currentPassword: 'mill shift 7', newPassword: `${base}AAAA` }).success).toBe(false)
    expect(validators.createUserSchema.safeParse({ email: 'a@b.co', password: `${base}AAAA`, role: 'OPERATOR' }).success).toBe(false)
    expect(validators.loginSchema.safeParse({ username: 'u', password: `${base}AAAA` }).success).toBe(true)
  })

  test('bcrypt itself still ignores bytes after 72 (why the validator refuses them)', async () => {
    const base = 'p'.repeat(72)
    const h = await hashPassword(`${base}AAAA`)
    expect(await comparePassword(`${base}ZZZZ`, h)).toBe(true)
  }, 20_000)
})

// ═════════════════════════════════════════════════════════════════════════════
describe('login rate-limit key vs. login lookup (app.ts keyGenerator / auth.service login)', () => {
  // app.ts keys the limiter on `ip|username.trim().toLowerCase()`, auth.service looks the user up by
  // `login.trim().toUpperCase()`. Unicode case mapping is not symmetric, so several limiter keys reach one account.
  test('demonstration: "opı123456" (dotless i) is a different limiter key but the same login', () => {
    const key = (u: string) => u.trim().toLowerCase()
    const lookup = (u: string) => u.trim().toUpperCase()
    expect(lookup('opı123456')).toBe(lookup('OPI123456'))
    expect(key('opı123456')).not.toBe(key('OPI123456'))
    expect(lookup('ſfi123456')).toBe('SFI123456') // long s
  })
})
