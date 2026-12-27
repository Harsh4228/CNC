import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { idParams, searchQuery, emptyQuery } from './tags.validation'
import { qualityLetterhead } from '@/modules/quality/letterhead'
import { listItems, itemLotsOf, lotWithBatches, listBatches, batchTagData } from './tags.service'

const router = Router()
const viewers = requirePermission('tags.view')

router.get('/letterhead', viewers, validate({ query: emptyQuery }), async (_req, res, next) => {
  try { success(res, await qualityLetterhead()) } catch (err) { next(err) }
})
router.get('/items', viewers, validate({ query: searchQuery }), async (req, res, next) => {
  try { success(res, await listItems(req.query.search as string | undefined)) } catch (err) { next(err) }
})
router.get('/items/:id', viewers, validate({ params: idParams, query: emptyQuery }), async (req, res, next) => {
  try { success(res, await itemLotsOf(req.params.id)) } catch (err) { next(err) }
})
router.get('/lots/:id', viewers, validate({ params: idParams, query: emptyQuery }), async (req, res, next) => {
  try { success(res, await lotWithBatches(req.params.id)) } catch (err) { next(err) }
})
router.get('/batches', viewers, validate({ query: searchQuery }), async (req, res, next) => {
  try { success(res, await listBatches(req.query.search as string | undefined)) } catch (err) { next(err) }
})
router.get('/batches/:id', viewers, validate({ params: idParams, query: emptyQuery }), async (req, res, next) => {
  try { success(res, await batchTagData(req.params.id)) } catch (err) { next(err) }
})

export default router
