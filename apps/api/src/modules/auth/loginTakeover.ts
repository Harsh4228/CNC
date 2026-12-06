// An operator already signed in on one tablet signs in on another: the first screen is asked first.
//  1. The new tablet's PIN login finds a live session of the operator → no session yet; a request is made and the
//     first screen gets 'login-takeover-request' (socket, user room) with Allow / Deny.
//  2. Allow: the first screen's own sessions end (it signs out); Deny: the new sign-in is refused.
//  3. The new tablet asks every few seconds; once allowed it signs in with the request id. Nobody answers within
//     TIMEOUT (the first tablet is off or out of network): it may sign in, and the old session is ended.
// Requests live in memory per company (one API process), for a few minutes at most.
import crypto from 'crypto'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { userSessions } from '@/db/schema'
import { emitToUser } from '@/sockets'
import { currentTenant } from '@/platform/context'
import { AppError } from '@/middleware/errorHandler'
import { revokeUserSessions } from './session'

/** No answer from the first screen in this time: the new sign-in may go ahead */
export const TAKEOVER_TIMEOUT_MS = 60_000
/** A request is forgotten after this */
const KEEP_MS = 5 * 60_000
/** A session counts as in use when it was refreshed this recently (tablets renew every few minutes while open) */
const LIVE_MS = 45 * 60_000

type Status = 'PENDING' | 'ALLOWED' | 'DENIED'
interface Request { userId: string; machineId: string; status: Status; createdAt: number; machineName: string }
const requests = new Map<string, Request>()
const key = (id: string) => `${currentTenant().dbName}:${id}`
const sweep = () => { const now = Date.now(); for (const [k, r] of requests) if (now - r.createdAt > KEEP_MS) requests.delete(k) }

/** The operator's sessions in use right now (not ended, not expired, refreshed lately) */
export const liveSessionCount = async (userId: string) => {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(userSessions).where(and(
    eq(userSessions.userId, userId), isNull(userSessions.revokedAt), gt(userSessions.expiresAt, new Date()),
    gt(userSessions.lastSeenAt, new Date(Date.now() - LIVE_MS))))
  return Number(r?.n ?? 0)
}

/** A new tablet wants to sign in: ask the screen the operator is on */
export const requestTakeover = (userId: string, machineId: string, machineName: string) => {
  sweep()
  const id = crypto.randomUUID()
  requests.set(key(id), { userId, machineId, machineName, status: 'PENDING', createdAt: Date.now() })
  emitToUser(userId, 'login-takeover-request', { requestId: id, machineName, expiresInSec: TAKEOVER_TIMEOUT_MS / 1000 })
  return id
}

/** What the new tablet sees while it waits */
export const takeoverStatus = (id: string): Status | 'EXPIRED' | 'TIMED_OUT' => {
  const r = requests.get(key(id))
  if (!r) return 'EXPIRED'
  if (r.status === 'PENDING' && Date.now() - r.createdAt > TAKEOVER_TIMEOUT_MS) return 'TIMED_OUT'
  return r.status
}

/** The signed-in operator answers on the first screen. Allow ends the sessions there at once. */
export const answerTakeover = async (id: string, userId: string, allow: boolean) => {
  const r = requests.get(key(id))
  if (!r || r.userId !== userId) throw new AppError('This request is no longer open', 404)
  if (r.status !== 'PENDING') return r.status
  r.status = allow ? 'ALLOWED' : 'DENIED'
  if (allow) await revokeUserSessions(db, userId, 'SIGNED_OUT_ELSEWHERE')
  return r.status
}

/**
 * The new tablet signs in with its request: allowed, or not answered in time. Ends whatever session is still open
 * (timed out: the first screen never answered) and uses the request up.
 */
export const consumeTakeover = async (id: string, userId: string) => {
  const st = takeoverStatus(id)
  const r = requests.get(key(id))
  if (!r || r.userId !== userId) throw new AppError('Sign-in request expired — enter your PIN again', 409)
  if (st === 'DENIED') throw new AppError('You are signed in on another screen and it said no to this sign-in', 403)
  if (st !== 'ALLOWED' && st !== 'TIMED_OUT') throw new AppError('Waiting for the other screen to answer', 409)
  requests.delete(key(id))
  await revokeUserSessions(db, userId, 'SIGNED_OUT_ELSEWHERE')
}
