// Machine connection (docs/machine-connection.md), two kinds of caller:
//   - the connector next to a machine: POST /machine-connect/signals with headers X-Tenant, X-Machine-Code and
//     X-Connector-Key (the key from Master data → Machine → Machine connection). No user session: the key is the login.
//   - staff screens (signed in): the machine's connection status and history, the connector key, the part count
//     check, the company's limits, and the operator answering "Why did the machine stop?".
import { Router, type Request, type Response, type NextFunction } from 'express'
import { authenticate } from '@/middleware/auth'
import { requireInternal, requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { resolveActor } from '@/modules/shopfloor/actor'
import { reportTime, type SignalReport } from './machineSignals'
import {
  machineForKey, recordSignal, setConnectorKey, connectionStatus, stateHistory, partCountCheck,
  getConnectionSettings, saveConnectionSettings, stopsNeedingReason, giveStopReason, machineMinutes,
} from './machineConnect.service'
import {
  signalBody, signalBatchBody, machineParams, downtimeParams, historyQuery, partCountQuery, connectorKeyBody,
  stopReasonBody, connectionSettingsBody, type SignalBody,
} from './machineConnect.validation'

const router = Router()
const DAY_MS = 86_400_000

const header = (req: Request, name: string) => {
  const v = req.headers[name]
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? ''
}

/** The machine the connector says it is, checked against its key. */
const connectorMachine = async (req: Request) => {
  const code = header(req, 'x-machine-code')
  const key = header(req, 'x-connector-key')
  if (!code || !key || code.length > 50 || key.length > 200) throw new AppError('Send the machine code and its connector key', 401, 'CONNECTOR_KEY')
  return machineForKey(code, key)
}

const toReport = (b: SignalBody, now: Date): SignalReport => {
  const at = reportTime(b.at ?? undefined, now)
  if (at === 'too_far_ahead') throw new AppError("The connector's clock is ahead — set its time and send again", 422)
  return {
    state: b.state, at, spindleOn: b.spindleOn ?? false,
    alarmCode: b.alarmCode || null, alarmText: b.alarmText || null, partCount: b.partCount ?? null,
  }
}

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => { try { await fn(req, res) } catch (err) { next(err) } }

// ── Connector (machine-side program) ─────────────────────────────────────────
router.post('/signals', validate({ body: signalBody }), handle(async (req, res) => {
  const m = await connectorMachine(req)
  const r = await recordSignal(m.id, toReport(req.body as SignalBody, new Date()))
  success(res, { machine: m.code, ...r })
}))
router.post('/signals/batch', validate({ body: signalBatchBody }), handle(async (req, res) => {
  const m = await connectorMachine(req)
  const now = new Date()
  const reports = (req.body.signals as SignalBody[]).map(b => toReport(b, now)).sort((a, b) => a.at.getTime() - b.at.getTime())
  let changed = 0
  for (const r of reports) if ((await recordSignal(m.id, r)).changed) changed++
  success(res, { machine: m.code, received: reports.length, changed })
}))

// ── Staff screens ────────────────────────────────────────────────────────────
const staff = [authenticate, requireInternal]
const viewMachines = requirePermission('machines.view', 'production.view', 'maintenance.view', 'reports.view')
const window = (q: { from?: Date | null; to?: Date | null }, days = 1) => {
  const to = q.to ?? new Date()
  return { from: q.from ?? new Date(to.getTime() - days * DAY_MS), to }
}

/** Connection status of every active machine (or one), for the machine page and the Live Board */
router.get('/machines/:id/status', ...staff, viewMachines, validate({ params: machineParams }), handle(async (req, res) => {
  const status = (await connectionStatus([req.params.id])).get(req.params.id)
  if (!status) throw new AppError('Machine not found', 404)
  const { from, to } = window({})
  const minutes = (await machineMinutes([req.params.id], from, to)).get(req.params.id) ?? null
  success(res, { ...status, last24h: minutes })
}))
router.get('/machines/:id/history', ...staff, viewMachines, validate({ params: machineParams, query: historyQuery }), handle(async (req, res) => {
  const { from, to } = window(req.query as { from?: Date; to?: Date })
  success(res, await stateHistory(req.params.id, from, to))
}))
router.get('/machines/:id/part-count', ...staff, viewMachines, validate({ params: machineParams, query: partCountQuery }), handle(async (req, res) => {
  const { from, to } = window(req.query as { from?: Date; to?: Date })
  success(res, await partCountCheck(req.params.id, from, to))
}))
/** New connector key (shown once; the old one stops working) or remove it */
router.post('/machines/:id/connector-key', ...staff, requirePermission('machines.edit'), validate({ params: machineParams, body: connectorKeyBody }), handle(async (req, res) => {
  const r = await setConnectorKey(req.params.id, req.body.on as boolean, req.user?.userId)
  success(res, r, r.key ? 'Connector key created — copy it now, it is not shown again' : 'Connector key removed — the machine no longer reports')
}))

// Company limits (Admin → Settings): anyone signed in reads them; admins change them
router.get('/settings', ...staff, handle(async (_req, res) => success(res, await getConnectionSettings())))
router.put('/settings', ...staff, requirePermission('admin.settings'), validate({ body: connectionSettingsBody }), handle(async (req, res) => {
  success(res, await saveConnectionSettings(req.body, req.user?.userId), 'Machine connection settings saved')
}))

// The tablet: stops on its machine waiting for a reason, and the operator's answer
const operate = requirePermission('shopfloor.operate')
router.get('/machines/:id/stops-needing-reason', ...staff, operate, validate({ params: machineParams }), handle(async (req, res) => {
  success(res, await stopsNeedingReason(req.params.id))
}))
router.post('/stops/:id/reason', ...staff, operate, validate({ params: downtimeParams, body: stopReasonBody }), handle(async (req, res) => {
  const actor = await resolveActor(req)
  const r = await giveStopReason(req.params.id, req.body, actor)
  success(res, { ticketRaised: !!r.ticketId }, r.ticketId ? 'Reason saved — breakdown ticket raised' : 'Reason saved')
}))

export default router
