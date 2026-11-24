// Machine state routes (docs/machine-rules.md), mounted at /machine-connect next to the connector's own routes,
// for companies with the "Machine connection" module: a machine's state now and its history, the part counter vs
// the tablet, the company's limits, and the operator answering "Why did the machine stop?". The connector itself
// reports through /connector (modules/machineConnect).
import { Router, type Request, type Response, type NextFunction } from 'express'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { resolveActor } from '@/modules/shopfloor/actor'
import {
  connectionStatus, stateHistory, partCountCheck, getConnectionSettings, saveConnectionSettings, stopsNeedingReason, giveStopReason, machineMinutes,
} from './machineState.service'
import { machineParams, downtimeParams, historyQuery, partCountQuery, stopReasonBody, connectionSettingsBody } from './machineState.validation'

const router = Router()
const DAY_MS = 86_400_000

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => { try { await fn(req, res) } catch (err) { next(err) } }

// ── Staff screens ────────────────────────────────────────────────────────────
const viewMachines = requirePermission('machines.view', 'production.view', 'maintenance.view', 'reports.view')
const window = (q: { from?: Date | null; to?: Date | null }, days = 1) => {
  const to = q.to ?? new Date()
  return { from: q.from ?? new Date(to.getTime() - days * DAY_MS), to }
}

/** Connection status of every active machine (or one), for the machine page and the Live Board */
router.get('/machines/:id/status', viewMachines, validate({ params: machineParams }), handle(async (req, res) => {
  const status = (await connectionStatus([req.params.id])).get(req.params.id)
  if (!status) throw new AppError('Machine not found', 404)
  const { from, to } = window({})
  const minutes = (await machineMinutes([req.params.id], from, to)).get(req.params.id) ?? null
  success(res, { ...status, last24h: minutes })
}))
router.get('/machines/:id/history', viewMachines, validate({ params: machineParams, query: historyQuery }), handle(async (req, res) => {
  const { from, to } = window(req.query as { from?: Date; to?: Date })
  success(res, await stateHistory(req.params.id, from, to))
}))
router.get('/machines/:id/part-count', viewMachines, validate({ params: machineParams, query: partCountQuery }), handle(async (req, res) => {
  const { from, to } = window(req.query as { from?: Date; to?: Date })
  success(res, await partCountCheck(req.params.id, from, to))
}))
// Company limits (Admin → Settings): anyone signed in reads them; admins change them
router.get('/settings', handle(async (_req, res) => success(res, await getConnectionSettings())))
router.put('/settings', requirePermission('admin.settings'), validate({ body: connectionSettingsBody }), handle(async (req, res) => {
  success(res, await saveConnectionSettings(req.body, req.user?.userId), 'Machine connection settings saved')
}))

// The tablet: stops on its machine waiting for a reason, and the operator's answer
const operate = requirePermission('shopfloor.operate')
router.get('/machines/:id/stops-needing-reason', operate, validate({ params: machineParams }), handle(async (req, res) => {
  success(res, await stopsNeedingReason(req.params.id))
}))
router.post('/stops/:id/reason', operate, validate({ params: downtimeParams, body: stopReasonBody }), handle(async (req, res) => {
  const actor = await resolveActor(req)
  const r = await giveStopReason(req.params.id, req.body, actor)
  success(res, { ticketRaised: !!r.ticketId }, r.ticketId ? 'Reason saved — breakdown ticket raised' : 'Reason saved')
}))

export default router
