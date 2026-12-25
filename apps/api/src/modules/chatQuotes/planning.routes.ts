// Step 4/5 staff routes (mounted inside chatQuotes.routes.ts staffRoutes, i.e. under /chat-quotes, which already
// checks the login, the company and the chat_quotes module): the routing with its tool, insert and material prices,
// the engineer's edits, Re-plan (AI), Approve routing (which sends the quotation by itself when nothing is missing)
// and Re-open routing. Prices go only to people with costing.view (planning.ts routingView).
// Re-plan is an AI task: it needs the AI module, and startAiJob applies the hourly / daily caps. It is guarded by
// chatquotes.edit (the chat quote engineer's right) rather than engineering.edit, because the chat quote screens
// are their own module and its engineers need not hold Engineering rights.
import { Router } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { requireModule } from '@/platform/tenantMiddleware'
import { success } from '@/utils/response'
import { emptyObject, idParams } from '@/utils/validation'
import { canSeeCosts } from '@/utils/visibility'
import { approveRouting, reopenRouting, replanRouting, requestForViewer, routingView, saveRouting, type RoutingEdit } from './planning'

const planningRoutes = Router()

/** A number ≥ 0 up to max; '' or null clears it (null), left out keeps it */
const clearable = (max: number) => z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(max).nullable()).optional()
const minutes = (max: number) => z.coerce.number().min(0).max(max)

const routingEdit = z.object({
  steps: z.array(z.object({
    machineId: z.string().uuid().nullable(),
    setupMin: minutes(100_000), cycleMin: minutes(100_000), loadMin: minutes(10_000), unloadMin: minutes(10_000),
    otherCost: z.coerce.number().min(0).max(10_000_000).optional(),
    tools: z.array(z.object({
      quantity: z.coerce.number().int().min(1).max(1000).optional(),
      toolPrice: clearable(10_000_000),
      lifePieces: clearable(100_000_000),
      insertPrice: clearable(1_000_000),
      insertEdges: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).max(16).nullable()).optional(),
      piecesPerEdge: clearable(100_000_000),
    })).max(60),
  })).max(80),
  material: z.object({ ratePerKg: clearable(1_000_000), inputWeightKg: clearable(100_000) }).optional(),
})

const replanBody = z.object({ instructions: z.string().trim().max(2000).optional() })

planningRoutes.get('/requests/:id/routing', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await routingView(req.params.id, canSeeCosts(req.user?.role))) } catch (err) { next(err) }
})

/** The engineer's changes to the draft (machines, times, tool numbers, material) */
planningRoutes.put('/requests/:id/routing', requirePermission('chatquotes.edit'), validate({ params: idParams, body: routingEdit }), async (req, res, next) => {
  try {
    success(res, await saveRouting(req.params.id, req.body as RoutingEdit, req.user!.userId, canSeeCosts(req.user?.role), req.ip), 'Routing saved')
  } catch (err) { next(err) }
})

/** Re-plan (AI, in the background — the screen follows the routing's status) */
planningRoutes.post('/requests/:id/routing/plan', requirePermission('chatquotes.edit'), requireModule('ai'), validate({ params: idParams, body: replanBody }), async (req, res, next) => {
  try {
    await replanRouting(req.params.id, req.user!.userId, (req.body as z.infer<typeof replanBody>).instructions ?? null)
    success(res, await routingView(req.params.id, canSeeCosts(req.user?.role)), 'Drafting the routing — this takes a minute or two')
  } catch (err) { next(err) }
})

/** Approve routing: writes the quote part and, when nothing is missing, sends the quotation to the chat */
planningRoutes.post('/requests/:id/routing/approve', requirePermission('chatquotes.edit'), validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try {
    const out = await approveRouting(req.params.id, req.user!.userId, req.ip)
    const who = out.request.requestedByName ?? out.request.requestedBy
    success(res, { ...out, request: requestForViewer(out.request, canSeeCosts(req.user?.role)) }, out.sentRevision !== null
      ? `Routing approved — quotation Rev ${out.sentRevision} sent to ${who}'s chat`
      : `Routing approved — not sent: ${out.notSendingBecause.join('; ')}`)
  } catch (err) { next(err) }
})

/** Re-open routing (undo the approval) */
planningRoutes.post('/requests/:id/routing/reopen', requirePermission('chatquotes.edit'), validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try {
    await reopenRouting(req.params.id, req.user!.userId, req.ip)
    success(res, await routingView(req.params.id, canSeeCosts(req.user?.role)), 'Routing re-opened — change it, then approve again')
  } catch (err) { next(err) }
})

export default planningRoutes
