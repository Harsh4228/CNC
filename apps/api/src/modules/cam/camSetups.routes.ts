// /cam/setups — tombstone, pallet and fixture-plate setups: the positions of a setup (each with its own work offset G54-G59,
// the machine position of its work zero, and an indexed rotary angle) and ONE program that runs them in order, checked
// against the machine library. Read with cam.view, change with cam.use. Staff only. Positions are switched off, never deleted.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { createPositionSchema, idParams, planSetupSchema, setupListQuery, updatePositionSchema } from './camSetups.validation'
import { createPosition, listPositions, planSetup, updatePosition } from './camSetups.service'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')
const run = (fn: (req: Request) => Promise<unknown> | unknown, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

router.get('/', view, validate({ query: setupListQuery }), run(req => listPositions(req.query as never)))
router.post('/', use, validate({ body: createPositionSchema }), run(req => createPosition(req.body, req.user!.userId), 'Position added'))
router.post('/program', view, validate({ body: planSetupSchema }), run(req => planSetup(req.body)))
router.put('/:id', use, validate({ params: idParams, body: updatePositionSchema }), run(req => updatePosition(req.params.id, req.body, req.user!.userId), 'Position saved'))

export default router
