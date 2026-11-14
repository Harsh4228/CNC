// Login sessions (user_sessions). One row per sign-in on a browser / device.
//
//  - Refresh token: opaque "<session id>.<secret>", sent only as an HttpOnly cookie (sessionCookie.ts); only its
//    SHA-256 is stored. Every refresh rotates it. The just-replaced token keeps working for GRACE_MS (two tabs
//    refreshing at the same moment, or a renewal whose answer was lost and is retried): it is answered with the
//    current token again, so the browser's cookie catches up. Any older token is a replay → the session is revoked.
//  - Idle timeout: SESSION_IDLE_TIMEOUT (7 d) since the last refresh, SESSION_SHARED_IDLE_TIMEOUT (30 min) on a
//    shared shop-floor device. The browser renews the access token only while someone uses the app, so the last
//    refresh trails the last activity by at most one access-token lifetime — that much slack is added here.
//    On shared devices the browser itself signs out on time (with a warning); this is the server-side backstop.
//  - Absolute timeout: SESSION_MAX_AGE (30 d) after sign-in.
//  - Access tokens (15 min) carry the session id; middleware/auth.ts checks the session is still live (cached
//    briefly), so logout, "sign out other devices", deactivation and password resets take effect at once.
import crypto from 'crypto'
import { and, eq, isNull, lt, ne, or, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { users, userSessions } from '@/db/schema'
import { env } from '@/config/env'
import { durationMs } from '@/utils/jwt'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'
import { auditInTx } from './audit'
import { currentTenant } from '@/platform/context'

/**
 * Whether the user must replace an initial password before doing anything. Never for an operator: operators sign
 * in on the tablet with a PIN and never use a password, so the flag (set when HR creates the login) would lock
 * them out of the shop floor.
 */
export const passwordChangeDue = (role: string, mustChangePassword: boolean) => role !== 'OPERATOR' && mustChangePassword

const IDLE_MS = durationMs(env.SESSION_IDLE_TIMEOUT, 7 * 86_400_000)
const SHARED_IDLE_MS = durationMs(env.SESSION_SHARED_IDLE_TIMEOUT, 30 * 60_000)
const MAX_AGE_MS = durationMs(env.SESSION_MAX_AGE, 30 * 86_400_000)
const ACCESS_MS = durationMs(env.JWT_EXPIRES_IN, 15 * 60_000)
/** How long a just-replaced refresh token still works */
const GRACE_MS = 60_000
/** How long middleware trusts a session check before reading it again */
const STATE_CACHE_MS = 15_000
/** Ended sessions are kept this long (the user's session list / audits), then deleted */
const KEEP_ENDED_MS = 30 * 86_400_000

/** Codes the web client acts on (lib/session.ts) */
export const SESSION_EXPIRED = 'SESSION_EXPIRED'   // timed out (idle / 30 days) → sign in again, work is kept
export const SESSION_REVOKED = 'SESSION_REVOKED'   // ended on purpose (logout elsewhere, deactivated, replay)
export const NO_SESSION = 'NO_SESSION'             // no / unknown session cookie
export const TOKEN_STALE = 'TOKEN_STALE'           // role changed since the token was issued → refresh

export type RevokeReason =
  | 'LOGOUT' | 'SIGNED_OUT_ELSEWHERE' | 'PASSWORD_CHANGED' | 'PASSWORD_RESET' | 'DEACTIVATED'
  | 'IDLE' | 'EXPIRED' | 'REUSE' | 'REPLACED'

const TIMED_OUT: RevokeReason[] = ['IDLE', 'EXPIRED']

export const idleTimeoutMs = (sharedDevice: boolean) => (sharedDevice ? SHARED_IDLE_MS : IDLE_MS)

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "<session id>.<secret>" → the session id, or null for anything else. */
export const sessionIdOf = (refreshToken: string | null | undefined) => {
  const sid = refreshToken?.split('.')[0]
  return sid && UUID.test(sid) ? sid : null
}

const newRefreshToken = (sessionId: string) => `${sessionId}.${crypto.randomBytes(32).toString('base64url')}`

/**
 * The token that replaces `token` on rotation. Derived from it with a server-side key (not guessable without
 * JWT_SECRET), so when the just-replaced token comes back within the grace period the server can hand out the
 * current token again — only its hash is stored. Sessions rotated before this existed simply get no cookie then.
 */
const successorOf = (sessionId: string, token: string) =>
  `${sessionId}.${crypto.createHmac('sha256', env.JWT_SECRET).update(`refresh-rotation:${token}`).digest('base64url')}`

type SessionRow = typeof userSessions.$inferSelect

/** What the browser is told about its session (never the token). */
export const sessionInfo = (s: Pick<SessionRow, 'id' | 'sharedDevice' | 'expiresAt'>) => ({
  id: s.id,
  sharedDevice: s.sharedDevice,
  idleTimeoutSec: Math.round(idleTimeoutMs(s.sharedDevice) / 1000),
  expiresAt: s.expiresAt.toISOString(),
})
export type SessionInfo = ReturnType<typeof sessionInfo>

// ── Middleware cache ─────────────────────────────────────────────────────────

interface SessionState {
  userId: string
  live: boolean
  code?: string
  role: string
  mustChangePassword: boolean
  checkedAt: number
}
// Keyed "<company>:<session id>": session ids are only unique within one company's database
const cache = new Map<string, SessionState>()
const cacheKey = (sid: string) => `${currentTenant().slug}:${sid}`
const stateCache = {
  get: (sid: string) => cache.get(cacheKey(sid)),
  set: (sid: string, v: SessionState) => { cache.set(cacheKey(sid), v) },
  delete: (sid: string) => { cache.delete(cacheKey(sid)) },
}

/** Drops cached checks of the user's sessions (role / password state changed): the next request reads them again. */
export const forgetUser = (userId: string) => {
  const prefix = `${currentTenant().slug}:`
  for (const [key, s] of cache) if (key.startsWith(prefix) && s.userId === userId) cache.delete(key)
}

/** Is the session behind an access token still live? (cached for STATE_CACHE_MS) */
export const sessionState = async (sid: string): Promise<SessionState | null> => {
  const cached = stateCache.get(sid)
  if (cached && Date.now() - cached.checkedAt < STATE_CACHE_MS) return cached
  const [row] = await db
    .select({
      userId: userSessions.userId, revokedAt: userSessions.revokedAt, revokedReason: userSessions.revokedReason,
      expiresAt: userSessions.expiresAt, isActive: users.isActive, role: users.role, mustChangePassword: users.mustChangePassword,
    })
    .from(userSessions)
    .innerJoin(users, eq(userSessions.userId, users.id))
    .where(eq(userSessions.id, sid))
    .limit(1)
  if (!row) {
    stateCache.delete(sid)
    return null
  }
  const timedOut = row.revokedAt ? TIMED_OUT.includes(row.revokedReason as RevokeReason) : row.expiresAt < new Date()
  const live = !row.revokedAt && row.expiresAt >= new Date() && row.isActive
  const state: SessionState = {
    userId: row.userId,
    live,
    code: live ? undefined : timedOut ? SESSION_EXPIRED : SESSION_REVOKED,
    role: row.role,
    mustChangePassword: passwordChangeDue(row.role, row.mustChangePassword),
    checkedAt: Date.now(),
  }
  stateCache.set(sid, state)
  return state
}

// ── Create / rotate ──────────────────────────────────────────────────────────

export interface NewSessionContext {
  sharedDevice: boolean
  userAgent?: string | null
  ip?: string | null
}

export const createSession = async (userId: string, ctx: NewSessionContext) => {
  const id = crypto.randomUUID()
  const refreshToken = newRefreshToken(id)
  const now = Date.now()
  const [session] = await db.insert(userSessions).values({
    id,
    userId,
    tokenHash: hashToken(refreshToken),
    sharedDevice: ctx.sharedDevice,
    userAgent: ctx.userAgent?.slice(0, 300) ?? null,
    ip: ctx.ip?.slice(0, 64) ?? null,
    expiresAt: new Date(now + MAX_AGE_MS),
  }).returning()
  // Housekeeping: this user's sessions that ended long ago
  const cutoff = new Date(now - KEEP_ENDED_MS)
  await db.delete(userSessions).where(and(
    eq(userSessions.userId, userId),
    or(lt(userSessions.revokedAt, cutoff), lt(userSessions.expiresAt, cutoff)),
  ))
  return { session, refreshToken }
}

/**
 * Checks a refresh token and renews the session: a new refresh token (for the just-replaced one, used again within
 * the grace period, the current token again — the first answer may never have reached the browser) and
 * last-seen = now.
 */
export const rotateSession = async (refreshToken: string | null | undefined) => {
  const sid = sessionIdOf(refreshToken)
  if (!sid || !refreshToken) throw new AppError('Not signed in', 401, NO_SESSION)
  const presented = hashToken(refreshToken)

  // Revocations must survive the error, so the transaction returns the outcome and the error is thrown after it
  const outcome = await db.transaction(async (tx) => {
    const [s] = await tx.select().from(userSessions).where(eq(userSessions.id, sid)).for('update').limit(1)
    if (!s) return { error: new AppError('Not signed in', 401, NO_SESSION) }
    if (s.revokedAt) {
      return TIMED_OUT.includes(s.revokedReason as RevokeReason)
        ? { error: new AppError('Your session has expired — sign in again', 401, SESSION_EXPIRED) }
        : { error: new AppError('You were signed out — sign in again', 401, SESSION_REVOKED) }
    }

    const now = new Date()
    const end = async (reason: RevokeReason, error: AppError) => {
      await tx.update(userSessions).set({ revokedAt: now, revokedReason: reason }).where(eq(userSessions.id, s.id))
      return { error }
    }

    const isCurrent = presented === s.tokenHash
    const inGrace = !isCurrent && presented === s.previousTokenHash && !!s.previousValidUntil && s.previousValidUntil > now
    if (!isCurrent && !inGrace) {
      // An old refresh token came back: someone else holds a copy — end the session for both
      await auditInTx(tx, { userId: s.userId, action: 'SESSION_REUSE_DETECTED', entityType: 'user', entityId: s.userId, newValues: { sessionId: s.id } })
      return end('REUSE', new AppError('You were signed out for security reasons — sign in again', 401, SESSION_REVOKED))
    }
    if (s.expiresAt <= now) {
      return end('EXPIRED', new AppError('Your session has ended (signed in too long ago) — sign in again', 401, SESSION_EXPIRED))
    }
    if (now.getTime() - s.lastSeenAt.getTime() > idleTimeoutMs(s.sharedDevice) + ACCESS_MS) {
      return end('IDLE', new AppError('You were signed out after a period of inactivity — sign in again', 401, SESSION_EXPIRED))
    }

    const [user] = await tx
      .select({ id: users.id, email: users.email, username: users.username, role: users.role, isActive: users.isActive, mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, s.userId))
      .limit(1)
    if (user) user.mustChangePassword = passwordChangeDue(user.role, user.mustChangePassword)
    if (!user || !user.isActive) {
      return end('DEACTIVATED', new AppError('Your account is deactivated', 401, SESSION_REVOKED))
    }

    // In grace: the current token, when it is the successor of the presented one (null for older sessions)
    const resent = inGrace ? successorOf(s.id, refreshToken) : null
    const nextToken = isCurrent ? successorOf(s.id, refreshToken) : resent && hashToken(resent) === s.tokenHash ? resent : null
    await tx.update(userSessions).set({
      lastSeenAt: now,
      ...(isCurrent && nextToken && {
        tokenHash: hashToken(nextToken),
        previousTokenHash: s.tokenHash,
        previousValidUntil: new Date(now.getTime() + GRACE_MS),
      }),
    }).where(eq(userSessions.id, s.id))
    return { session: s, user, refreshToken: nextToken }
  })

  // Either way the next request re-reads the session: a renewed token must never meet an older cached state
  stateCache.delete(sid)
  if ('error' in outcome && outcome.error) throw outcome.error
  return outcome as { session: SessionRow; user: NonNullable<typeof outcome.user>; refreshToken: string | null }
}

// ── Revoke ───────────────────────────────────────────────────────────────────
// Listeners (sockets/index.ts) close the live connections of ended sessions — registered there, so this module
// needs no import of the socket server.
type RevokedEvent = { userId?: string; sessionId?: string; exceptSessionId?: string }
const revokeListeners: ((e: RevokedEvent) => void)[] = []
export const onSessionsRevoked = (fn: (e: RevokedEvent) => void) => { revokeListeners.push(fn) }
const announceRevoked = (e: RevokedEvent) => {
  for (const fn of revokeListeners) {
    try { fn(e) } catch (err) { console.error('[session] revoke listener failed:', err) }
  }
}

/** Ends one session if the token is its current (or just-replaced) one — a stale token cannot sign others out. */
export const revokeByToken = async (refreshToken: string | null | undefined, reason: RevokeReason) => {
  const sid = sessionIdOf(refreshToken)
  if (!sid || !refreshToken) return
  const h = hashToken(refreshToken)
  await db.update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(and(eq(userSessions.id, sid), isNull(userSessions.revokedAt), or(eq(userSessions.tokenHash, h), eq(userSessions.previousTokenHash, h))))
  stateCache.delete(sid)
}

export const revokeSession = async (tx: Db, sessionId: string, reason: RevokeReason, userId?: string) => {
  const rows = await tx.update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(and(eq(userSessions.id, sessionId), isNull(userSessions.revokedAt), userId ? eq(userSessions.userId, userId) : undefined))
    .returning({ id: userSessions.id })
  stateCache.delete(sessionId)
  if (rows.length) announceRevoked({ sessionId })
  return rows.length > 0
}

/** Ends every live session of the user (except `exceptSessionId`, e.g. the one changing the password). */
export const revokeUserSessions = async (tx: Db, userId: string, reason: RevokeReason, exceptSessionId?: string) => {
  await tx.update(userSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(and(
      eq(userSessions.userId, userId),
      isNull(userSessions.revokedAt),
      exceptSessionId ? ne(userSessions.id, exceptSessionId) : undefined,
    ))
  forgetUser(userId)
  announceRevoked({ userId, exceptSessionId })
}

// ── The user's own sessions (Profile → Signed-in devices) ───────────────────

export const listUserSessions = async (userId: string, currentSessionId?: string) => {
  const rows = await db
    .select({
      id: userSessions.id, sharedDevice: userSessions.sharedDevice, userAgent: userSessions.userAgent, ip: userSessions.ip,
      createdAt: userSessions.createdAt, lastSeenAt: userSessions.lastSeenAt, expiresAt: userSessions.expiresAt,
    })
    .from(userSessions)
    .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
    .orderBy(desc(userSessions.lastSeenAt))
  const now = Date.now()
  return rows
    .filter(r => r.expiresAt.getTime() > now && now - r.lastSeenAt.getTime() <= idleTimeoutMs(r.sharedDevice) + ACCESS_MS)
    .map(r => ({ ...r, current: r.id === currentSessionId }))
}
