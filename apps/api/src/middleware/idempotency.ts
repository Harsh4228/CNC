// Idempotency for operator actions: a request with an `Idempotency-Key` header (the tablet's offline outbox sends
// one per action) is done once. The same key again returns the first answer instead of doing it twice — a reply lost
// on a bad shop-floor network, or a replay after the tablet was offline, can never count a piece twice or start a
// timer twice. Keys are per company (the company's own database) and per user; kept a few days.
import type { Request, Response, NextFunction } from 'express'
import { and, eq, lt } from 'drizzle-orm'
import { db } from '@/config/database'
import { idempotencyKeys } from '@/db/schema'

const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/
const KEEP_DAYS = 3

/** True when this request came from the tablet's outbox (it may be a replay of an action done offline) */
export const isOutboxRequest = (req: Request) => !!req.header('Idempotency-Key')

export const idempotent = async (req: Request, res: Response, next: NextFunction) => {
  const key = req.header('Idempotency-Key')
  if (!key) return next()
  if (!KEY_RE.test(key)) { res.status(400).json({ success: false, message: 'Bad Idempotency-Key' }); return }
  const userId = req.user?.userId
  if (!userId) return next()
  try {
    const inserted = await db.insert(idempotencyKeys)
      .values({ key, userId, method: req.method, path: req.originalUrl.slice(0, 300) })
      .onConflictDoNothing().returning({ key: idempotencyKeys.key })

    if (!inserted.length) {
      const [seen] = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key)).limit(1)
      if (!seen || seen.userId !== userId || seen.method !== req.method || seen.path !== req.originalUrl.slice(0, 300)) {
        res.status(409).json({ success: false, message: 'This action key was already used for something else' }); return
      }
      if (seen.statusCode == null) {
        res.status(409).json({ success: false, message: 'This action is still being saved — try again in a moment', code: 'IDEMPOTENT_IN_PROGRESS' }); return
      }
      res.setHeader('Idempotent-Replay', 'true')
      res.status(seen.statusCode).json(seen.response); return
    }

    // Keep the first answer: business answers (2xx and 4xx) are final; a server error frees the key for a retry
    const json = res.json.bind(res)
    res.json = (body: unknown) => {
      const status = res.statusCode
      const store = status < 500
        ? db.update(idempotencyKeys).set({ statusCode: status, response: body as object }).where(eq(idempotencyKeys.key, key))
        : db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key))
      void store.catch(err => console.error('[idempotency] could not store the answer', err))
      return json(body)
    }
    res.once('close', () => {
      // The connection dropped before an answer: free the key so the outbox can send it again
      if (!res.headersSent) void db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.key, key), eq(idempotencyKeys.userId, userId))).catch(() => {})
    })
    // Now and then, forget old keys
    if (Math.random() < 0.02) void db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_DAYS * 86_400_000))).catch(() => {})
    next()
  } catch (err) { next(err) }
}
