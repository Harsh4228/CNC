import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { globalSearch } from './search.service'

// GET /search?q= — the top bar search. Staff only (router.ts); what each role finds is limited per kind
// by its permissions (search.service.ts).
const router = Router()

const searchQuery = z.object({ q: z.string().trim().min(2).max(60) }).strict()

router.get('/', validate({ query: searchQuery }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { q } = req.query as unknown as z.infer<typeof searchQuery>
    success(res, { q, hits: await globalSearch(req.user!.role, q) })
  } catch (err) { next(err) }
})

export default router
