// Everything live: after any successful save, edit or delete in a company, every open staff screen of that company
// hears "data of <area> changed" (Socket.IO room <company>:company) and re-reads what it shows — a customer added on
// the office PC appears on the other open Customers list within a second. Only the area travels (e.g.
// "master/customers"), never the data: each browser reads it again through the API, with its own permissions.
// The browser that made the change says so (X-Live-Client) and skips its own echo.
import type { Request, Response, NextFunction } from 'express'
import { maybeTenant } from '@/platform/context'
import { emitToCompanyRoom } from '@/sockets'

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Not announced: sign-in / session traffic, the machine connector's signals (every few seconds), and POSTs that only
 * read or calculate. The operator's taps (/shopfloor) ARE announced: the office screens that show their result (stock,
 * batches, reports) re-read; a tablet on the operator screens ignores them (web: lib/live.ts).
 */
const QUIET = [
  /^\/auth\//, /^\/connector\//, /^\/machine-connect\/signals/, /^\/notifications/,
  /^\/engineering\/ai-/, /\/(preview|calculate[\w-]*|check[\w-]*|search|export[\w-]*|estimate[\w-]*|price)$/,
]

/** "/master/customers/3f…/photo" → "master/customers" */
export const areaOf = (path: string) => path.replace(/^\/+/, '').split('/').slice(0, 2).join('/')

export const isAnnounced = (method: string, path: string, status: number) =>
  WRITES.has(method) && status >= 200 && status < 300 && !QUIET.some(r => r.test(path))

export const announceChanges = (req: Request, res: Response, next: NextFunction) => {
  if (!WRITES.has(req.method)) { next(); return }
  // The company is read now: the 'finish' callback may run outside the request's context
  const slug = maybeTenant()?.slug
  if (slug) {
    const path = req.path
    const clientId = req.get('x-live-client') ?? null
    res.on('finish', () => {
      if (!isAnnounced(req.method, path, res.statusCode)) return
      emitToCompanyRoom(slug, 'company', 'data-changed', { area: areaOf(path), clientId })
    })
  }
  next()
}
