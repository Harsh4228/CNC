// /cam/operation-lists — By-hand operation lists saved on the server, per 3D model revision; copy to a similar part
// and templates per part family. Read with cam.view, change with cam.use.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { copySchema, createListSchema, idParams, listsQuery, templatesQuery, updateListSchema } from './camLists.validation'
import { copyList, createList, deleteList, getList, listsOfModel, listTemplates, updateList } from './camLists.service'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')
const run = (fn: (req: Request) => Promise<unknown>, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

router.get('/', view, validate({ query: listsQuery }), run(req => listsOfModel((req.query as { revId: string }).revId)))
router.get('/templates', view, validate({ query: templatesQuery }), run(req => listTemplates(req.query as never)))
router.get('/:id', view, validate({ params: idParams }), run(req => getList(req.params.id)))
router.post('/', use, validate({ body: createListSchema }), run((req) => { const { revId, ...rest } = req.body; return createList({ revId, ...rest }, req.user!.userId) }, 'List saved'))
router.put('/:id', use, validate({ params: idParams, body: updateListSchema }), run(req => updateList(req.params.id, req.body, req.user!.userId), 'List saved'))
router.delete('/:id', use, validate({ params: idParams }), run(req => deleteList(req.params.id, req.user!.userId), 'List deleted'))
router.post('/:id/copy', use, validate({ params: idParams, body: copySchema }), run(req => copyList(req.params.id, req.body, req.user!.userId)))

export default router
