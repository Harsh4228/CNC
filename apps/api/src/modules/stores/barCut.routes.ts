// Stores → Cut bars: plan, cut and history. Reading: any internal staff; cutting: the store keepers (stores.edit).
import { Router } from 'express'
import { requireInternal, requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { db } from '@/config/database'
import { createBarCut, listBarCuts, planBarCut, type BarCutInput } from './barCut'
import { barCutListQuery, createBarCutSchema, planBarCutQuery } from './barCut.validation'

const router = Router()

router.get('/plan', requireInternal, validate({ query: planBarCutQuery }), async (req, res, next) => {
  try { success(res, await planBarCut(req.query as { woId?: string; itemId?: string; materialId?: string })) } catch (err) { next(err) }
})

router.get('/', requireInternal, validate({ query: barCutListQuery }), async (req, res, next) => {
  try { success(res, await listBarCuts(req.query as never)) } catch (err) { next(err) }
})

router.post('/', requirePermission('stores.edit'), validate({ body: createBarCutSchema }), async (req, res, next) => {
  try {
    const out = await db.transaction(tx => createBarCut(tx, req.body as BarCutInput, req.user!.userId))
    success(res, out, `Cut ${out.cutNo} saved`, 201)
  } catch (err) { next(err) }
})

export default router
