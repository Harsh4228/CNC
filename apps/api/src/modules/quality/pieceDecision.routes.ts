// Quality decides pieces (OK / rework / reject) and the rework queue. Mounted under /quality (staff only).
import { Router } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { idParams } from '@/utils/validation'
import { decideBody } from './quality.validation'
import { pieceDecisionController as decision } from './controllers/pieceDecision.controller'

const router = Router()

const QA = requirePermission('quality.edit')
/** Looked at by quality, production and the shop floor (the operator sees what happens to his pieces) */
const view = requirePermission('quality.view', 'production.view', 'shopfloor.view')

router.get('/decisions/lots/:id', view, validate({ params: idParams }), decision.sheet)
router.get('/decisions/pieces/:id', view, validate({ params: idParams }), decision.readings)
router.post('/decisions', QA, validate({ body: decideBody }), decision.decide)
router.get('/rework', view, decision.rework)

export default router
