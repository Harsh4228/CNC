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
import { idParams, uuidParams } from '@/utils/validation'
import { confirmLink, currentLink, disconnect, linkView, pairFromPeer, peerAuth, startPairing, type PeerRequest } from './chatLink.service'
import { currentTenant } from '@/platform/context'
import {
  MAX_FILE_BYTES, MAX_FILES, allowedFile, createFromPeer, getForPeer, getRequest, listForPeer, listRequests, makeQuote, outcomeFromPeer,
  pdfTicketForPeer, previewQuote, quotePdfFile, requestFile, sendQuote, ticketsForPeer, type FileKind,
} from './chatQuotes.service'
import { SUPPLIES } from './types'
import readingRoutes from './reading.routes'
import planningRoutes from './planning.routes'
import messagesRoutes, { messagesPeerRoutes } from './messages.routes'
import billingRoutes from './billing.routes'
import convertRoutes from './convert.routes'
import healthRoutes from './health.routes'
import { requestForViewer } from './planning'
import { canSeeCosts } from '@/utils/visibility'

export const staffRoutes = Router()

// Steps 3–8, each in its own file (docs/chat-quotes.md)
staffRoutes.use(readingRoutes)
staffRoutes.use(planningRoutes)
staffRoutes.use(messagesRoutes)
staffRoutes.use(billingRoutes)
staffRoutes.use(convertRoutes)
staffRoutes.use(healthRoutes)

// ── Sales → Chat quotes ──────────────────────────────────────────────────────────────────────────────────────────

const STATUSES = ['OPEN', 'RECEIVED', 'IN_PROGRESS', 'NEED_INFO', 'QUOTED', 'WON', 'LOST', 'CANCELLED'] as const
const requestListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

staffRoutes.get('/requests', requirePermission('chatquotes.view'), validate({ query: requestListQuery }), async (req, res, next) => {
  try { success(res, await listRequests(req.query as unknown as z.infer<typeof requestListQuery>)) } catch (err) { next(err) }
})

staffRoutes.get('/requests/:id', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, requestForViewer(await getRequest(req.params.id), canSeeCosts(req.user?.role))) } catch (err) { next(err) }
})

/** A drawing / model the requester sent */
staffRoutes.get('/requests/:id/files/:fileId', requirePermission('chatquotes.view'), validate({ params: uuidParams('id', 'fileId'), query: emptyObject }), async (req, res, next) => {
  try {
    const f = await requestFile(req.params.id, req.params.fileId)
    res.download(f.path, f.name)
  } catch (err) { next(err) }
})

/** Make quote: the quote part (Quick Quote) filled from the request */
staffRoutes.post('/requests/:id/quote', requirePermission('chatquotes.edit'), validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try {
    const r = await makeQuote(req.params.id, req.user!.userId)
    success(res, r, r.started ? 'Quote part made — price it, then Send to chat' : 'This request already has its quote part')
  } catch (err) { next(err) }
})

/** The quotation as it would go out now (not sent, not kept) */
staffRoutes.get('/requests/:id/preview', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try {
    const p = await previewQuote(req.params.id)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${p.name}"`)
    res.setHeader('Cache-Control', 'no-store')
    res.end(p.pdf)
  } catch (err) { next(err) }
})

/** Send to chat: the PDF is made, kept and delivered to the requester (again = next revision) */
staffRoutes.post('/requests/:id/send', requirePermission('chatquotes.edit'), validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try {
    const r = await sendQuote(req.params.id, req.user!.userId, req.ip)
    success(res, requestForViewer(r, canSeeCosts(req.user?.role)), `Quotation Rev ${r.quoteRevision} sent to ${r.requestedByName ?? r.requestedBy}'s chat`)
  } catch (err) { next(err) }
})

staffRoutes.get('/requests/:id/pdf/:revision', requirePermission('chatquotes.view'),
  validate({ params: z.object({ id: z.string().uuid(), revision: z.coerce.number().int().min(0).max(999) }), query: emptyObject }), async (req, res, next) => {
    try {
      const f = await quotePdfFile(req.params.id, Number(req.params.revision))
      res.setHeader('Content-Disposition', `inline; filename="${f.name}"`)
      res.sendFile(f.path)
    } catch (err) { next(err) }
  })

// ── Admin → CellMate ─────────────────────────────────────────────────────────────────────────────────────────────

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
peerRoutes.use(messagesPeerRoutes)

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

// Quote requests (signed). The CellMate server says who the user is; it checked their Quotations right.
const fileSpec = z.object({
  kind: z.enum(['DRAWING', 'MODEL', 'OTHER']),
  fileName: z.string().trim().min(1).max(200),
  sizeBytes: z.number().int().min(1).max(MAX_FILE_BYTES, `A file may be ${MAX_FILE_BYTES / 1024 / 1024} MB at most`),
}).refine((f) => allowedFile(f.kind as FileKind, f.fileName), { message: 'This kind of file is not accepted here', path: ['fileName'] })
const newRequestBody = z.object({
  externalId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  requestedBy: z.string().trim().min(1).max(150),
  requestedByName: z.string().trim().max(255).nullish(),
  customerName: z.string().trim().min(1).max(255),
  partName: z.string().trim().min(1).max(255),
  partNo: z.string().trim().max(100).nullish(),
  material: z.string().trim().max(255).nullish(),
  // Older CellMate apps do not send it: the shop supplies the material, as before
  supply: z.enum(SUPPLIES).default('WITH_MATERIAL'),
  quantities: z.array(z.number().int().min(1).max(10_000_000)).min(1).max(6),
  neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  notes: z.string().trim().max(4000).nullish(),
  files: z.array(fileSpec).max(MAX_FILES).default([]),
})
const externalParams = z.object({ externalId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/) })
const peerListQuery = z.object({ requestedBy: z.string().trim().min(1).max(150).optional(), page: z.coerce.number().int().min(1).max(100_000).default(1) })

peerRoutes.post('/requests', peerAuth(), validate({ body: newRequestBody }), async (req, res, next) => {
  try { res.status(201).json(await createFromPeer((req as PeerRequest).chatLink!, req.body)) } catch (err) { next(err) }
})

peerRoutes.get('/requests', peerAuth(), validate({ query: peerListQuery }), async (req, res, next) => {
  try {
    const q = req.query as unknown as z.infer<typeof peerListQuery>
    res.json(await listForPeer((req as PeerRequest).chatLink!, q.requestedBy, q.page))
  } catch (err) { next(err) }
})

peerRoutes.get('/requests/:externalId', peerAuth(), validate({ params: externalParams, query: emptyObject }), async (req, res, next) => {
  try { res.json(await getForPeer((req as PeerRequest).chatLink!, req.params.externalId)) } catch (err) { next(err) }
})

/** New upload tickets for the files that have not arrived */
peerRoutes.post('/requests/:externalId/uploads', peerAuth(), validate({ params: externalParams, body: emptyObject }), async (req, res, next) => {
  try { res.json(await ticketsForPeer((req as PeerRequest).chatLink!, req.params.externalId)) } catch (err) { next(err) }
})

/** A 5-minute link to the quotation PDF */
peerRoutes.post('/requests/:externalId/pdf', peerAuth(), validate({ params: externalParams, body: z.object({ revision: z.number().int().min(0).max(999).optional() }) }), async (req, res, next) => {
  try { res.json(await pdfTicketForPeer((req as PeerRequest).chatLink!, req.params.externalId, req.body.revision)) } catch (err) { next(err) }
})

peerRoutes.post('/requests/:externalId/outcome', peerAuth(),
  validate({ params: externalParams, body: z.object({ status: z.enum(['WON', 'LOST', 'CANCELLED']), by: z.string().trim().min(1).max(150) }) }), async (req, res, next) => {
    try { res.json(await outcomeFromPeer((req as PeerRequest).chatLink!, req.params.externalId, req.body.status, req.body.by)) } catch (err) { next(err) }
  })

/** The CellMate admin disconnected on their side */
peerRoutes.post('/revoke', peerAuth({ allowScanned: true }), validate({ body: emptyObject }), async (_req, res, next) => {
  try {
    await disconnect(null, null, 'disconnected in CellMate')
    res.json({ status: 'REVOKED' })
  } catch (err) { next(err) }
})

export default staffRoutes