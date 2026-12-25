// Chat quotations routes (docs/chat-quotes.md).
//   staffRoutes (mounted at /chat-quotes, signed-in staff): the CellMate connection screen (Admin → CellMate).
//   peerRoutes  (mounted at /chat-link, no user login — the company comes from X-Tenant): calls from the CellMate
//               server. /pair proves the QR's one-time secret; every other call is signed with the link key.
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import { confirmLink, currentLink, disconnect, linkView, pairFromPeer, peerAuth, startPairing, type PeerRequest } from './chatLink.service'
import { currentTenant } from '@/platform/context'

export const staffRoutes = Router()

staffRoutes.get('/link', requirePermission('chatquotes.connect'), validate({ query: emptyObject }), async (_req, res, next) => {
  try { success(res, linkView(await currentLink())) } catch (err) { next(err) }
})

/** Connect / Regenerate: a new QR code; any older link ends */
staffRoutes.post('/link', requirePermission('chatquotes.connect'), validate({ body: emptyObject }), async (req, res, next) => {
  try { success(res, await startPairing(req.user!.userId, req.ip), 'Scan this QR code in CellMate (Admin → Connect CNC MES) within 5 minutes') } catch (err) { next(err) }
})

staffRoutes.post('/link/confirm', requirePermission('chatquotes.connect'), validate({ body: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Type the 6 digits shown in CellMate') }) }), async (req, res, next) => {
  try { success(res, await confirmLink(req.user!.userId, req.body.code, req.ip), 'CellMate is connected') } catch (err) { next(err) }
})

/** Disconnect, or cancel a QR code */
staffRoutes.delete('/link', requirePermission('chatquotes.connect'), validate({ query: emptyObject }), async (req, res, next) => {
  try {
    await disconnect(req.user!.userId, req.ip)
    success(res, linkView(null), 'Disconnected — CellMate can no longer send quote requests')
  } catch (err) { next(err) }
})

export const peerRoutes = Router()

// Pairing is the only call without a signature: a wrong secret is cheap to try, so it is slowed down hard
const pairLimit = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many pairing attempts — wait a minute' },
})
const pairBody = z.object({
  linkId: z.string().uuid(),
  secret: z.string().min(20).max(100),
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  url: z.string().trim().url().max(300).refine((u) => /^https?:\/\//.test(u), 'http(s) address'),
  company: z.string().trim().min(1).max(100),
  companyName: z.string().trim().min(1).max(255),
})
peerRoutes.post('/pair', pairLimit, validate({ body: pairBody }), async (req, res, next) => {
  try { res.json(await pairFromPeer(req.body)) } catch (err) { next(err) }
})

/** CellMate asks whether the MES admin has confirmed the code yet */
peerRoutes.get('/status', peerAuth({ allowScanned: true }), validate({ query: emptyObject }), async (req, res, next) => {
  try {
    const link = (req as PeerRequest).chatLink!
    res.json({ status: link.status, mesCompanyName: currentTenant().name })
  } catch (err) { next(err) }
})

/** The CellMate admin disconnected on their side */
peerRoutes.post('/revoke', peerAuth({ allowScanned: true }), validate({ body: emptyObject }), async (_req, res, next) => {
  try {
    await disconnect(null, null, 'disconnected in CellMate')
    res.json({ status: 'REVOKED' })
  } catch (err) { next(err) }
})

export default staffRoutes