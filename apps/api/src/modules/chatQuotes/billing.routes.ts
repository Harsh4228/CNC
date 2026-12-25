// Step 7 staff routes (inside staffRoutes, under /chat-quotes — login, company and module already applied):
//   GET /requests/:id/cost   what one quote costs the company: its AI by task + the quotation fee
//   GET /billing?month=      the company's chat quote month: requests, quotations sent, fees, chat-quote AI, total
// Billed to the company with its monthly bill (by hand, no payment gateway). docs/chat-quotes.md
import { Router } from 'express'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject, idParams } from '@/utils/validation'
import { billingMonth, requestCost } from './billing'

const billingRoutes = Router()

const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month as YYYY-MM').optional() })

billingRoutes.get('/requests/:id/cost', requirePermission('chatquotes.view'), validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await requestCost(req.params.id)) } catch (err) { next(err) }
})

billingRoutes.get('/billing', requirePermission('chatquotes.view'), validate({ query: monthQuery }), async (req, res, next) => {
  try { success(res, await billingMonth((req.query as z.infer<typeof monthQuery>).month)) } catch (err) { next(err) }
})

export default billingRoutes
