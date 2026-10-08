// Piece traceability: inspection report template / upload per lot, typed measurements, piece history.
// Mounted under /quality (staff only).
import { Router, type Request, type Response, type NextFunction, type RequestHandler } from 'express'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { users } from '@/db/schema'
import { requirePermission } from '@/middleware/rbac'
import { validate } from '@/middleware/validate'
import { upload } from '@/middleware/upload'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { uuid, optUuid, idParams } from '@/utils/validation'
import {
  measurementTemplate, uploadMeasurements, addMeasurements, searchPieces, pieceHistory, searchLots,
} from './pieceInspection.service'

const router = Router()
const uploadFile = upload.single('file') as unknown as RequestHandler

const QA = requirePermission('quality.edit')
/** Piece records are looked up by quality, production and the shop floor */
const view = requirePermission('quality.view', 'production.view', 'shopfloor.view')

const searchQuery = z.object({ search: z.string().trim().max(100).optional() })
const inspectionType = z.enum(['FIRST_PIECE', 'PATROL', 'FINAL'])
const uploadBody = z.object({
  lotId: optUuid.optional(),
  jobCardId: optUuid.optional(),
  inspectionType: inspectionType.optional(),
})
const measurementsBody = z.object({
  jobCardId: optUuid.optional(),
  inspectionType: inspectionType.optional(),
  rows: z.array(z.object({
    dimensionId: optUuid.optional(),
    characteristic: z.string().trim().max(200).optional(),
    measured: z.coerce.number().optional().nullable(),
    measuredText: z.string().trim().max(50).optional().nullable(),
    instrument: z.string().trim().max(100).optional().nullable(),
  }).refine(r => r.dimensionId || r.characteristic, { message: 'Pick the dimension' })).min(1).max(500),
})
const serialParams = z.object({ serial: z.string().trim().min(3).max(70) })

const handle = (fn: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

/** Who uploads: the user, and their employee record (inspection records need an inspector) */
const uploader = async (req: Request) => {
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, req.user!.userId)).limit(1)
  return { userId: req.user!.userId, employeeId: u?.employeeId ?? null }
}

router.get('/lots', view, validate({ query: searchQuery }), handle(async (req, res) => {
  success(res, await searchLots((req.query as { search?: string }).search))
}))

router.get('/lots/:id/measurement-template', view, validate({ params: idParams }), handle(async (req, res) => {
  const { buffer, fileName } = await measurementTemplate(req.params.id)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
  res.send(buffer)
}))

// multer before validate() so the multipart fields are parsed
router.post('/piece-measurements/upload', QA, uploadFile, validate({ body: uploadBody }), handle(async (req, res) => {
  if (!req.file) throw new AppError('Attach the inspection report (.xlsx or .csv)', 422)
  const body = req.body as z.infer<typeof uploadBody>
  const result = await uploadMeasurements(req.file, { ...body, ...(await uploader(req)), source: 'UPLOAD' })
  success(res, result, `${result.values} values recorded on ${result.pieces} pieces`)
}))

router.post('/pieces/:id/measurements', QA, validate({ params: z.object({ id: uuid }), body: measurementsBody }), handle(async (req, res) => {
  const body = req.body as z.infer<typeof measurementsBody>
  success(res, await addMeasurements(req.params.id, body.rows, { ...body, ...(await uploader(req)) }), 'Measurements saved')
}))

router.get('/pieces', view, validate({ query: searchQuery }), handle(async (req, res) => {
  const term = (req.query as { search?: string }).search
  success(res, term ? await searchPieces(term) : [])
}))

router.get('/pieces/:serial', view, validate({ params: serialParams }), handle(async (req, res) => {
  success(res, await pieceHistory(req.params.serial))
}))

export default router
