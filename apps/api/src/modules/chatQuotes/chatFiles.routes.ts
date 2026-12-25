// Files straight between the CellMate app and the MES (docs/chat-quotes.md), mounted at /chat-files BEFORE the
// company middleware: the ticket names the company and is signed with that company's link key
// (chatQuotes.service withTicket). No login, no cookies — any origin may call it (CORS in app.ts).
//   PUT /chat-files/<upload ticket>    the drawing / model the user picked (raw bytes, once)
//   GET /chat-files/<download ticket>  the quotation PDF
import fs from 'fs'
import { Router } from 'express'
import { z } from 'zod'
import { validate } from '@/middleware/validate'
import { emptyObject } from '@/utils/validation'
import { quotePdfFile, receiveUpload, withTicket } from './chatQuotes.service'

const router = Router()
const tokenParams = z.object({ token: z.string().min(20).max(1000).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/) })

router.put('/:token', validate({ params: tokenParams, query: emptyObject }), async (req, res, next) => {
  try {
    const length = req.headers['content-length'] ? Number(req.headers['content-length']) : null
    const out = await withTicket(req.params.token, 'u', (t) => receiveUpload(t.i, req, Number.isFinite(length) ? length : null), true)
    res.status(201).json(out)
  } catch (err) { next(err) }
})

router.get('/:token', validate({ params: tokenParams, query: emptyObject }), async (req, res, next) => {
  try {
    const f = await withTicket(req.params.token, 'd', (t) => quotePdfFile(t.i, t.r ?? 0))
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${f.name}"`)
    res.setHeader('Cache-Control', 'private, no-store')
    fs.createReadStream(f.path).on('error', next).pipe(res)
  } catch (err) { next(err) }
})

export default router
