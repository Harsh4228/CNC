// Step 6 staff routes (inside staffRoutes, under /chat-quotes — feature chat_quotes.requests): Convert a won quote to
// an item (convert.ts). Making an item needs the item master right too, as on Sales → Quote items.
import { Router } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject, idParams, optUuid } from '@/utils/validation'
import { convertRequest, convertStatus } from './convert'

const convertRoutes = Router()

/** Converted already (to which item), or whether it can be and what it brings; the tools the toolroom must add */
convertRoutes.get('/requests/:id/convert', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await convertStatus(req.params.id)) } catch (err) { next(err) }
})

const convertBody = z.object({
  itemType: z.enum(['JOB_WORK', 'IN_HOUSE']),
  customerId: optUuid,
  newCustomer: z.boolean().optional(),
})

// Both rights: working on chat quotes, and making items (requirePermission passes on ANY of its list, so two guards)
convertRoutes.post('/requests/:id/convert', requirePermission('chatquotes.edit'), requirePermission('items.edit'),
  validate({ params: idParams, body: convertBody }), async (req, res, next) => {
    try {
      const r = await convertRequest(req.params.id, req.body, req.user!.userId, req.ip)
      success(res, r, `Item ${r.itemCode} made`, 201)
    } catch (err) { next(err) }
  })

export default convertRoutes
