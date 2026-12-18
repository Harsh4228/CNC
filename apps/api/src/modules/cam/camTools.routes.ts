// /cam/tool-library — the CAM tool library on top of the tool master: geometry, holder and cutting data.
// Read with cam.view (the By-hand screen's picker), change with cam.use. Tools are switched off, never deleted.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import {
  createHolderSchema, createToolSchema, idParams, masterToolQuery, suggestSchema, toolListQuery, updateHolderSchema, updateToolSchema,
} from './camTools.validation'
import {
  createHolder, createTool, listHolders, listTools, masterToolsNotInLibrary, resetToolUsed, suggestFor, updateHolder, updateTool,
} from './camTools.service'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')
const run = (fn: (req: Request) => Promise<unknown>, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

router.get('/', view, validate({ query: toolListQuery }), run(req => listTools(req.query as never)))
router.get('/master-tools', view, validate({ query: masterToolQuery }), run(req => masterToolsNotInLibrary((req.query as { search?: string }).search)))
router.get('/holders', view, validate({ query: emptyObject }), run(() => listHolders(true)))
router.post('/holders', use, validate({ body: createHolderSchema }), run(req => createHolder(req.body, req.user!.userId), 'Holder added'))
router.put('/holders/:id', use, validate({ params: idParams, body: updateHolderSchema }), run(req => updateHolder(req.params.id, req.body, req.user!.userId), 'Holder saved'))
router.post('/', use, validate({ body: createToolSchema }), run(req => createTool(req.body, req.user!.userId), 'Tool added to the library'))
router.put('/:id', use, validate({ params: idParams, body: updateToolSchema }), run(req => updateTool(req.params.id, req.body, req.user!.userId), 'Tool saved'))
router.post('/:id/reset-life', use, validate({ params: idParams, body: emptyObject }), run(req => resetToolUsed(req.params.id, req.user!.userId), 'Tool life count started again'))
router.post('/:id/suggest', view, validate({ params: idParams, body: suggestSchema }), run(req => suggestFor(req.params.id, req.body)))

export default router
