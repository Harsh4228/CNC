import cors from 'cors'
import type { RequestHandler } from 'express'

/** CellMate file links: a signed ticket in the address, no cookie, no login (modules/chatQuotes/chatFiles.routes.ts) */
export const CHAT_FILES_PATH = '/api/v1/chat-files'

/**
 * CORS for the whole API. The CellMate app (desktop) sends drawings to and opens quotation PDFs from the chat-files
 * links, so any origin may use those — and only those: everything else keeps the staff rule (our web app, with
 * cookies). One middleware picks one rule, so the staff rule can never overwrite the open one on a file link.
 */
export const corsRules = (staffOrigin: string | string[]): RequestHandler => {
  const files = cors({ origin: '*', methods: ['GET', 'PUT'], allowedHeaders: ['content-type'], maxAge: 600 })
  const staff = cors({ origin: staffOrigin, credentials: true, exposedHeaders: ['X-Server-Time', 'X-Page-Count'] })
  return (req, res, next) => {
    const p = req.originalUrl.split('?')[0]
    return (p.startsWith(`${CHAT_FILES_PATH}/`) ? files : staff)(req, res, next)
  }
}
