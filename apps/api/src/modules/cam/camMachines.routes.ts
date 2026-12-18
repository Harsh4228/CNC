// /cam/machines — the company's machine library for CAM (travel, speed, feed, rapid rate, tool pockets, rotary) and the
// review of a made program against one machine (travel from work zero, speed, feed, pockets, time, cost). /cam/machines/probing
// puts the shop's own probing macro lines at the start of a program. Read with cam.view, change with cam.use. Staff only.
// Machines are switched off, never deleted.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { createMachineSchema, idParams, machineListQuery, probeRoutineSchema, probingSchema, reviewSchema, updateMachineSchema } from './camMachines.validation'
import { createMachine, listMachines, probe, probeRoutine, probeWords, reviewPrograms, updateMachine } from './camMachines.service'
import { createMachineSchema, idParams, machineListQuery, probingSchema, releaseSchema, reviewSchema, updateMachineSchema } from './camMachines.validation'
import { createMachine, listMachines, probe, releaseMultiAxis, releaseStatus, reviewPrograms, updateMachine } from './camMachines.service'

const router = Router()
const view = requirePermission('cam.view')
const use = requirePermission('cam.use')
const run = (fn: (req: Request) => Promise<unknown> | unknown, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

router.get('/', view, validate({ query: machineListQuery }), run(req => listMachines(req.query as never)))
router.post('/', use, validate({ body: createMachineSchema }), run(req => createMachine(req.body, req.user!.userId), 'Machine added'))
router.get('/probe-words', view, run(() => probeWords()))
router.post('/probe-routine', view, validate({ body: probeRoutineSchema }), run(req => probeRoutine(req.body)))
router.post('/probing', view, validate({ body: probingSchema }), run(req => probe(req.body)))
router.put('/:id', use, validate({ params: idParams, body: updateMachineSchema }), run(req => updateMachine(req.params.id, req.body, req.user!.userId), 'Machine saved'))
router.post('/:id/review', view, validate({ params: idParams, body: reviewSchema }), run(req => reviewPrograms(req.params.id, req.body)))
router.get('/:id/multiaxis/status', view, validate({ params: idParams }), run(req => releaseStatus(req.params.id)))
router.post('/:id/multiaxis/release', use, validate({ params: idParams, body: releaseSchema }), run(req => releaseMultiAxis(req.params.id, req.body), 'Program made'))

export default router
