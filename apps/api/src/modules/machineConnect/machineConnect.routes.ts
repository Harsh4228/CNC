// Machine connection routes.
//   connectorRoutes (mounted at /connector, inside the company — no user login): the SpindleIQ Connector proves
//     which machine it reports for with that machine's key: "Authorization: Bearer mc_…".
//   machineConnectRoutes (mounted at /machine-connect, staff): see / make / replace / switch off a machine's key,
//     and the live state of every connected machine.
import { Router, type Request, type Response, type NextFunction } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { uuid, emptyObject } from '@/utils/validation'
import { connectionBodyZ, keyFromHeader, reportBodyZ, type Reading } from './machineConnect.logic'
import { connectionForKey, getConnection, issueKey, liveStates, receiveReport, setActive } from './machineConnect.service'

type Conn = NonNullable<Awaited<ReturnType<typeof connectionForKey>>>
type ConnectorRequest = Request & { machineConnection?: Conn }

/** The connector key → this company's machine connection (401 when unknown or switched off) */
const connectorAuth = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const key = keyFromHeader(req.headers.authorization)
    if (!key) throw new AppError('Connector key missing — "Authorization: Bearer mc_…"', 401, 'CONNECTOR_KEY_MISSING')
    const conn = await connectionForKey(key)
    if (!conn) throw new AppError('Unknown or switched-off connector key', 401, 'CONNECTOR_KEY_INVALID')
    ;(req as ConnectorRequest).machineConnection = conn
    next()
  } catch (err) { next(err) }
}
// A connector reports every few seconds; buffered readings come in batches — 120 a minute per key is plenty
const perKey = rateLimit({
  windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `connector:${keyFromHeader(req.headers.authorization) ?? 'none'}`,
  message: { success: false, message: 'Too many reports — slow the connector down' },
})

export const connectorRoutes = Router()
connectorRoutes.get('/ping', perKey, connectorAuth, (req, res) => {
  const c = (req as ConnectorRequest).machineConnection!
  success(res, { machine: { code: c.code, name: c.name }, pollSeconds: 5 })
})
connectorRoutes.post('/report', perKey, connectorAuth, validate({ body: reportBodyZ }), async (req, res, next) => {
  try {
    const body = req.body as { connectorVersion?: string; readings: Reading[] }
    const r = await receiveReport((req as ConnectorRequest).machineConnection!, body.readings, body.connectorVersion)
    success(res, { ...r, pollSeconds: 5 })
  } catch (err) { next(err) }
})

const machineParams = z.object({ machineId: uuid })
const view = requirePermission('machines.view')
const edit = requirePermission('machines.edit')

export const machineConnectRoutes = Router()
machineConnectRoutes.get('/live', view, validate({ query: emptyObject }), async (_req, res, next) => {
  try { success(res, await liveStates()) } catch (err) { next(err) }
})
machineConnectRoutes.get('/machines/:machineId', view, validate({ params: machineParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await getConnection(req.params.machineId)) } catch (err) { next(err) }
})
/** Make the connection, or replace its key: the new key is in this answer only */
machineConnectRoutes.post('/machines/:machineId', edit, validate({ params: machineParams, body: connectionBodyZ }), async (req, res, next) => {
  try { success(res, await issueKey(req.params.machineId, req.body, req.user!.userId), 'Connector key made — copy it now, it is shown only once') } catch (err) { next(err) }
})
machineConnectRoutes.patch('/machines/:machineId', edit, validate({ params: machineParams, body: z.object({ isActive: z.boolean() }).strict() }), async (req, res, next) => {
  try { await setActive(req.params.machineId, req.body.isActive, req.user!.userId); success(res, null, req.body.isActive ? 'Connection on' : 'Connection off') } catch (err) { next(err) }
})

// Every *.routes.ts exports its router as the default (tests/routes.test.ts reads them all)
export default machineConnectRoutes
