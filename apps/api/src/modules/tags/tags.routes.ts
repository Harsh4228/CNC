import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { idParams, searchQuery, emptyQuery } from './tags.validation'
import { z } from 'zod'
import { getFormNo, saveFormNo, tagLetterhead } from './tagSettings'
import { listItems, itemLotsOf, lotWithBatches, listBatches, batchTagData } from './tags.service'

const router = Router()
const viewers = requirePermission('tags.view')

router.get('/letterhead', viewers, validate({ query: emptyQuery }), async (_req, res, next) => {
  try { success(res, await tagLetterhead()) } catch (err) { next(err) }
})
const managers = requirePermission('tags.manage')
const formNoBody = z.object({ formNo: z.string().trim().min(1, 'Enter the form number').max(60) })
router.get('/settings', viewers, validate({ query: emptyQuery }), async (_req, res, next) => {
  try { success(res, { formNo: await getFormNo() }) } catch (err) { next(err) }
})
router.put('/settings', managers, validate({ body: formNoBody }), async (req, res, next) => {
  try { success(res, { formNo: await saveFormNo(req.body.formNo, { userId: req.user!.userId, ip: req.ip ?? null }) }, 'Form number saved') } catch (err) { next(err) }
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
