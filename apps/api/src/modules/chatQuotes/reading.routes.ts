// Step 3 staff routes (mounted inside chatQuotes.routes.ts staffRoutes, i.e. under /chat-quotes — signed-in staff):
// reading the drawing, the engineer's corrections, Approve / Re-open drawing (reading.ts). Changes live under
// /requests/:id/… so the "requests" feature switch covers them.
import { Router } from 'express'
import { z } from 'zod'
import { AppError } from '@/middleware/errorHandler'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { getAiJob } from '@/services/aiJobs'
import { DIMENSION_TYPES, PART_TYPES } from '@/services/ai.service'
import { success } from '@/utils/response'
import { emptyObject, idParams } from '@/utils/validation'
import { READING_JOB, approveDrawing, readingInfo, reopenDrawing, saveCorrections, startReading, type ReadingInput } from './reading'

const readingRoutes = Router()
const view = requirePermission('chatquotes.view')
const edit = requirePermission('chatquotes.edit')

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null)
/** mm — nothing a CNC shop quotes is bigger than 6 m */
const size = z.number().positive('Must be more than 0').max(6000, 'At most 6000 mm')

const stockBody = z.discriminatedUnion('shape', [
  z.object({ shape: z.literal('ROUND'), diaMm: size, lengthMm: size }),
  z.object({ shape: z.literal('BLOCK'), lengthMm: size, widthMm: size, heightMm: size }),
])

const dimensionBody = z.object({
  ref: z.string().trim().regex(/^D\d{1,5}$/).nullish(),
  balloonNo: text(10),
  dimensionName: z.string().trim().min(1, 'Name the dimension (e.g. Ø25 h6)').max(100),
  featureDescription: text(300),
  dimensionType: z.enum(DIMENSION_TYPES),
  nominalValue: text(100),
  toleranceText: text(60),
  limitType: z.enum(['BILATERAL', 'MIN', 'MAX', 'REF', 'NOTE', 'NONE']).nullish(),
  upperLimit: text(40),
  lowerLimit: text(40),
  unit: z.string().trim().min(1).max(20).default('mm'),
  quantity: z.number().int().min(1).max(10_000).default(1),
  isCritical: z.boolean().default(false),
  gdtSymbol: text(20),
  datumReference: text(20),
  surfaceFinishRa: text(20),
  measuringInstrument: text(200),
})

const readingBody = z.object({
  partType: z.enum(PART_TYPES).nullish().transform((v) => v ?? null),
  partDescription: text(500),
  drawingNo: text(100),
  drawingRevision: text(20),
  material: text(255),
  stockSuggestion: text(300),
  generalTolerance: text(200),
  notes: z.array(z.string().trim().max(1000)).max(50).optional(),
  warnings: z.array(z.string().trim().max(1000)).max(50).optional(),
  dimensions: z.array(dimensionBody).max(300, 'At most 300 dimensions'),
  /** Left out: unchanged · null: worked out again from the model / drawing */
  stock: stockBody.nullable().optional(),
  densityGcc: z.number().min(0.5, 'At least 0.5 g/cm³').max(25, 'At most 25 g/cm³').nullable().optional(),
})

/** What the card needs besides the request: can AI read, the files, a stuck reading, an earlier reading to reuse */
readingRoutes.get('/requests/:id/reading', view, validate({ params: idParams, query: emptyObject }), async (req, res, next) => {
  try { success(res, await readingInfo(req.params.id)) } catch (err) { next(err) }
})

/** Read drawing: reuses an earlier reading of the same file (no AI cost) unless `fresh`, else answers 202 { jobId } */
readingRoutes.post('/requests/:id/reading/read', edit, validate({ params: idParams, body: z.object({ fresh: z.boolean().default(false) }) }), async (req, res, next) => {
  try {
    const r = await startReading(req.params.id, req.user!.userId, req.body.fresh)
    if (r.jobId) success(res, r, 'Reading the drawing', 202)
    else success(res, r, `The reading of ${r.reusedFrom} (the same drawing) was copied — no AI cost`)
  } catch (err) { next(err) }
})

/** Progress of a reading started above (only by the person who started it) */
readingRoutes.get('/reading-jobs/:jobId', edit, validate({ params: z.object({ jobId: z.string().uuid() }), query: emptyObject }), (req, res, next) => {
  try {
    const job = getAiJob(req.params.jobId, req.user!.userId)
    if (job.kind !== READING_JOB) throw new AppError('AI task not found — it may have expired or the server restarted. Start it again.', 404)
    success(res, job)
  } catch (err) { next(err) }
})

/** The engineer's corrections: reading fields, dimension rows, stock size and density */
readingRoutes.put('/requests/:id/reading', edit, validate({ params: idParams, body: readingBody }), async (req, res, next) => {
  try {
    const r = await saveCorrections(req.params.id, req.user!.userId, req.body as ReadingInput, req.ip)
    success(res, r, r.warnings.length ? 'Saved — check the notes on the changed rows' : 'Drawing saved')
  } catch (err) { next(err) }
})

/** Approve drawing — the routing is drafted next (planning.ts) */
readingRoutes.post('/requests/:id/drawing/approve', edit, validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try {
    const r = await approveDrawing(req.params.id, req.user!.userId, req.ip)
    success(res, r, r.approved ? 'Drawing approved — the routing is being drafted' : 'The drawing was already approved')
  } catch (err) { next(err) }
})

/** Re-open drawing (undo the approval) while the routing is not approved */
readingRoutes.post('/requests/:id/drawing/reopen', edit, validate({ params: idParams, body: emptyObject }), async (req, res, next) => {
  try { success(res, await reopenDrawing(req.params.id, req.user!.userId, req.ip), 'Drawing re-opened — correct it, then approve it again') } catch (err) { next(err) }
})

export default readingRoutes
