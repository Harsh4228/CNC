// Step 8 staff routes (inside staffRoutes, under /chat-quotes): connection health (health.ts), shown on Admin →
// CellMate. Under /link so the CellMate connection feature (chat_quotes.link) covers them, and behind
// chatquotes.connect like the rest of that screen: it shows the CellMate server's errors and acts on the connection.
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import { connectionHealth, retryOutbox } from './health'

const healthRoutes = Router()

healthRoutes.get('/link/health', requirePermission('chatquotes.connect'), validate({ query: emptyObject }), async (_req, res, next) => {
  try { success(res, await connectionHealth()) } catch (err) { next(err) }
})

/** Retry now: everything waiting for CellMate is tried at once */
healthRoutes.post('/link/retry', requirePermission('chatquotes.connect'), validate({ body: emptyObject }), async (_req, res, next) => {
  try {
    const r = await retryOutbox()
    const left = r.health.outbox.pending
    success(res, r, r.delivered
      ? `${r.delivered} update(s) delivered to CellMate${left ? `, ${left} still waiting` : ''}`
      : left ? 'Nothing could be delivered now — see the last error' : 'Nothing was waiting')
  } catch (err) { next(err) }
})

export default healthRoutes
