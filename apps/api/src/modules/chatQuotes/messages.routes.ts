// Ask in chat (docs/chat-quotes.md, step 3). Default export: staff routes (inside staffRoutes, under /chat-quotes —
// login, company and module already checked there). messagesPeerRoutes: signed calls from CellMate (inside peerRoutes,
// under /chat-link — every route checks the signature itself with peerAuth()).
import { Router } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject, idParams } from '@/utils/validation'
import { peerAuth, type PeerRequest } from './chatLink.service'
import { MAX_MESSAGE_CHARS, askInChat, listMessages, replyFromPeer } from './messages'

const messagesRoutes = Router()
export const messagesPeerRoutes = Router()

const messageBody = z.string().trim()
  .min(1, 'Write the message first')
  .max(MAX_MESSAGE_CHARS, `A message may be ${MAX_MESSAGE_CHARS} characters at most`)

/** The thread of a request: the shop's questions and the requester's answers, oldest first */
messagesRoutes.get('/requests/:id/messages', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await listMessages(req.params.id)) } catch (err) { next(err) }
})

/** Ask in chat: the question goes to the requester's Quotations screen in CellMate; the request waits (NEED_INFO) */
messagesRoutes.post('/requests/:id/messages', requirePermission('chatquotes.edit'), validate({ params: idParams, body: z.object({ body: messageBody }) }), async (req, res, next) => {
  try {
    const r = await askInChat(req.params.id, req.user!.userId, req.body.body, req.ip)
    success(res, r, `Question sent to ${r.requestedByName ?? r.requestedBy}'s chat`)
  } catch (err) { next(err) }
})

// From CellMate (signed). The CellMate server says who wrote it (the app cannot) and checked their Quotations right.
const externalParams = z.object({ externalId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/) })
const replyBody = z.object({
  externalId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  body: messageBody,
  by: z.string().trim().min(1).max(150),
  byName: z.string().trim().max(255).nullish(),
})

/** The requester's answer (or a note). Sent again with the same message id: the same message, nothing added. */
messagesPeerRoutes.post('/requests/:externalId/messages', peerAuth(), validate({ params: externalParams, body: replyBody }), async (req, res, next) => {
  try { res.json(await replyFromPeer((req as PeerRequest).chatLink!, req.params.externalId, req.body)) } catch (err) { next(err) }
})

export default messagesRoutes
