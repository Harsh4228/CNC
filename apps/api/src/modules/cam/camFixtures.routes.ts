// /cam/fixtures — the company's chuck, jaw, vice and holder presets for the simulator's collision check.
// Read with cam.view, change with cam.use. Fixtures are switched off, never deleted. /reference serves the public
// reference collection (sizes, M-codes, cutting ranges with their sources), which lives in code, not in the database.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { emptyObject } from '@/utils/validation'
import { createFixtureSchema, fixtureListQuery, idParams, updateFixtureSchema } from './camFixtures.validation'
import { createFixture, listFixtures, updateFixture } from './camFixtures.service'
import { referenceCollection } from './reference'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')
const run = (fn: (req: Request) => Promise<unknown> | unknown, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

router.get('/', view, validate({ query: fixtureListQuery }), run(req => listFixtures(req.query as never)))
router.get('/reference', view, validate({ query: emptyObject }), run(() => referenceCollection()))
router.post('/', use, validate({ body: createFixtureSchema }), run(req => createFixture(req.body, req.user!.userId), 'Fixture added'))
router.put('/:id', use, validate({ params: idParams, body: updateFixtureSchema }), run(req => updateFixture(req.params.id, req.body, req.user!.userId), 'Fixture saved'))

export default router
